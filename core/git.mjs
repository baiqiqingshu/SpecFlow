import {execFileSync,execFile} from 'node:child_process'
import {lstatSync,mkdirSync,readdirSync,readFileSync} from 'node:fs'
import {join,resolve,parse,relative,dirname} from 'node:path'
import {readText,readBuffer,readMany,writeText,writeBuffer} from './fsio.mjs'
import {config as appConfig,dataDir} from './config.mjs'

const config=join(dataDir(),'git.json')
const stat=p=>lstatSync(p,{throwIfNoEntry:false})
function check(ok,message){if(!ok) throw Error(message)}

// 检查每一级，包括断链、Windows junction 和已有文件的硬链接。
function safe(path,file=false){
  let p=parse(path).root
  for(const part of relative(p,path).split(/[\\/]/).filter(Boolean)){
    p=join(p,part)
    const s=stat(p)
    if(!s) break
    check(!s.isSymbolicLink() && (file && p===path ? s.isFile() && s.nlink===1 : s.isDirectory()),'不允许链接或异常文件类型')
  }
  return path
}
let settingsMem
function settings(){
  safe(config,true)
  const s=stat(config)
  if(!s) return {root:'',users:{}}
  const key=`${s.mtimeMs}|${s.size}|${s.ino}`
  if(settingsMem?.key!==key) settingsMem={key,text:readText(config)}
  return JSON.parse(settingsMem.text)
}
function gitEnv(){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'}
  for(const key of Object.keys(env)) if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)$/i.test(key)) delete env[key]
  return env
}
const gitArgs=args=>['--literal-pathspecs','-c','core.quotepath=false','-c','core.fsmonitor=false',...args]
function git(root,...args){
  try {
    return execFileSync(appConfig().gitPath||'git',gitArgs(args),{
      cwd:root,env:gitEnv(),encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,maxBuffer:32*1024*1024
    }).replace(/\r?\n$/,'')
  } catch(e){
    if(e.code==='ENOENT') throw Error('找不到 Git 或仓库目录')
    throw Error(`Git ${args[0]} 失败，请检查仓库、权限或合并冲突`)
  }
}
// 后台刷新用：只读命令，不阻塞也不拖住进程退出。
function gitAsync(root,args,done){
  try {
    const child=execFile(appConfig().gitPath||'git',gitArgs(args),{cwd:root,env:gitEnv(),encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024},(e,out)=>done(e?null:out.replace(/\r?\n$/,'')))
    child.unref();child.stdout?.unref?.();child.stderr?.unref?.()
  } catch { done(null) }
}
const managedRoots=['projects','requirements','issues','knowledge','.specflow']
function hasRepo(root){return !!root && !!stat(safe(join(root,'.git')))}
// 普通独立 .git 目录（无 worktree/reftable/sha256/include）才走原生读取，其余回退 git 命令。
let cfgMem
function configInfo(root){
  const dir=join(root,'.git'), file=join(dir,'config'), s=stat(file)
  const key=s?`${root}|${s.mtimeMs}|${s.size}|${s.ino}`:`${root}|`
  if(cfgMem?.key===key) return cfgMem
  let text=''
  try { text=readFileSync(file,'utf8') } catch { /* 无配置 */ }
  const plain=!!s && !!stat(dir)?.isDirectory() && !!stat(join(dir,'objects')) && !!stat(join(dir,'refs')) && !stat(join(dir,'reftable')) && !stat(join(dir,'commondir')) &&
    !/^\s*(\[\s*(include|extensions)|worktree\s*=|bare\s*=\s*true|objectformat\s*=|refstorage\s*=)/im.test(text)
  const origin=/^\s*\[\s*(include|remote\s+"origin"\s*\])/im.test(text) || !!stat(join(dir,'remotes'))
  return cfgMem={key,plain,origin,remote:undefined}
}
let verified=''
function repo(root){
  check(hasRepo(root),'请选择普通 Git 工作区根目录')
  const s=stat(join(root,'.git')), key=`${root}|${s.ino}|${s.birthtimeMs}`
  if(verified===key) return
  if(!configInfo(root).plain) check(relative(root,git(root,'rev-parse','--show-toplevel'))==='','仓库根目录不匹配')
  verified=key
}
function userName(user){
  check(typeof user==='string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(user) && !user.includes('..') && !user.endsWith('.'),'用户标识无效')
  return user
}
function own(branch,user){return !!user && branch.startsWith(`users/${user}/`) && branch.split('/')[2]!==''}
function lines(text){return text?text.split(/\r?\n/):[]}
const oid=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
function readRef(dir,name,packed){
  try {
    const text=readFileSync(join(dir,name),'utf8').trim()
    if(oid.test(text)) return text
    if(text.startsWith('ref: ')) return readRef(dir,text.slice(5),packed)
  } catch { /* 不是松散 ref，查 packed-refs */ }
  return packed.get(name)||''
}
function walkHeads(dir,prefix,out){
  let entries
  try { entries=readdirSync(join(dir,prefix),{withFileTypes:true}) } catch { return }
  for(const e of entries){
    if(e.isDirectory()) walkHeads(dir,`${prefix}/${e.name}`,out)
    else if(!e.name.endsWith('.lock') && oid.test(readFileSync(join(dir,prefix,e.name),'utf8').trim())) out.add(`${prefix}/${e.name}`)
  }
}
function nativeRefs(root){
  if(!configInfo(root).plain) return null
  const dir=join(root,'.git')
  try {
    const text=readFileSync(join(dir,'HEAD'),'utf8').trim()
    const packed=new Map()
    try {
      for(const line of readFileSync(join(dir,'packed-refs'),'utf8').split(/\r?\n/)){
        const m=/^([0-9a-f]{40,64}) (\S.*)$/.exec(line)
        if(m) packed.set(m[2],m[1])
      }
    } catch { /* 无 packed-refs */ }
    const m=/^ref: refs\/heads\/(.+)$/.exec(text)
    if(!m && !oid.test(text)) return null
    const names=new Set([...packed.keys()].filter(n=>n.startsWith('refs/heads/')))
    walkHeads(dir,'refs/heads',names)
    const branch=m?m[1]:''
    return {text,branch,head:m?readRef(dir,`refs/heads/${branch}`,packed):text,
      branches:[...names].map(n=>n.slice(11)).sort((a,b)=>a<b?-1:a>b?1:0),
      master:readRef(dir,'refs/heads/master',packed),origin:branch?readRef(dir,`refs/remotes/origin/${branch}`,packed):''}
  } catch { return null }
}
function gitRefs(root){
  const val=ref=>{try{return git(root,'rev-parse','--verify','-q',ref)}catch{return ''}}
  const branch=git(root,'branch','--show-current')
  return {text:'',branch,head:val('HEAD'),branches:lines(git(root,'for-each-ref','--format=%(refname:short)','refs/heads/')),
    master:val('refs/heads/master'),origin:branch?val(`refs/remotes/origin/${branch}`):''}
}
function refsOf(root){return nativeRefs(root)||gitRefs(root)}
function current(root){return refsOf(root).branch}
function headOf(root){
  const head=refsOf(root).head
  check(head,'Git rev-parse 失败，请检查仓库、权限或合并冲突')
  return head
}
const pendingFiles=['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','sequencer','BISECT_START']
function pending(root){return pendingFiles.some(name=>stat(join(root,'.git',name)))}
// 一次 status 同时拿到分支、HEAD 与脏标记；写入前一律用它重新校验，不走 TTL 缓存。
function porcelain(root){
  const out=git(root,'status','--porcelain=v2','--branch','--untracked-files=normal','--ignore-submodules=none')
  let head='',branch='',dirty=false
  for(const line of lines(out)){
    if(line.startsWith('# branch.oid ')) head=line.slice(13)
    else if(line.startsWith('# branch.head ')) branch=line.slice(14)
    else if(line && !line.startsWith('#')) dirty=true
  }
  return {head:head==='(initial)'?'':head,branch:branch==='(detached)'?'':branch,dirty:dirty||pending(root)}
}
// 只读展示用的脏标记：HEAD/refs/index 指纹变化或超过 TTL 才重新 status；外部改工作区文件最多滞后一个 TTL。
const dirtyTtl=2000
let dirtyMem
function fingerprint(root,refs){
  const s=stat(join(root,'.git','index'))
  return `${root}|${refs.text}|${refs.head}|${refs.master}|${refs.origin}|${refs.branches.join(',')}|${s?`${s.mtimeMs}|${s.size}|${s.ino}`:''}`
}
function dirty(root,refs){
  if(pending(root)) return true
  const fp=fingerprint(root,refs), now=Date.now()
  if(dirtyMem?.fp===fp && now-dirtyMem.at<dirtyTtl) return dirtyMem.dirty
  const value=!!git(root,'status','--porcelain=v2','--untracked-files=normal','--ignore-submodules=none')
  dirtyMem={fp,at:now,dirty:value}
  return value
}
function clean(root){check(!porcelain(root).dirty,'工作区不干净或 Git 操作未完成')}
function identity(user){
  userName(user)
  return ['-c',`user.name=${user}`,'-c',`user.email=${user}@specflow.invalid`]
}

// 已跟踪路径直接解析 .git/index；格式不支持（split/sparse index、sha256）时回退 ls-files。
let indexMem
function parseIndex(b){
  if(b.length<32 || b.toString('latin1',0,4)!=='DIRC') return null
  const ver=b.readUInt32BE(4), count=b.readUInt32BE(8)
  if(ver<2 || ver>4) return null
  const out=[]
  let p=12, prev=Buffer.alloc(0)
  for(let i=0;i<count;i++){
    const start=p, flags=b.readUInt16BE(p+60)
    p+=62
    if(ver>=3 && flags&0x4000) p+=2
    let name
    if(ver===4){
      let c=b[p++], strip=c&127
      while(c&128){c=b[p++];strip=((strip+1)<<7)+(c&127)}
      const end=b.indexOf(0,p)
      name=Buffer.concat([prev.subarray(0,prev.length-strip),b.subarray(p,end)])
      p=end+1
    }else{
      const end=b.indexOf(0,p)
      name=b.subarray(p,end)
      p=start+((p-start+name.length+8)&~7)
    }
    prev=name
    const text=name.toString('utf8')
    if(out[out.length-1]!==text) out.push(text)
  }
  while(p+8<=b.length-20){
    const sig=b.toString('latin1',p,p+4)
    if(sig==='link' || sig==='sdir') return null
    p+=8+b.readUInt32BE(p+4)
  }
  return out
}
function tracked(root){
  const s=stat(join(root,'.git','index'))
  const key=s?`${root}|${s.mtimeMs}|${s.size}|${s.ino}|${s.birthtimeMs}`:''
  if(key && indexMem?.key===key) return indexMem
  let list=null
  if(key && configInfo(root).plain) try { list=parseIndex(readFileSync(join(root,'.git','index'))) } catch { list=null }
  if(!list) list=git(root,'ls-files','-z').split('\0').filter(Boolean)
  return indexMem={key:key||`${root}|${Date.now()}`,list,set:new Set(list)}
}
function under(root,prefixes){
  return tracked(root).list.filter(p=>prefixes.some(x=>p===x || p.startsWith(x.endsWith('/')?x:x+'/')))
}

// log/diff/ahead 等重字段：按 (head,ref 指纹) 缓存，键不符即同步重算；本人提交后 log/ahead 增量更新，diff 统计后台预热。
let heavy={root:''}
const flying=new Map(),wanted=new Map()
function refresh(root,name,key,args,parse){
  wanted.set(name,key)
  if(flying.has(name)){flying.set(name,[root,name,key,args,parse]);return}
  flying.set(name,null)
  gitAsync(root,args,out=>{
    const next=flying.get(name)
    flying.delete(name)
    if(out!==null && wanted.get(name)===key && heavy.root===root && heavy[name]?.key!==key) try { heavy[name]={key,val:parse(out)} } catch { /* 下次同步重算 */ }
    if(next && heavy[name]?.key!==next[2]) refresh(...next)
  })
}
function part(root,name,key,args,parse,empty,mode){
  if(heavy.root!==root) heavy={root}
  if(mode!=='fresh' && heavy[name]?.key===key) return heavy[name].val
  let val
  try { val=parse(git(root,...args)) } catch { val=empty }
  return (heavy[name]={key,val}).val
}
const diffArgs=refs=>['diff','--no-ext-diff','--no-textconv','--no-renames','--stat',refs.branches.includes('master')?'refs/heads/master':'HEAD','--',...managedRoots]
const diffKey=(root,refs,dirty)=>`${refs.head}|${refs.master}|${dirty?`${Math.floor(Date.now()/dirtyTtl)}|${fingerprint(root,refs)}`:''}`
const aheadKey=(refs,branch)=>`${refs.head}|${refs.origin}|${branch}`
function aheadOf(root,refs,branch,mode){
  const ref=`refs/remotes/origin/${branch}`, known=!!refs.origin
  return part(root,'ahead',aheadKey(refs,branch),['log','--format=%h %s',known?`${ref}..HEAD`:'HEAD'],out=>{
    const list=lines(out)
    return {unpushed:list.length,unpushedAll:!known && list.length>0,ahead:list.slice(0,10)}
  },{unpushed:null,unpushedAll:false,ahead:[]},mode)
}
function heavyFields(root,state,refs,mode){
  state.log=part(root,'log',refs.head,['log','-20','--format=%h %as %s'],lines,[],mode).slice()
  if(state.remote && state.branch){
    const r=aheadOf(root,refs,state.branch,mode)
    state.unpushed=r.unpushed
    state.unpushedAll=r.unpushedAll
    state.ahead=r.ahead.slice()
  }
  state.diff=part(root,'diff',diffKey(root,refs,state.dirty),diffArgs(refs),x=>x,'',mode)
}
function remoteOf(root,mode){
  const info=configInfo(root)
  if(info.remote===undefined){
    if(!info.origin) info.remote=''
    else if(mode==='none') return ''
    else try { info.remote=git(root,'remote','get-url','origin').replace(/(\w+:\/\/)[^/]*@/,'$1') } catch { info.remote='' }
  }
  return info.remote
}
function resetCaches(){heavy={root:''};flying.clear();wanted.clear();dirtyMem=undefined;indexMem=undefined;cfgMem=undefined;verified=''}
// mode: 'none' 不含重字段；'cached'（默认）重字段走缓存，仅冷启动或外部变更时同步计算；'fresh' 全部重算。
export function gitState(mode='cached'){
  const {root,users}=settings()
  const user=users[root]||''
  const state={root,branch:'',branches:[],head:'',writable:false,user,dirty:false,remote:'',log:[],diff:'',unpushed:null,unpushedAll:false,ahead:[]}
  if(!hasRepo(root)) return {...state,root:''}
  repo(root)
  const refs=refsOf(root)
  state.branch=refs.branch
  state.branches=refs.branches.slice()
  state.dirty=dirty(root,refs)
  state.remote=remoteOf(root,mode)
  if(!state.branches.length && state.branch) return state
  state.head=refs.head
  check(state.head,'Git rev-parse 失败，请检查仓库、权限或合并冲突')
  state.writable=own(state.branch,user) && !state.dirty
  if(mode!=='none') heavyFields(root,state,refs,mode)
  return state
}

function switchBranch(root,name,create=false,user=''){
  check(typeof name==='string' && name && !name.startsWith('-') && !name.includes('@{'),'分支名无效')
  git(root,'check-ref-format',`refs/heads/${name}`)
  if(create){
    check(own(name,user),'只能创建本人分支 users/<user>/<topic>')
    git(root,'switch','-c',name)
  }else if(current(root)!==name) git(root,'switch','--no-guess',name)
}
function select(action,data){
  check(typeof data.root==='string' && data.root.trim(),'请指定仓库目录')
  const root=safe(resolve(data.root))
  const cfg=settings()
  const user=userName(data.user??cfg.users[root]??'')
  if(action!=='open'){
    check(!stat(root)||!readdirSync(root).length,'目标目录必须为空')
    mkdirSync(root,{recursive:true})
    if(action==='clone'){
      check(typeof data.url==='string' && data.url.trim() && !/[\r\n\0]/.test(data.url),'请指定远程地址')
      git(root,'clone','--branch','master','--',data.url,'.')
    }else{
      git(root,'init','--initial-branch=master')
      writeText(join(root,'.gitignore'),'.local/\n',{flag:'wx'})
      git(root,'add','--','.gitignore')
      git(root,...identity(user),'commit','-m','初始化 SpecFlow','--only','--','.gitignore')
      if(data.url) git(root,'remote','add','--','origin',data.url)
    }
  }
  resetCaches()
  repo(root)
  if(action==='open'){
    clean(root)
    switchBranch(root,data.branch||'master')
  }
  cfg.root=root
  cfg.users[root]=user
  mkdirSync(dirname(config),{recursive:true})
  writeText(safe(config,true),JSON.stringify(cfg),{mode:0o600})
}
export function gitAction(action,data={}){
  if(['init','open','clone'].includes(action)) select(action,data)
  else {
    const {root,users}=settings()
    const user=users[root]||''
    repo(root)
    const st=porcelain(root)
    const branch=st.branch
    check(!st.dirty,'工作区不干净或 Git 操作未完成')
    if(data.head!==undefined) check(data.head===st.head,'HEAD 已变化，请刷新')
    if(action==='switch'||action==='create'){
      switchBranch(root,data.branch,action==='create',user)
    }else{
      check(own(branch,user),'只能操作本人分支')
      if(action==='push') git(root,'-c','push.followTags=false','push','-u','origin',`refs/heads/${branch}:refs/heads/${branch}`)
      else if(action==='sync'){
        const targets=['refs/heads/master']
        if(lines(git(root,'remote')).includes('origin')){
          git(root,'fetch','--no-tags','origin','+refs/heads/*:refs/remotes/origin/*')
          const refs=lines(git(root,'for-each-ref','--format=%(refname)','refs/remotes/origin/'))
          const personal=`refs/remotes/origin/${branch}`
          if(refs.includes(personal)) targets.unshift(personal)
          targets[targets.length-1]='refs/remotes/origin/master'
        }
        for(const target of targets) git(root,...identity(user),'merge','--no-edit',target)
      }else throw Error('未知 Git 操作')
    }
  }
  return gitState('fresh')
}

const textExt=/\.(?:json|md|txt|csv|sql|xml|svg)$/i
function inAssets(path){
  return /^projects\/[^/]+\/spec\/assets\/./.test(path) || /^requirements\/[^/]+\/[^/]+\/[^/]+\/assets\/./.test(path) || /^issues\/[^/]+\/assets\/./.test(path)
}
export function isTextAsset(path){return textExt.test(path)}
function managed(path){
  if(!managedRoots.includes(path.split('/')[0])) return false
  if(inAssets(path)) return true
  return /\/.+\.(?:json|md|txt)$/i.test(path)
}
function target(root,path){
  for(const part of path.split('/')){
    check(part && part!=='.' && part!=='..' && !/[\\:*?"<>|\x00-\x1f~]|[. ]$/.test(part) &&
      !/^(?:\.git|\.local|\.gitmodules|\.gitattributes|\.gitignore)$/i.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part),'文件路径无效')
  }
  return safe(join(root,path),true)
}
function attachment(path){return /^requirements\/(?:[^/]+\/){3}cases\/attachments\/[^/]+\/[0-9a-f-]{36}\.b64$/.test(path)}
export function readAttachment(path,size){
  const {root}=settings()
  repo(root)
  check(attachment(path) && tracked(root).set.has(path),'非受管附件')
  const file=target(root,path)
  check(stat(file)?.size===4*Math.ceil(size/3),'附件不存在或长度不符')
  return readBuffer(file).toString('latin1')
}
export function readFiles(){
  const {root}=settings()
  const files={}
  if(!hasRepo(root)) return files
  repo(root)
  const map=new Map()
  for(const path of under(root,managedRoots)){
    if(!managed(path)) continue
    if(inAssets(path) && !isTextAsset(path)) continue
    const file=target(root,path)
    if(stat(file)) map.set(file,path)
  }
  for(const [file,text] of readMany([...map.keys()])) files[map.get(file)]=text
  return files
}
const stamp=()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`}
let commits=0
// 提交后精准更新缓存：log/ahead 增量、脏标记置净，diff 统计后台预热。
function committed(root,prev,branch,info){
  const refs=refsOf(root)
  dirtyMem={fp:fingerprint(root,refs),at:Date.now(),dirty:false}
  if(heavy.root===root){
    const {log,ahead,diff}=heavy
    if(log?.key===prev) heavy.log={key:refs.head,val:[`${info.hash} ${info.date} ${info.subject}`,...log.val].slice(0,20)}
    if(ahead?.key===aheadKey({...refs,head:prev},branch) && ahead.val.unpushed!==null){
      const {unpushed,unpushedAll,ahead:list}=ahead.val
      heavy.ahead={key:aheadKey(refs,branch),val:{unpushed:unpushed+1,unpushedAll,ahead:[`${info.hash} ${info.subject}`,...list].slice(0,10)}}
    }
    if(diff) refresh(root,'diff',diffKey(root,refs,false),diffArgs(refs),x=>x)
  }
  if(++commits%50===0) gitAsync(root,['maintenance','run','--auto'],()=>{})
  return refs
}
export function saveFiles(files,head,message){
  const {root,users}=settings()
  const user=users[root]||''
  repo(root)
  const st=porcelain(root)
  const branch=st.branch
  check(own(branch,user),'只能写入本人分支')
  check(head && head===st.head,'HEAD 已变化，请刷新')
  check(!st.dirty,'工作区不干净或 Git 操作未完成')
  check(files && typeof files==='object' && !Array.isArray(files),'文件参数无效')
  const paths=Object.keys(files)
  check(paths.length && new Set(paths.map(p=>p.toLowerCase())).size===paths.length,'文件列表为空或路径重复')
  let prompt=false
  const writes=[],deletes=[]
  for(const path of paths){
    if(path.startsWith(`users/${user}/`) && /^users\/[^/]+\/[^/]+\.md$/.test(path)) prompt=true
    else check(managed(path)||attachment(path),'不允许写入此路径')
    const file=target(root,path)
    if(files[path]===null) deletes.push(path)
    else {
      let content=files[path]
      if(content && typeof content==='object'){
        check(inAssets(path) && typeof content.base64==='string' && Object.keys(content).every(k=>k==='base64'),'二进制内容无效')
        content=Buffer.from(content.base64,'base64')
      }else check(typeof content==='string','文件内容必须为文本')
      writes.push([file,content,attachment(path)?'wx':'w'])
    }
  }
  const known=tracked(root).set
  if(deletes.length) check(deletes.every(path=>known.has(path)),'无法删除未跟踪文件')
  check(prompt || (typeof message==='string' && message.trim() && !message.includes('\0')),'提交信息不能为空')
  for(const [file,text,flag] of writes){
    mkdirSync(dirname(file),{recursive:true})
    if(typeof text==='string') writeText(safe(file,true),text,{flag})
    else writeBuffer(safe(file,true),text,{flag})
  }
  const now=refsOf(root)
  check(now.branch===branch && now.head===head,'分支或 HEAD 已变化，请检查工作区')
  const text=prompt?'保存个人提示词':message
  const quiet=['-c','gc.auto=0','-c','maintenance.auto=false']
  let out
  const edits=!deletes.length && paths.every(path=>known.has(path))
  // 全是已跟踪文件的修改：一次 commit --only 即可；新增/删除或无变化时走 add/rm 的完整路径，仅纯修改需校验是否有差异。
  if(edits) try { out=git(root,...quiet,...identity(user),'commit','--only','-m',text,'--',...paths) } catch { out=undefined }
  if(out===undefined){
    if(deletes.length) git(root,'rm','--',...deletes)
    if(writes.length) git(root,'add','--',...paths.filter(path=>files[path]!==null))
    if(edits && !git(root,'diff','--cached','--name-only','--',...paths)) return {head}
    out=git(root,...quiet,...identity(user),'commit','--only','-m',text,'--',...paths)
  }
  const refs=refsOf(root)
  const info={hash:/^\[[^\]]*?([0-9a-f]{7,64})\]/m.exec(out)?.[1] ?? refs.head.slice(0,7),date:stamp(),subject:text.split(/\r?\n/)[0]}
  committed(root,head,branch,info)
  const result={head:refs.head,prevHead:head,commit:{...info,line:`${info.hash} ${info.date} ${info.subject}`},unpushed:null,unpushedAll:false,ahead:[]}
  if(remoteOf(root,'cached')){
    const r=aheadOf(root,refs,branch,'cached')
    Object.assign(result,{unpushed:r.unpushed,unpushedAll:r.unpushedAll,ahead:r.ahead.slice()})
  }
  return result
}

export function gitList(prefix){
  const {root}=settings()
  if(!hasRepo(root)) return []
  repo(root)
  return under(root,[prefix])
}
const assetLimit=8*1024*1024
export function readAsset(path){
  const {root}=settings()
  repo(root)
  check(typeof path==='string' && inAssets(path),'非资产路径')
  const file=target(root,path)
  const s=stat(file)
  check(s?.isFile() && s.size<=assetLimit,'资产不存在或超过 8 MiB')
  const binary=!isTextAsset(path)
  const data=readBuffer(file)
  return binary
    ? {path,base64:data.toString('base64'),size:s.size,binary:true}
    : {path,text:data.toString('utf8'),size:s.size,binary:false}
}
export function inAssetsPath(path){return inAssets(path)}
