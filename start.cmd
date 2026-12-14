@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "NODE=node.exe"
set "GIT=git.exe"
if not exist "runtime\" if exist "scripts\package-win.ps1" goto preflight
set "NODE=%CD%\runtime\node.exe"
set "PATH=%CD%\runtime;%PATH%"
if not exist "%NODE%" goto incomplete
set "GITVER="
for /f "delims=" %%V in ('git --version 2^>nul') do set "GITVER=%%V"
if not defined GITVER (
  set "GIT=%CD%\runtime\git\cmd\git.exe"
  set "PATH=%CD%\runtime\git\cmd;%PATH%"
  if not exist "%GIT%" goto incomplete
) else (
  set "GITSYS=1"
)
:preflight
for %%F in (server.mjs cli.mjs demo.mjs workflows.json core\dispatch.mjs web\index.html .agents\skills\sf\SKILL.md) do if not exist "%%F" goto incomplete
"%NODE%" -e "console.log('Node',process.version,process.arch);if(process.platform!=='win32'||process.arch!=='x64'||parseInt(process.versions.node)<22)throw Error('Windows x64 Node 22+ required')" || goto failed
"%GIT%" --version || goto failed
"%NODE%" -e "const fs=require('node:fs');fs.accessSync(fs.existsSync('.local')?'.local':'.',fs.constants.W_OK)" || goto failed
"%NODE%" server.mjs --check-port || goto failed
if /i "%~1"=="--check" (
  "%NODE%" cli.mjs list >nul || goto failed
  if defined GITSYS (echo Git: system PATH ^(bundled MinGit unused^)) else if exist "runtime\git\cmd\git.exe" (echo Git: bundled MinGit fallback) else (echo Git: system PATH)
  echo SpecFlow preflight OK
  goto success
)
if not exist ".local\git.json" if not exist ".local\demo-repo" (
  "%NODE%" demo.mjs || goto failed
)
if /i "%~1"=="--no-browser" (
  "%NODE%" server.mjs || goto failed
) else (
  "%NODE%" server.mjs --open-browser || goto failed
)
:success
popd
exit /b 0
:incomplete
echo Incomplete SpecFlow package. Extract the entire ZIP first.
:failed
echo SpecFlow failed. See the error above.
if "%~1"=="" pause
popd
exit /b 1
