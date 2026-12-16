import {lstatSync, mkdirSync, readdirSync, realpathSync} from 'node:fs'
import {basename, isAbsolute, join, parse, relative, sep} from 'node:path'
import {execFileSync} from 'node:child_process'
import {readText,writeText} from './fsio.mjs'
import {config as appConfig,dataDir} from './config.mjs'

const local=dataDir()
const settings=join(local,'roots.json')
const stat=p=>lstatSync(p,{throwIfNoEntry:false})
const forbidden=p=>/(^|[\\/])(users|\.\.?)([\\/]|$)/i.test(p)
const inside=(dir,p)=>{
  const rel=relative(dir,p)
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
}

function directory(p){
  if(typeof p!=='string'||!isAbsolute(p)||/^[\\/]{2}|[\0\r\n]/.test(p)) throw Error('需要本地绝对目录')
  const dir=realpathSync.native(p)
  if(!stat(dir).isDirectory()||dir===parse(dir).root||/^[\\/]{2}/.test(dir)) throw Error('无效搜索目录')
  return dir
}

function checkSettings(){
  const d=stat(local)
  if(d && (!d.isDirectory()||d.isSymbolicLink())) throw Error('无效 .local 目录')
  const f=stat(settings)
  if(f && (!f.isFile()||f.nlink!==1)) throw Error('无效 roots.json')
  return !!f
}

export function roots(){
  if(!checkSettings()) return []
  const list=JSON.parse(readText(settings))
  if(!Array.isArray(list)||list.some(p=>typeof p!=='string'||!isAbsolute(p))) throw Error('无效搜索目录配置')
  return list
}

export function configure(data){
  const list=Array.isArray(data)?data:data?.roots
  if(!Array.isArray(list)) throw Error('roots 必须是目录数组')
  const dirs=[...new Set(list.map(directory))]
  checkSettings()
  mkdirSync(local,{recursive:true})
  writeText(settings,JSON.stringify(dirs,null,2)+'\n',{mode:0o600})
  return dirs
}

