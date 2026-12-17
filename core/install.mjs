// OpenBitFun 集成安装：内置 skill 安装/状态、小应用导入包生成、小应用直接安装/更新到 OpenBitFun。
// dispatch 动作：installSkills / skillsStatus / installMiniapp / installMiniappHost / bridgeInfo。
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {homedir,tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {appRoot,config,dataDir,homeDir,isRelease} from './config.mjs'
import {info as bridgeAddress,status as bridgeStatus} from './bridge.mjs'

const NAMES=['sf','sf-desktop']
const read=p=>readFileSync(p,'utf8')
const appData=()=>process.env.APPDATA||join(homedir(),'AppData/Roaming')
// 宿主目录探测：SPECFLOW_HOST_DIR 优先；其次 %APPDATA%/openbitfun，再 %APPDATA%/genmate（内网换皮）；都不存在回退 openbitfun
export function hostDir(){
  const env=process.env.SPECFLOW_HOST_DIR
  if(typeof env==='string'&&env.trim()) return resolve(env.trim())
  for(const name of ['openbitfun','genmate']) if(statSync(join(appData(),name),{throwIfNoEntry:false})?.isDirectory()) return join(appData(),name)
  return join(appData(),'openbitfun')
}
const globalSkills=()=>join(hostDir(),'skills')
const hostData=()=>join(hostDir(),'data')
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
// 主会话领取指令：用户在任意 OpenBitFun 主会话中发送（与 bind() 同样绑定应用根与 node 路径）
export function claimText(){
  const root=appRoot(),node=config().nodePath||process.execPath
  return `领取 SpecFlow 任务：在 "${root}" 运行 "${node}" cli.mjs tasks claim（PowerShell 用 & 调用）获取任务并在本会话执行，完成后按说明回报`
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
// 宿主 get_miniapp 先读 compiled.html，缺失会直接报 "Compiled HTML not found"；这里写入占位文件满足加载前置条件，
// 宿主打开小应用时仍会按 source/ 重新编译出真正的界面。
export const COMPILED_PLACEHOLDER='<!DOCTYPE html><html><head><meta charset="utf-8"><title>SpecFlow 桥</title></head><body><p>SpecFlow 桥（由 OpenBitFun 打开时重新编译）</p></body></html>'
export function buildMiniapp(out,preset){
  const src=miniappSource()
  if(!existsSync(join(src,'meta.json'))) throw Error(`找不到小应用包源：${src}`)
  rmSync(out,{recursive:true,force:true})
  mkdirSync(out,{recursive:true})
  for(const f of ['meta.json','package.json','README.md']) if(existsSync(join(src,f))) cpSync(join(src,f),join(out,f))
  mkdirSync(join(out,'source'),{recursive:true})
  for(const f of readdirSync(join(src,'source'))) cpSync(join(src,'source',f),join(out,'source',f))
  writeFileSync(join(out,'compiled.html'),COMPILED_PLACEHOLDER)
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
  return `已生成 OpenBitFun 小应用包（已预置地址与令牌）：\n${path}\n\n安装：OpenBitFun → 首页「小应用」→「导入小应用」→ 选择上面的文件夹。\n导入后打开“SpecFlow 桥”并保持打开；这是可选的后台会话方式（默认方式是在 OpenBitFun 主会话中发送“领取 SpecFlow 任务”）。\n重复导入会生成新的应用副本，请先在 OpenBitFun 中删除旧的“SpecFlow 桥”。`
}

export function bridgeInfo(){
  const {url,token,port}=bridgeAddress()
  const pkg=join(dataDir(),'openbitfun-miniapp','specflow-bridge')
  return {url,port,token,claim:claimText(),appRoot:appRoot(),nodePath:config().nodePath||process.execPath,miniappSource:miniappSource(),miniappPath:pkg,miniappBuilt:existsSync(join(pkg,'meta.json')),skillsDir:{global:globalSkills(),source:skillsSource()},connected:bridgeStatus().connected,text:installText(pkg)}
}

// —— 直接安装/更新到 OpenBitFun：%APPDATA%/openbitfun/data/miniapps/specflow-bridge/（或 genmate（内网换皮）的 %APPDATA%/genmate/...） ——
// 宿主以目录名为应用 id（meta.json 的 id 须一致），get_miniapp 先读 compiled.html（缺失直接报错），之后按 source/ 重新编译；
// 因此安装与更新都会写入 compiled.html 占位文件（而不是删除它）。
// 该目录同时是小应用的数据目录（storage.json、tasks/ 等），更新时只替换 MANAGED 中的条目，其余原样保留。
const HOST_ID='specflow-bridge'
const SYNC_FILE='.specflow-sync.json'
const MANAGED=['source','package.json','meta.json','compiled.html',SYNC_FILE]
const LIFECYCLE=['id','version','created_at','updated_at','runtime']
const EN={name:'SpecFlow Bridge',description:'Receives "Run in OpenBitFun" tasks from the SpecFlow desktop, creates Agent sessions and reports progress; watch and intervene in the app at any time.',tags:['SpecFlow','intranet dev']}
const readJson=p=>{ try { return JSON.parse(read(p).replace(/^\uFEFF/,'')) } catch { return null } }
const sha=b=>createHash('sha256').update(b).digest('hex')

// miniapps 下其他名称含 SpecFlow 的应用（以前手动导入的随机 id 副本），只列出不删除
function hostOthers(apps){
  if(!existsSync(apps)) return []
  const out=[]
  for(const e of readdirSync(apps,{withFileTypes:true})){
    if(!e.isDirectory()||e.name===HOST_ID||e.name.startsWith('.')) continue
    const meta=readJson(join(apps,e.name,'meta.json'))
    if(meta&&String(meta.name||'').includes('SpecFlow')) out.push({id:e.name,name:meta.name,path:join(apps,e.name)})
  }
  return out
}

export function installMiniappToHost({check=false}={}){
  const data=hostData(),apps=join(data,'miniapps'),dest=join(apps,HOST_ID)
  if(!statSync(data,{throwIfNoEntry:false})?.isDirectory()) return {status:'skipped',reason:`未检测到 OpenBitFun/GenMate（${hostDir()}）`,path:dest,others:[]}
  const others=hostOthers(apps)
  const {url,token}=bridgeAddress()
  const tmp=mkdtempSync(join(tmpdir(),'sf-miniapp-'))
  try {
    const pkg=buildMiniapp(join(tmp,'pkg'),{base:url,token})
    const meta=readJson(join(pkg,'meta.json'))||{}
    const body=Object.fromEntries(Object.entries(meta).filter(([k])=>!LIFECYCLE.includes(k)))
    if(!body.i18n) body.i18n={locales:{'zh-CN':{name:body.name,description:body.description,tags:body.tags},'en-US':EN}}
    const pkgJson=existsSync(join(pkg,'package.json'))?read(join(pkg,'package.json')):JSON.stringify({dependencies:{},name:`miniapp-${HOST_ID}`,private:true},null,2)+'\n'
    const source=[...files(join(pkg,'source'))].sort(([a],[b])=>a<b?-1:a>b?1:0)
    const hash='sha256:'+sha(JSON.stringify({meta:body,pkg:pkgJson,source:source.map(([p,b])=>[p,sha(b)])}))

    const oldMeta=readJson(join(dest,'meta.json'))
    const synced=readJson(join(dest,SYNC_FILE))
    const complete=oldMeta?.id===HOST_ID&&(existsSync(join(dest,'compiled.html'))||source.every(([p])=>existsSync(join(dest,'source',p))))
    if(synced?.hash===hash&&complete) return {status:'unchanged',path:dest,others}
    const status=oldMeta?'updated':'installed'
    if(check) return {status,path:dest,others,check:true}

    const now=Date.now()
    const version=Number.isInteger(oldMeta?.version)?oldMeta.version+1:1
    const full={id:HOST_ID,name:body.name,description:body.description,icon:body.icon,category:body.category,tags:body.tags,version,
      created_at:Number.isFinite(oldMeta?.created_at)?oldMeta.created_at:now,updated_at:now,...body,
      runtime:{source_revision:'',content_hash:'',deps_revision:'',deps_dirty:false,worker_restart_required:false,ui_recompile_required:true}}
    mkdirSync(apps,{recursive:true})
    // 先在同盘临时目录写齐，再替换受管条目；任一步失败回滚，不留半成品
    const stage=mkdtempSync(join(data,'.specflow-bridge-stage-'))
    let backup
    try {
      mkdirSync(join(stage,'source'))
      for(const [p,b] of source){ mkdirSync(dirname(join(stage,'source',p)),{recursive:true}); writeFileSync(join(stage,'source',p),b) }
      writeFileSync(join(stage,'compiled.html'),COMPILED_PLACEHOLDER)
      writeFileSync(join(stage,'package.json'),pkgJson)
      if(!existsSync(join(dest,'storage.json'))) writeFileSync(join(stage,'storage.json'),'{}')
      writeFileSync(join(stage,SYNC_FILE),JSON.stringify({hash,syncedAt:now},null,2)+'\n')
      writeFileSync(join(stage,'meta.json'),JSON.stringify(full,null,2)+'\n')
      if(!existsSync(dest)) renameSync(stage,dest)
      else {
        backup=mkdtempSync(join(data,'.specflow-bridge-old-'))
        const moved=[],placed=[]
        try {
          for(const n of MANAGED) if(existsSync(join(dest,n))){ renameSync(join(dest,n),join(backup,n)); moved.push(n) }
          const items=readdirSync(stage).sort((a,b)=>(a==='meta.json')-(b==='meta.json')) // meta.json 最后落位
          for(const n of items){ renameSync(join(stage,n),join(dest,n)); placed.push(n) }
        } catch(e){
          for(const n of placed) rmSync(join(dest,n),{recursive:true,force:true})
          for(const n of moved) try { renameSync(join(backup,n),join(dest,n)) } catch { /* 尽力恢复 */ }
          throw e
        }
      }
    } finally {
      rmSync(stage,{recursive:true,force:true})
      if(backup) rmSync(backup,{recursive:true,force:true})
    }
    return {status,path:dest,others,version}
  } finally { rmSync(tmp,{recursive:true,force:true}) }
}
