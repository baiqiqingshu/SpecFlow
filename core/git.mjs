import {execFileSync} from 'node:child_process'
import {lstatSync,mkdirSync,readdirSync} from 'node:fs'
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
function settings(){
  safe(config,true)
  return stat(config)?JSON.parse(readText(config)):{root:'',users:{}}
}
function git(root,...args){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0'}
  for(const key of Object.keys(env)) if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)$/i.test(key)) delete env[key]
  try {
    return execFileSync(appConfig().gitPath||'git',['--literal-pathspecs','-c','core.quotepath=false',...args],{
      cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,maxBuffer:32*1024*1024
    }).replace(/\r?\n$/,'')
  } catch(e){
    if(e.code==='ENOENT') throw Error('找不到 Git 或仓库目录')
    throw Error(`Git ${args[0]} 失败，请检查仓库、权限或合并冲突`)
  }
}
const managedRoots=['projects','requirements','issues','knowledge','.specflow']
function hasRepo(root){return !!root && !!stat(safe(join(root,'.git')))}
function repo(root){
  check(hasRepo(root),'请选择普通 Git 工作区根目录')
  check(relative(root,git(root,'rev-parse','--show-toplevel'))==='','仓库根目录不匹配')
}
function userName(user){
  check(typeof user==='string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(user) && !user.includes('..') && !user.endsWith('.'),'用户标识无效')
  return user
}
function own(branch,user){return !!user && branch.startsWith(`users/${user}/`) && branch.split('/')[2]!==''}
function current(root){return git(root,'branch','--show-current')}
function headOf(root){return git(root,'rev-parse','--verify','HEAD')}
function dirty(root){
  return !!git(root,'status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none') ||
    ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','sequencer','BISECT_START'].some(name=>stat(join(root,'.git',name)))
}
function clean(root){check(!dirty(root),'工作区不干净或 Git 操作未完成')}
function identity(user){
  userName(user)
  return ['-c',`user.name=${user}`,'-c',`user.email=${user}@specflow.invalid`]
}
function lines(text){return text?text.split(/\r?\n/):[]}
function active(){
  const {root,users}=settings()
  repo(root)
  return {root,user:users[root]||'',branch:current(root)}
}
export function gitState(){
  const {root,users}=settings()
  const user=users[root]||''
  const state={root,branch:'',branches:[],head:'',writable:false,user,dirty:false,remote:'',log:[],diff:'',unpushed:null,unpushedAll:false,ahead:[]}
  if(!hasRepo(root)) return {...state,root:''}
  repo(root)
  state.branch=current(root)
  state.branches=lines(git(root,'for-each-ref','--format=%(refname:short)','refs/heads/'))
  state.dirty=dirty(root)
  if(lines(git(root,'remote')).includes('origin')) state.remote=git(root,'remote','get-url','origin').replace(/(\w+:\/\/)[^/]*@/,'$1')
  if(!state.branches.length && state.branch) return state
  state.head=headOf(root)
  state.writable=own(state.branch,user) && !state.dirty
  state.log=lines(git(root,'log','-20','--format=%h %as %s'))
  if(state.remote && state.branch){
    const ref=`refs/remotes/origin/${state.branch}`
    try {
      state.unpushed=parseInt(git(root,'rev-list','--count',`${ref}..HEAD`),10)
      if(state.unpushed) state.ahead=lines(git(root,'log','-10','--format=%h %s',`${ref}..HEAD`))
    } catch {
      try {
        state.unpushed=parseInt(git(root,'rev-list','--count','HEAD'),10)
        state.unpushedAll=!!state.unpushed
        if(state.unpushed) state.ahead=lines(git(root,'log','-10','--format=%h %s','HEAD'))
      } catch {state.unpushed=null;state.unpushedAll=false;state.ahead=[]}
    }
  }
  const base=state.branches.includes('master')?'refs/heads/master':'HEAD'
  state.diff=git(root,'diff','--no-ext-diff','--no-textconv','--no-renames','--stat',base,'--',...managedRoots)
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
    const {root,user,branch}=active()
    clean(root)
    if(data.head!==undefined) check(data.head===headOf(root),'HEAD 已变化，请刷新')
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
  return gitState()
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
  check(attachment(path) && git(root,'ls-files','-z','--',path)===path+'\0','非受管附件')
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
  for(const path of git(root,'ls-files','-z','--',...managedRoots).split('\0')){
    if(!managed(path)) continue
    if(inAssets(path) && !isTextAsset(path)) continue
    const file=target(root,path)
    if(stat(file)) map.set(file,path)
  }
  for(const [file,text] of readMany([...map.keys()])) files[map.get(file)]=text
  return files
}
export function saveFiles(files,head,message){
  const {root,user,branch}=active()
  check(own(branch,user),'只能写入本人分支')
  check(head && head===headOf(root),'HEAD 已变化，请刷新')
  clean(root)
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
  if(deletes.length){
    const tracked=new Set(git(root,'ls-files','-z','--',...deletes).split('\0'))
    check(deletes.every(path=>tracked.has(path)),'无法删除未跟踪文件')
  }
  check(prompt || (typeof message==='string' && message.trim() && !message.includes('\0')),'提交信息不能为空')
  for(const [file,text,flag] of writes){
    mkdirSync(dirname(file),{recursive:true})
    if(typeof text==='string') writeText(safe(file,true),text,{flag})
    else writeBuffer(safe(file,true),text,{flag})
  }
  check(current(root)===branch && headOf(root)===head,'分支或 HEAD 已变化，请检查工作区')
  if(deletes.length) git(root,'rm','--',...deletes)
  if(writes.length) git(root,'add','--',...paths.filter(path=>files[path]!==null))
  if(!git(root,'diff','--cached','--name-only','--',...paths)) return {head}
  git(root,...identity(user),'commit','--only','-m',prompt?'保存个人提示词':message,'--',...paths)
  return {head:headOf(root)}
}

export function gitList(prefix){
  const {root}=settings()
  if(!hasRepo(root)) return []
  repo(root)
  return git(root,'ls-files','-z','--',prefix).split('\0').filter(Boolean)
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
