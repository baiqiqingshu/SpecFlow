// OpenBitFun 集成安装：内置 skill 安装/状态、小应用导入包生成。
// dispatch 动作：installSkills / skillsStatus / installMiniapp / bridgeInfo。
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {homedir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {appRoot,config,dataDir,homeDir,isRelease} from './config.mjs'
import {info as bridgeAddress,status as bridgeStatus} from './bridge.mjs'

const NAMES=['sf','sf-desktop']
const read=p=>readFileSync(p,'utf8')
const globalSkills=()=>join(process.env.APPDATA||join(homedir(),'AppData/Roaming'),'openbitfun','skills')
const skillsSource=()=>isRelease()?join(homeDir(),'skills'):join(appRoot(),'.agents','skills')
const miniappSource=()=>isRelease()?join(homeDir(),'openbitfun'):join(appRoot(),'openbitfun-app')

function files(dir,prefix='',out=new Map()){
  for(const e of readdirSync(dir,{withFileTypes:true})){
    const rel=prefix?`${prefix}/${e.name}`:e.name
    if(e.isSymbolicLink()) continue
    if(e.isDirectory()) files(join(dir,e.name),rel,out)
    else if(e.isFile()) out.set(rel,readFileSync(join(dir,e.name)))
  }
  return out
}
// 与 install-sf.mjs 一致：在首个一级标题前写入应用根/node 绑定说明
function bind(text){
  const root=appRoot(),node=config().nodePath||process.execPath
  const note=`应用根：${JSON.stringify(root)}。所有 SpecFlow CLI 命令须在该目录执行（CLI 为 ${JSON.stringify(join(root,'cli.mjs'))}），将 node 替换为 ${JSON.stringify(node)}（PowerShell 使用 & 调用）。业务代码仍在原工作区操作。\n\n`
  return text.replace(/^# /m,()=>note+'# ')
}
function bundle(name){
  const dir=join(skillsSource(),name)
  if(!existsSync(join(dir,'SKILL.md'))) throw Error(`找不到内置 skill：${dir}`)
  const out=files(dir)
  out.set('SKILL.md',Buffer.from(bind(out.get('SKILL.md').toString('utf8').replace(/^\uFEFF/,''))))
  return out
}
function names(){
  if(!existsSync(skillsSource())) return []
  return NAMES.filter(n=>existsSync(join(skillsSource(),n,'SKILL.md')))
}
function same(dir,want){
  if(!existsSync(dir)) return false
  const have=files(dir)
  return have.size===want.size&&[...want].every(([p,b])=>have.get(p)?.equals(b))
}
function realDir(path){
  for(let p=path;dirname(p)!==p;p=dirname(p)) if(lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error(`请使用真实目录：${p}`)
}
function base(scope,target){
  if(scope==='global') return globalSkills()
  if(scope!=='project') throw Error('scope 须为 project 或 global')
  if(typeof target!=='string'||!target.trim()) throw Error('请指定项目目录')
  const dir=resolve(target.trim())
  if(!statSync(dir,{throwIfNoEntry:false})?.isDirectory()) throw Error(`项目目录不存在：${dir}`)
  return join(dir,'.agents','skills')
}

export function installSkills({scope='project',target}={}){
  const dir=base(scope,target)
  if(scope==='project'&&resolve(dir).toLowerCase()===resolve(skillsSource()).toLowerCase()) throw Error('目标是 SpecFlow 自身，请选择业务项目目录')
  realDir(dir)
  const list=names()
  if(!list.length) throw Error('未找到内置 skill 源目录')
  const ts=Date.now()
  mkdirSync(dir,{recursive:true})
  return list.map(name=>{
    const dest=join(dir,name)
    try {
      const want=bundle(name)
      if(same(dest,want)) return {name,path:dest,status:'unchanged'}
      let backup
      if(existsSync(dest)){
        backup=join(dirname(dir),`${name}-backup-${ts}`)
        renameSync(dest,backup)
      }
      const stage=mkdtempSync(join(dir,`.${name}-stage-`))
      try {
        for(const [rel,buf] of want){
          const p=join(stage,rel)
          mkdirSync(dirname(p),{recursive:true})
          writeFileSync(p,buf)
        }
        renameSync(stage,dest)
      } catch(e){
        rmSync(stage,{recursive:true,force:true})
        if(backup&&!existsSync(dest)) renameSync(backup,dest)
        throw e
      }
      return {name,path:dest,status:backup?'updated':'installed',backup}
    } catch(e){ return {name,path:dest,status:'failed',error:e.message} }
  })
}

export function skillsStatus({target}={}){
  const list=names()
  const scopes=[['global',globalSkills()]]
  if(typeof target==='string'&&target.trim()) scopes.push(['project',join(resolve(target.trim()),'.agents','skills')])
  return {available:list,scopes:scopes.map(([scope,dir])=>({scope,dir,skills:list.map(name=>{
    const dest=join(dir,name)
    const installed=existsSync(join(dest,'SKILL.md'))
    let upToDate=false
    try { upToDate=installed&&same(dest,bundle(name)) } catch { /* 源缺失 */ }
    return {name,installed,upToDate}
  })}))}
}

const PRESET=/\/\*SF_PRESET\*\/[\s\S]*?\/\*END\*\//
export function buildMiniapp(out,preset){
  const src=miniappSource()
  if(!existsSync(join(src,'meta.json'))) throw Error(`找不到小应用包源：${src}`)
  rmSync(out,{recursive:true,force:true})
  mkdirSync(out,{recursive:true})
  for(const f of ['meta.json','package.json','README.md']) if(existsSync(join(src,f))) cpSync(join(src,f),join(out,f))
  mkdirSync(join(out,'source'),{recursive:true})
  for(const f of readdirSync(join(src,'source'))) cpSync(join(src,'source',f),join(out,'source',f))
  if(preset){
    const ui=join(out,'source','ui.js')
    writeFileSync(ui,read(ui).replace(PRESET,()=>`/*SF_PRESET*/${JSON.stringify(preset)}/*END*/`))
  }
  const meta=JSON.parse(read(join(out,'meta.json')).replace(/^\uFEFF/,''))
  const s=f=>read(join(out,'source',f))
  const one={name:meta.name,description:meta.description,icon:meta.icon,category:meta.category,tags:meta.tags,permissions:meta.permissions,html:s('index.html'),css:s('style.css'),uiJs:s('ui.js'),workerJs:s('worker.js')}
  writeFileSync(join(out,'specflow-bridge.miniapp.json'),JSON.stringify(one,null,2)+'\n')
  return out
}

export function installMiniapp({open=false}={}){
  const {url,token}=bridgeAddress()
  const out=join(dataDir(),'openbitfun-miniapp','specflow-bridge')
  buildMiniapp(out,{base:url,token})
  if(open&&process.platform==='win32'){
    try { spawn('explorer.exe',[out],{detached:true,stdio:'ignore'}).unref() } catch { /* 忽略 */ }
  }
  return {path:out,json:join(out,'specflow-bridge.miniapp.json'),text:installText(out)}
}
function installText(path){
  return `已生成 OpenBitFun 小应用包（已预置地址与令牌）：\n${path}\n\n安装：OpenBitFun → 首页「小应用」→「导入小应用」→ 选择上面的文件夹。\n导入后打开“SpecFlow 桥”并保持打开；SpecFlow 桌面端点击「在 OpenBitFun 执行」即可在其中创建 Agent 会话。\n重复导入会生成新的应用副本，请先在 OpenBitFun 中删除旧的“SpecFlow 桥”。`
}

export function bridgeInfo(){
  const {url,token,port}=bridgeAddress()
  const pkg=join(dataDir(),'openbitfun-miniapp','specflow-bridge')
  return {url,port,token,miniappSource:miniappSource(),miniappPath:pkg,miniappBuilt:existsSync(join(pkg,'meta.json')),skillsDir:{global:globalSkills(),source:skillsSource()},connected:bridgeStatus().connected,text:installText(pkg)}
}
