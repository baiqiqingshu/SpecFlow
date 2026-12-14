[CmdletBinding()]
param([switch]$PrepareOnly, [switch]$Offline, [string]$OutDir = 'dist')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root '.local/offline-win-x64'
$node = 'node-v24.24.0-win-x64'
$tag = 'v2.56.1.windows.2'
$git = 'MinGit-2.56.1.2-64-bit.zip'
$archives = @(
    @{Url="https://nodejs.org/dist/v24.24.0/$node.zip"; SHA256='97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'}
    @{Url="https://github.com/git-for-windows/git/releases/download/$tag/$git"; SHA256='e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28'}
)

function Assert-Hash($Path, $Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
        throw "SHA256 mismatch: $Path"
    }
}

[void][IO.Directory]::CreateDirectory($cache)
foreach ($archive in $archives) {
    $name = [IO.Path]::GetFileName($archive.Url)
    $path = Join-Path $cache $name
    if (![IO.File]::Exists($path)) {
        if ($Offline) { throw "Missing cached archive: $path" }
        $part = Join-Path $cache ([IO.Path]::GetRandomFileName())
        try {
            & curl.exe --fail --location --proto '=https' --retry 2 --output $part $archive.Url
            if ($LASTEXITCODE) { throw "Failed to download $name" }
            Assert-Hash $part $archive.SHA256
            [IO.File]::Move($part, $path)
        } finally { [IO.File]::Delete($part) }
    } else { Assert-Hash $path $archive.SHA256 }
    Write-Host "SHA256 OK  $name  $($archive.SHA256)"
}
if ($PrepareOnly) { return }

function Get-Source($Relative) {
    $path = $root
    foreach ($part in $Relative.Split('/')) {
        $path = Join-Path $path $part
        if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) {
            throw "Linked path not allowed: $path"
        }
    }
    return $path
}

$version = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Get-Source 'package.json') | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version' }
$files = @('install-sf.cmd','install-sf.mjs','server.mjs','cli.mjs','demo.mjs','workflows.json','package.json','miniapp.json','start.cmd',
    'docs/内网安装.md','docs/usage.md','docs/demo.md','.agents/skills/sf/SKILL.md',
    'core/context.mjs','core/dispatch.mjs','core/git.mjs','core/model.mjs',
    'web/index.html','web/main.mjs','web/entities.mjs','web/docs.mjs','web/cases.mjs','web/editor.mjs',
    'web/help.mjs','web/issues.mjs',
    'web/main.css','web/entities.css','web/docs.css','web/cases.css','web/issues.css')
foreach ($flow in (Get-Content -Raw -Encoding UTF8 -LiteralPath (Get-Source 'workflows.json') | ConvertFrom-Json)) {
    if ($flow.id -notmatch '^[a-z0-9-]+$') { throw 'Invalid workflow id' }
    $files += ".agents/skills/sf/references/$($flow.id).md"
}

function Add-Entry($Name, [IO.Stream]$Source) {
    try {
        $entry = $zip.CreateEntry($Name, [IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
        $target = $entry.Open()
        try { $Source.CopyTo($target) } finally { $target.Dispose() }
    } finally { $Source.Dispose() }
}

function Add-Runtime($Archive, $Folder, $Required, $OnlyRequired = $false) {
    $source = [IO.Compression.ZipFile]::OpenRead((Join-Path $cache $Archive))
    try {
        foreach ($name in $Required) {
            if (!$source.GetEntry($name)) { throw "Missing $name in $Archive" }
        }
        foreach ($item in $source.Entries) {
            $name = $item.FullName
            if (!$item.Name) { continue }
            if ($OnlyRequired) {
                if ($name -notin $Required) { continue }
                $name = $item.Name
            }
            Add-Entry "runtime/$Folder$name" ($item.Open())
        }
    } finally { $source.Dispose() }
}

$notice = @"
Portable runtimes for SpecFlow $version (Windows x64)
$($archives[0].Url)
SHA256: $($archives[0].SHA256)
Checksums: https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
Node.js LTS: node.exe and LICENSE only.

$($archives[1].Url)
SHA256: $($archives[1].SHA256)
Release and checksums: https://github.com/git-for-windows/git/releases/tag/$tag
Git for Windows (GPL v2): git/LICENSE.txt; component licenses retained in git/.
Git source: https://github.com/git-for-windows/git/archive/refs/tags/$tag.tar.gz
Component versions: git/etc/package-versions.txt
For the corresponding MinGit component sources, use the Git for Windows SDK
(https://gitforwindows.org/#download-sdk) and the upstream collector:
https://github.com/git-for-windows/build-extra/blob/5fa176298591e4cb075803245d29012dda6acaf3/get-sources.sh
In the SDK run: ./get-sources.sh --mingit /absolute/path/to/runtime/git/etc/package-versions.txt
"@
if (![IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path $root $OutDir }
[void][IO.Directory]::CreateDirectory($OutDir)
$output = Join-Path $OutDir "SpecFlow-$version-win-x64.zip"
$temp = Join-Path $OutDir ([IO.Path]::GetRandomFileName())
try {
    $zip = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
    try {
        foreach ($file in ($files | Sort-Object -Unique)) {
            Add-Entry $file ([IO.File]::OpenRead((Get-Source $file)))
        }
        Add-Runtime "$node.zip" '' @("$node/node.exe", "$node/LICENSE") $true
        Add-Runtime $git 'git/' @('cmd/git.exe','LICENSE.txt','etc/package-versions.txt')
        Add-Entry 'runtime/SOURCES.txt' ([IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($notice)))
    } finally { $zip.Dispose() }
    if ([IO.File]::Exists($output)) { [IO.File]::Replace($temp, $output, [NullString]::Value) }
    else { [IO.File]::Move($temp, $output) }
} finally { [IO.File]::Delete($temp) }
$hash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
$line = "$hash  $([IO.Path]::GetFileName($output))"
[IO.File]::WriteAllText("$output.sha256", "$line`n", [Text.Encoding]::ASCII)
Write-Host "$OutDir : $line"