// Match repository identities without returning remote URLs or user information.
function identity(url=''){
  return String(url).trim().replace(/^[\w+.-]+:\/\//,'').replace(/^[^/]*@/,'')
    .replace(/[?#].*$/,'').replace(/\\/g,'/').replace(/:([^/])/,'/$1').replace(/\/+$/,'').replace(/\.git$/i,'').toLowerCase()
}

function repositories(){
  const found=new Map()
  let remaining=10000
  const queue=[]
  for(const root of roots()){
    try { if(directory(root)===root) queue.push([root,root]) } catch { /* disconnected drive */ }
  }
  for(const [root,dir] of queue){
    if(--remaining<0) throw Error('请缩小仓库搜索范围')
    try {
      if(!inside(root,realpathSync.native(dir))) continue
      const git=join(dir,'.git'), meta=stat(git)
      if(meta){
        if(!meta.isDirectory()||meta.isSymbolicLink()) continue
        const config=join(git,'config'), f=stat(config)
        if(!f?.isFile()||f.nlink!==1||f.size>1048576) continue
        const text=readText(config)
        const urls=[]
        let remote=false
        for(const line of text.split(/\r?\n/)){
          if(/^\s*\[/.test(line)) remote=/^\s*\[remote\s+"/i.test(line)
          const m=remote && line.match(/^\s*url\s*=\s*"?([^"\s]+)/i)
          if(m) urls.push(identity(m[1]))
        }
        found.set(dir,{dir,urls})
        continue
      }
      for(const entry of readdirSync(dir,{withFileTypes:true})){
        if(!entry.isDirectory()||entry.isSymbolicLink()||/^(users|node_modules|\.local|\.git)$/i.test(entry.name)) continue
        if(queue.length>=10000) throw Error('请缩小仓库搜索范围')
        queue.push([root,join(dir,entry.name)])
      }
    } catch(e){ if(!e.code) throw e }
  }
  return [...found.values()]
}

function resolveRepo(list,r){
  const key=identity(r.url), name=basename(key||String(r.id).toLowerCase())
  let matches=key?list.filter(x=>x.urls.includes(key)):[]
  if(!matches.length) matches=list.filter(x=>(!key||!x.urls.length||key===name)&&basename(x.dir).toLowerCase()===name)
  return matches.length===1?{root:matches[0].dir,state:'matched'}:{root:'',state:matches.length?'ambiguous':'missing'}
}

const brief=({code,type,title,status})=>({code,type,title,status})
function ancestors(items,item){
  const chain=[]
  while(item&&!chain.includes(item)){
    chain.unshift(item)
    item=item.parent && items.get(item.parent)
  }
  return chain
}

export function context(s,code){
  const visible=s.items.filter(i=>!forbidden(i.path||'')&&!i.path?.startsWith('.specflow/'))
  const items=new Map(visible.map(i=>[i.code,i])), selected=items.get(code)
  if(!['ar','project','issue'].includes(selected?.type)) throw Error('请选择 AR、项目或问题单编号')
  const chain=i=>ancestors(items,i)
  // 问题单：reqIds 中的 AR，以及 IR/SR 下的全部 AR，按 AR 的方式纳入 requirements 与 documents；
  // 项目取问题单 projectIds ∪ 这些 AR 的 projectIds。
  const reqs=selected.type==='issue'?(selected.reqIds||[]).map(c=>items.get(c)).filter(r=>['ir','sr','ar'].includes(r?.type)):[]
  const reqCodes=new Set(reqs.map(r=>r.code))
  const ars=selected.type==='ar'?[selected]
    :selected.type==='issue'?visible.filter(i=>i.type==='ar'&&chain(i).some(x=>reqCodes.has(x.code)))
    :visible.filter(i=>i.type==='ar'&&i.projectIds?.includes(code))
  const projectCodes=new Set([...(selected.projectIds||[]),...(selected.type==='issue'?ars.flatMap(a=>a.projectIds||[]):[])])
  const projects=selected.type==='project'?[selected]:visible.filter(i=>i.type==='project'&&projectCodes.has(i.code))
  const files=s.files||{}, indexes=[], templates=[], rules=[], specs=[], documents=[]
  const arDirs=new Map(), modules=new Map(projects.map(p=>[p.code,new Set()]))
  const arByCode=new Map(ars.map(a=>[a.code,a]))
  const relatedCases=visible.filter(i=>i.type==='case'&&arByCode.has(i.parent))
  const caseCodes=new Set(relatedCases.map(c=>c.code))
  const runs=visible.filter(i=>i.type==='run'&&caseCodes.has(i.parent))
  for(const a of ars){
    const match=a.path?.match(/^requirements\/([^/]+)\/([^/]+)\/([^/]+)\/ar\.json$/)
    if(match&&match[3]===a.code){
      const [,ir,sr]=match
      arDirs.set(`requirements/${ir}/`,{code:ir,type:'ir'})
      arDirs.set(`requirements/${ir}/${sr}/`,{code:sr,type:'sr'})
      arDirs.set(`requirements/${ir}/${sr}/${a.code}/`,a)
    }
    for(const id of a.projectIds||[]){
      const names=modules.get(id)
      if(!names) continue
      if(a.module) names.add(a.module)
      for(const c of relatedCases) if(c.parent===a.code&&c.module) names.add(c.module)
    }
  }
  // 问题单：issues/<code>/*.md（现象、原因、方案、测试步骤、交付实施报告、更新报告及历史文档）整体作为 documents。
  const issueDir=selected.type==='issue'?`${selected.path.slice(0,selected.path.lastIndexOf('/'))}/`:''
  for(const path of Object.keys(files).sort()){
    if(forbidden(path)||path.includes('\\')||!path.endsWith('.md')) continue
    const dir=path.slice(0,path.lastIndexOf('/')+1), name=path.slice(dir.length)
    const requirement=arDirs.get(dir)
    let owner, target
    if(issueDir&&dir===issueDir){
      owner=selected.code
      target=documents
    } else if(path.startsWith('.specflow/templates/')){
      owner='global'
      target=templates
    } else if(requirement){
      owner=requirement.code
      if(requirement.type==='ar') target=documents
    } else {
      const [,project,sub]=path.match(/^projects\/([^/]+)\/(.+)$/)||[]
      const names=modules.get(project)
      if(!names) continue
      owner=project
      if(sub.startsWith('templates/')) target=templates
      else if(!/^(spec\/)?[^/]+$/.test(sub)){
        const match=sub.match(/^(?:spec\/)?modules\/([^/]+)\/[^/]+$/)
        if(!match||!names.has(match[1])) continue
      }
    }
    if(target!==templates&&target!==documents){
      if(name==='index.md') target=indexes
      else if(/^(business[-_ ]?)?rules?([._-]|$)|业务规则|^features\.md$/i.test(name)) target=rules
      else if(!target&&/^(?:spec\/)?[^/]+$/.test(path.replace(/^projects\/[^/]+\//,''))&&path.startsWith('projects/')) target=specs
    }
    if(target){
      const text=String(files[path]).trim()
      target.push({owner,path,text:text.slice(0,4000),truncated:text.length>4000})
    }
  }
  const requirements=ars.map(a=>{
    const related=relatedCases.filter(c=>c.parent===a.code)
    const coverage=(a.ac||[]).map(ac=>{
      const tests=related.filter(c=>c.acIds?.includes(ac.code)).map(c=>({
        ...brief(c),runs:runs.filter(r=>r.parent===c.code).map(r=>({code:r.code,result:r.result}))
      }))
      return {code:ac.code,title:ac.title,covered:tests.length>0,cases:tests}
    })
    return {...brief(a),mode:a.mode,parents:chain(a).slice(0,-1).map(brief),coverage,
      uncovered:coverage.filter(x=>!x.covered).map(x=>x.code)}
  })
  const localRepos=projects.some(p=>p.repositories?.length)?repositories():[]
  // 问题单直接关联的项目与需求（含无 AR 的 IR/SR），便于核对关联范围
  const links=selected.type==='issue'?{links:{
    projects:(selected.projectIds||[]).map(c=>items.get(c)).filter(p=>p?.type==='project').map(brief),
    requirements:reqs.map(brief)
  }}:{}
  return {selected:brief(selected),...links,indexes,templates,rules,specs,documents,requirements,
    projects:projects.map(p=>({...brief(p),mode:p.mode,repositories:(p.repositories||[]).map(r=>({
      id:r.id,kind:r.kind,base:r.defaultBranch||'main',branch:`feature/${String(code).replace(/[^\w-]+/g,'-')}`,
      ...resolveRepo(localRepos,r)
    }))}))}
}

// Only standalone repositories: never follow gitdir files, shared object stores or linked refs.
function guardGit(dir){
  const git=join(dir,'.git')
  if(!stat(git)?.isDirectory()||realpathSync.native(git)!==git) throw Error('无效 Git 目录')
  const config=readText(join(git,'config'))
  if(/\[\s*(include|extensions)|promisor|\\\r?\n/i.test(config)) throw Error('不支持外部配置或部分克隆')
  for(const name of ['commondir','objects/info/alternates','objects/info/http-alternates']){
    const parts=name.split('/')
    let p=git
    for(const part of parts){
      p=join(p,part)
      if(stat(p)?.isSymbolicLink()) throw Error('不允许 Git 链接')
    }
    if(stat(p)) throw Error('不支持共享 Git 目录')
  }
  const pending=['HEAD','config','packed-refs','refs','objects','shallow','info']
  for(const name of pending){
    const p=join(git,name), f=stat(p)
    if(!f) continue
    if(f.isSymbolicLink()||(!f.isDirectory()&&!f.isFile())) throw Error('不允许特殊 Git 文件')
    if(f.isDirectory()) for(const child of readdirSync(p)) pending.push(join(name,child))
  }
}

export function compare(s,{project,repo,base,branch}){
  const p=s.items.find(i=>i.type==='project'&&i.code===project)
  const r=p?.repositories?.find(i=>i.id===repo)
  if(!p||!r||!project||!repo) throw Error('项目编号或仓库 id 不匹配')
  const {root}=resolveRepo(repositories(),r)
  if(!root) throw Error('配置目录内未唯一匹配仓库')
  guardGit(root)
  const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',
    GIT_ALLOW_PROTOCOL:'',GIT_NO_REPLACE_OBJECTS:'1',GIT_ATTR_NOSYSTEM:'1'}
  if(process.platform!=='win32') env.GIT_CONFIG_GLOBAL='/dev/null'
  function git(...args){
    try {
      return execFileSync(appConfig().gitPath||'git',['--no-pager',`--git-dir=${join(root,'.git')}`,'-c','credential.helper=',
        '-c','core.hooksPath='+env.GIT_CONFIG_GLOBAL,'-c','core.attributesFile='+env.GIT_CONFIG_GLOBAL,
        '-c','core.fsmonitor=false','-c','log.showSignature=false','-c','log.showStat=false',...args],
        {cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:15000,maxBuffer:8388608}).trimEnd()
    } catch { throw Error('本地 Git 比较失败，请检查分支、共同祖先和仓库配置') }
  }
  function candidates(name){
    if(typeof name!=='string'||!name||name.startsWith('-')||forbidden(name)||/[\s\\~^:?*\[\x00-\x1f]|@\{|\.\./.test(name)) throw Error('无效分支名')
    const refs=name.startsWith('refs/')?[name]:[`refs/heads/${name}`,`refs/remotes/${name}`,`refs/remotes/origin/${name}`]
    return refs.filter(ref=>/^refs\/(heads|remotes)\//.test(ref))
  }
  base=base||r.defaultBranch||'main'
  // 一次 for-each-ref 解析全部候选 ref，再按原优先级取第一个提交。
  const wanted=candidates(base)
  let bad
  try { wanted.push(...candidates(branch)) } catch(e) { bad=e }
  const found=new Map()
  for(const line of git('for-each-ref','--format=%(refname) %(objecttype) %(objectname)',...wanted).split('\n')){
    const [ref,type,oid]=line.split(' ')
    if(ref) found.set(ref,[type,oid])
  }
  function commit(name){
    for(const ref of candidates(name)) if(found.get(ref)?.[0]==='commit') return found.get(ref)[1]
    throw Error('找不到本地分支或已缓存的远端分支')
  }
  const from=commit(base)
  if(bad) throw bad
  const head=commit(branch), mergeBase=git('merge-base',from,head)
  const range=`${mergeBase}..${head}`
  const log=git('log','--no-notes','--format=%h %s','-100',range,'--')
  const logs=log?log.split('\n'):[]
  const out=git('diff','--no-ext-diff','--no-textconv','--no-color','--ignore-submodules=all','--numstat','--stat',
    mergeBase,head,'--',':(exclude,icase,glob)**/users/**')
  const stats={commits:logs.length<100?logs.length:Number(git('rev-list','--count',range,'--')),files:0,additions:0,deletions:0}
  const summary=[]
  for(const line of out.split('\n')){
    if(!/^(?:\d+|-)\t(?:\d+|-)\t/.test(line)){summary.push(line);continue}
    const [add,del]=line.split('\t')
    stats.files++
    stats.additions+=Number(add)||0
    stats.deletions+=Number(del)||0
  }
  return {project,repo,base,branch,mergeBase,head,stats,log:logs,diff:summary.join('\n').trimEnd()}
}
