import {rmSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, cpSync, existsSync, readdirSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {build} from './build.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const dist = join(root, 'dist')
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const name = `SpecFlow-${version}-win-x64`
const stage = join(dist, name)
const warn = text => console.warn(`警告：${text}`)
const copy = (from, to) => cpSync(join(root, from), join(stage, to), {recursive: true})

function csc() {
  const windir = process.env.SystemRoot || 'C:\\Windows'
  for (const dir of ['Framework64', 'Framework']) {
    const path = join(windir, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe')
    if (existsSync(path)) return path
  }
  throw Error('找不到 csc.exe（需要 .NET Framework 4.x）')
}

const app = await build()
rmSync(stage, {recursive: true, force: true})
mkdirSync(stage, {recursive: true})
execFileSync(csc(), ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', '/r:System.dll', '/r:System.Windows.Forms.dll', `/win32icon:${join(root, 'launcher', 'icon.ico')}`, `/out:${join(stage, 'SpecFlow.exe')}`, join(root, 'launcher', 'SpecFlow.cs')], {stdio: 'inherit'})
writeFileSync(join(stage, 'config.json'), JSON.stringify({demo: true, port: 42731, io: 'native', python: 'python', gitPath: '', openbitfun: {enabled: true}}, null, 2) + '\n')
cpSync(app, join(stage, 'app'), {recursive: true})

if (existsSync(join(root, 'bridge'))) {
  mkdirSync(join(stage, 'bridge'))
  for (const f of readdirSync(join(root, 'bridge')).filter(f => f.endsWith('.py'))) copy(`bridge/${f}`, `bridge/${f}`)
} else warn('缺少 bridge/ 目录，已跳过')

mkdirSync(join(stage, 'skills'))
for (const skill of ['sf', 'sf-desktop']) {
  if (existsSync(join(root, '.agents', 'skills', skill))) copy(`.agents/skills/${skill}`, `skills/${skill}`)
  else warn(`缺少 .agents/skills/${skill}，已跳过`)
}
if (existsSync(join(root, 'openbitfun-app'))) copy('openbitfun-app', 'openbitfun')
else warn('缺少 openbitfun-app/，已跳过')
copy('demo', 'demo')
{
  const tmp = mkdtempSync(join(tmpdir(), 'sf-demo-'))
  try {
    cpSync(join(root, 'core'), join(tmp, 'core'), {recursive: true})
    for (const f of ['demo.mjs', 'server.mjs', 'workflows.json', 'package.json']) cpSync(join(root, f), join(tmp, f))
    console.log('生成示例规格仓种子…')
    execFileSync(process.execPath, [join(tmp, 'demo.mjs')], {cwd: tmp, env: {...process.env, SPECFLOW_HOME: tmp, SPECFLOW_CONFIG: join(tmp, 'config.json')}, stdio: 'inherit'})
    cpSync(join(tmp, '.local', 'demo-repo'), join(stage, 'demo', 'spec'), {recursive: true, filter: src => basename(src) !== '.git'})
  } finally { rmSync(tmp, {recursive: true, force: true}) }
}

mkdirSync(join(stage, 'docs'))
for (const doc of ['安装与使用.md', 'contract.md', 'Agent部署说明书.md', '实施说明-0.8.5.md']) {
  if (existsSync(join(root, 'docs', doc))) copy(`docs/${doc}`, `docs/${doc}`)
  else warn(`缺少 docs/${doc}，已跳过`)
}

writeFileSync(join(stage, 'README.txt'), `SpecFlow ${version} 快速开始（Windows x64）\r
\r
1. 前置条件：系统已安装 Node.js 20 或更高版本和 Git，并且 node、git 在 PATH 中。\r
   发布包不内置 node 与 git，使用系统 git，复用你本机 ~/.ssh 与 Git 登录状态。\r
2. 完整解压本压缩包到可写的本地目录（路径可含中文和空格）。\r
3. 双击 SpecFlow.exe：自动启动本机服务并打开独立应用窗口。\r
   默认 config.json 中 demo=true，首次启动会在 data\\demo-repo 生成会议室预约示例。\r
4. 停止服务：SpecFlow.exe --stop    环境自检：SpecFlow.exe --doctor\r
   日志：logs\\specflow.log\r
5. 命令行：node app\\cli.mjs list\r
6. 内网使用 OpenBitFun/GenMate：见 docs\\Agent部署说明书.md 第 5.0 节「原生一键执行」。\r
   在本机宿主一次性授权并配置后，点「执行」就打开主对话区，左侧保留会话历史；无需粘贴指令或打开小应用。\r
7. 在对话中输入 /sf help 查看帮助。以 AR123 为例，按需选择一种模式：\r
   快速：/sf quick AR123    标准：/sf standard AR123    完整：/sf full AR123\r
\r
目录说明：app 编译产物；bridge Python 文件转接层；skills 内置技能；openbitfun OpenBitFun 小应用；\r
demo 示例种子；docs 使用文档；data 运行后生成（升级时请保留）。\r
详细说明见 docs\\安装与使用.md；内网 Agent 部署见 docs\\Agent部署说明书.md。\r
`)

const zip = join(dist, `${name}.zip`)
rmSync(zip, {force: true})
execFileSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', dist, name], {stdio: 'inherit'})
const hash = createHash('sha256').update(readFileSync(zip)).digest('hex')
writeFileSync(`${zip}.sha256`, `${hash}  ${name}.zip\n`)
console.log(`已生成：${zip}\nSHA256：${hash}\n大小：${(statSync(zip).size / 1024).toFixed(0)} KiB`)
