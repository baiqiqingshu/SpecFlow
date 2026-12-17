#!/usr/bin/env node
import * as fs from 'node:fs'
import {join, dirname, resolve} from 'node:path'
import {homedir} from 'node:os'
import {createInterface} from 'node:readline/promises'
import {fileURLToPath} from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const read = path => fs.readFileSync(path,'utf8')
const binding = join(here,'instance.json')
const {root,node,version,skills} = fs.existsSync(binding) ? JSON.parse(read(binding)) :
  {root:here,node:process.execPath,version:JSON.parse(read(join(here,'package.json'))).version}
const args = process.argv.slice(2)
const project = resolve('.agents/skills')
// 宿主目录探测：SPECFLOW_HOST_DIR > %APPDATA%/openbitfun 存在 > %APPDATA%/genmate（内网换皮）存在 > 默认 openbitfun
const appDataRoot = process.env.APPDATA || join(homedir(),'AppData/Roaming')
const hostBase = process.env.SPECFLOW_HOST_DIR?.trim() ? resolve(process.env.SPECFLOW_HOST_DIR.trim()) :
  fs.statSync(join(appDataRoot,'openbitfun'),{throwIfNoEntry:false})?.isDirectory() ? join(appDataRoot,'openbitfun') :
  fs.statSync(join(appDataRoot,'genmate'),{throwIfNoEntry:false})?.isDirectory() ? join(appDataRoot,'genmate') :
  join(appDataRoot,'openbitfun')
const globalDir = join(hostBase,'skills')
const base = args.includes('--global') ? globalDir : project
const target = join(base,'sf')
const source = skills || join(root,'.agents/skills/sf')

async function install() {
  if(args.some(a=>!['--global','--project','--check','--update'].includes(a)) || (args.includes('--global') && args.includes('--project'))) throw Error('请选择 --project 或 --global，可附加 --check 或 --update')
  console.log(`SpecFlow ${version} · ${root}\n目标：${target}`)
  for(const name of ['sf','pptx-builder','uml-studio','webapp-testing']) {
    const found = [project,globalDir].filter(dir=>fs.existsSync(join(dir,name,'SKILL.md')))
    console.log(name,found.join(' / ') || '未发现文件')
  }
  console.log('请在 BitFun 新会话确认技能已加载，按需验证 PPT、绘图和网页测试。缺少可选技能不影响安装。')
  if(!fs.existsSync(node) || !fs.existsSync(join(root,'cli.mjs')) || JSON.parse(read(join(root,'package.json'))).version!==version) throw Error('实例已移动或升级，请重新复制命令')
  const files = new Map([['SKILL.md',read(join(source,'SKILL.md')).replace('# /sf',()=>`应用根：${JSON.stringify(root)}。所有 SpecFlow CLI 命令须在该目录执行，将 node 替换为 ${JSON.stringify(node)}（PowerShell 使用 & 调用）。业务代码仍在原工作区操作。\n\n# /sf`)]])
  for(const {id} of JSON.parse(read(join(root,'workflows.json')))) {
    if(!/^[a-z0-9-]+$/.test(id)) throw Error('工作流编号无效')
    const path = `references/${id}.md`
    files.set(path,read(join(source,path)))
  }
  if(args.includes('--check')) return console.log('实例文件检查通过；未写入。')
  for(let path=target;dirname(path)!==path;path=dirname(path)) if(fs.lstatSync(path,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error(`请使用真实目录：${path}`)
  if(target.toLowerCase()===source.toLowerCase()) throw Error('当前目录是 SpecFlow 自身，请切换到业务项目')
  let backup
  if(fs.existsSync(target)) {
    if([...files].every(([p,text])=>fs.existsSync(join(target,p)) && read(join(target,p))===text)) return console.log('已是当前版本，无需更新')
    if(!args.includes('--update') || !process.stdin.isTTY) throw Error('目标已存在，未覆盖。请检查本地修改后在交互终端使用 --update')
    backup = join(dirname(base),`sf-backup-${Date.now()}`)
    const rl = createInterface({input:process.stdin,output:process.stdout})
    try { if(await rl.question(`备份至 ${backup} 后替换？输入 yes 确认：`)!=='yes') return } finally {rl.close()}
  }
  fs.mkdirSync(base,{recursive:true})
  const stage = fs.mkdtempSync(join(dirname(base),'sf-stage-'))
  fs.mkdirSync(join(stage,'references'))
  for(const [path,text] of files) fs.writeFileSync(join(stage,path),text,{flag:'wx'})
  if(backup) fs.renameSync(target,backup)
  try { fs.renameSync(stage,target) } catch(e) { if(backup) fs.renameSync(backup,target); throw e }
  console.log('已安装。请重新打开项目并在新会话检查 /sf。安装副本含本机路径，请勿提交。')
}
install().catch(e=>{console.error(e.message);process.exitCode=1})
