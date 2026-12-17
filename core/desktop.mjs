// sf-desktop 的任务、需求和小应用命令（经 dispatch 复用桌面端的规则）。
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {dispatch} from './dispatch.mjs'
import {config,dataDir} from './config.mjs'

// 与 web/entities.mjs 的需求状态枚举一致
export const STATES=[['draft','草稿'],['analyzing','分析中'],['developing','开发中'],['paused','挂起'],['done','已完成'],['archived','已归档']]
const TYPES=['project','ir','sr','ar','case']
const front=/^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
const name=s=>STATES.find(([id])=>id===s)?.[1]

function find(items,code){
  if(!code) throw Error('缺少编号')
  const hit=items.find(x=>x.code.toUpperCase()===String(code).toUpperCase())
  if(!hit) throw Error(`找不到编号：${code}`)
  return hit
}
function writable(state){
  if(!state.root) throw Error('未打开数据仓')
  if(!state.writable) throw Error(`当前分支 ${state.branch||'(无)'} 只读或不是本人分支，先切换到 users/<user>/<topic> 再写入`)
}

// 经本机 SpecFlow 服务的 /bridge/* 接口收发任务（令牌取自 bridge.json，端口取自 SPECFLOW_PORT 或 config.json）
async function bridgeCall(path,params={}){
  let token
  try { token=JSON.parse(readFileSync(join(dataDir(),'bridge.json'),'utf8').replace(/^\uFEFF/,'')).token } catch { /* 下面统一报错 */ }
  const port=Number(process.env.SPECFLOW_PORT??config().port)||42731
  if(!token) throw Error('找不到桥接令牌：SpecFlow 服务似乎从未启动，请先启动 SpecFlow 桌面端或 start.cmd')
  const q=new URLSearchParams(Object.entries(params).filter(([,v])=>v!==undefined&&v!=='')).toString()
  let res
  try { res=await fetch(`http://127.0.0.1:${port}${path}${q?'?'+q:''}`,{headers:{'X-SpecFlow-Token':token},signal:AbortSignal.timeout(15000)}) }
  catch { throw Error(`无法连接 SpecFlow 服务（127.0.0.1:${port}）：请先启动 SpecFlow 桌面端；若使用了其他端口，请设置环境变量 SPECFLOW_PORT`) }
  const body=await res.json().catch(()=>({}))
  if(res.status===401) throw Error('桥接令牌无效：SpecFlow 服务可能使用了其他数据目录（SPECFLOW_HOME）')
  if(!res.ok) throw Error(body.error||`请求失败 ${res.status}`)
  return body
}
function flags(args){
  const pos=[],opt={}
  for(let i=0;i<args.length;i++){
    if(args[i].startsWith('--')) opt[args[i].slice(2)]=args[++i]??''
    else pos.push(args[i])
  }
  return {pos,opt}
}
const taskState={pending:'待领取',claimed:'已领取',running:'进行中',done:'已完成',failed:'失败'}
const when=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'-'
async function tasksCommand(args){
  const [sub,...rest]=args
  const usage='用法: node cli.mjs tasks list | tasks claim [任务ID] [--by 名称] | tasks report <任务ID> --state running|done|failed --message "说明"'
  if(sub==='list'){
    const {tasks}=await bridgeCall('/bridge/list')
    if(!tasks.length) return '暂无待领取或进行中的任务'
    return [`# ${tasks.length} 个任务（待领取 ${tasks.filter(t=>t.state==='pending').length}）`,...tasks.map(t=>[t.id,taskState[t.state]||t.state,t.code||'-',t.workflow||'-',t.title,when(t.createdAt)].join('\t'))].join('\n')
  }
  if(sub==='claim'){
    const {pos,opt}=flags(rest)
    const {task}=await bridgeCall('/bridge/claim',{id:pos[0],by:opt.by})
    if(!task) return '没有待领取的 SpecFlow 任务'
    return [`【SpecFlow 任务】${task.title}`,
      `编号：${task.code||'-'}${task.project?`（项目 ${task.project}）`:''}`,
      `工作流：${task.workflow||'-'}`,
      `项目目录：${task.cwd||'（未指定，使用当前会话工作区；访问其他目录请用绝对路径）'}`,
      `任务ID：${task.id}`,
      '','----- 任务提示词开始 -----',task.prompt,'----- 任务提示词结束 -----','',
      '请在当前会话中按上述提示词执行；若本会话工作区不是项目目录，读写项目文件请使用绝对路径。',
      `阶段性进展：node cli.mjs tasks report ${task.id} --state running --message "..."`,
      `完成后请运行 node cli.mjs tasks report ${task.id} --state done|failed --message "一句话结果"`].join('\n')
  }
  if(sub==='report'){
    const {pos,opt}=flags(rest)
    const id=pos[0],st=opt.state??pos[1],msg=opt.message??pos.slice(opt.state===undefined?2:1).join(' ')
    if(!id||!['running','done','failed'].includes(st)) throw Error(usage)
    await bridgeCall('/bridge/report',{id,state:st,message:String(msg||'').slice(0,1000)})
    return `已回报 ${id} -> ${st}`
  }
  throw Error(usage)
}

export async function desktopCommand(cmd,args){
  if(cmd==='tasks') return tasksCommand(args)
  if(cmd==='miniapp'){
    if(args.length!==1||args[0]!=='install') throw Error('用法: node cli.mjs miniapp install')
    const ping=await bridgeCall('/bridge/ping')
    if(ping.service!=='specflow-bridge'||ping.auth!==true) throw Error('端口上的服务与当前 SpecFlow 数据目录不匹配；未改动宿主小应用。')
    const ob=config().openbitfun
    if(ob.enabled===false) throw Error('配置已关闭 OpenBitFun 联动；未改动宿主小应用。')
    const result=dispatch('installMiniappHost')
    if(result.status==='skipped') throw Error(`${result.reason}：${result.path}`)
    return `SpecFlow 桥：${result.status}\n${result.path}`
  }
  if(cmd==='items'){
    const i=args.indexOf('--type'),type=i>=0?String(args[i+1]||'').toLowerCase():''
    if(i>=0&&!TYPES.includes(type)) throw Error(`--type 须为 ${TYPES.join('|')}`)
    const {items,branch,writable:w}=dispatch('list')
    const rows=items.filter(x=>type?x.type===type:TYPES.includes(x.type)).sort((a,b)=>TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.code.localeCompare(b.code))
    return [`# 分支 ${branch||'-'} writable=${w}`,...rows.map(x=>[x.type,x.code,x.status||'-',x.title,x.parent?`<-${x.parent}`:''].join('\t'))].join('\n')
  }
  const [code,...rest]=args
  if(cmd==='status'){
    const state=dispatch('list'),item=find(state.items,code)
    if(!['ir','sr','ar'].includes(item.type)) throw Error(`${item.code} 是 ${item.type}，status 仅支持 IR/SR/AR`)
    const want=rest[0]
    if(want===undefined) return `${item.code}\t${item.status||'-'}${name(item.status)?`（${name(item.status)}）`:''}\t${item.title}\n可用状态：${STATES.map(([id,t])=>`${id}(${t})`).join(' ')}`
    const next=STATES.find(([id,t])=>id===want||t===want)?.[0]
    if(!next) throw Error(`状态无效：${want}。可用：${STATES.map(([id])=>id).join(' ')}`)
    if(item.status===next) return `${item.code} 已是 ${next}，无需修改`
    writable(state)
    const r=dispatch('mutate',{head:state.head,op:'upsert',item:{...item,status:next}})
    return `${item.code}: ${item.status||'-'} -> ${next}\nhead: ${r?.head||''}`
  }
  if(cmd==='note'){
    const text=rest.join(' ').trim()
    if(!text) throw Error('用法: node cli.mjs note <AR编号> "进度文字"')
    const state=dispatch('state',{heavy:false}),item=find(state.items,code)
    if(item.type!=='ar') throw Error('note 仅支持 AR 编号')
    writable(state)
    const path=item.path.replace(/[^/]+$/,'progress.md')
    const old=state.files[path]?.replace(front,'').replace(/\s+$/,'')
    const d=new Date(),p=n=>String(n).padStart(2,'0'),stamp=`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    const body=`${old?old+'\n':`# ${item.code} 进度记录\n\n`}- ${stamp} ${text.replace(/\r?\n/g,' ')}\n`
    const r=dispatch('mutate',{head:state.head,op:'doc',path,text:body})
    return `已追加到 ${path}\nhead: ${r?.head||''}`
  }
  if(cmd==='report'){
    const state=rest[0]
    if(!code||!['running','done','failed'].includes(state)) throw Error('用法: node cli.mjs report <任务ID> <running|done|failed> [说明]')
    await bridgeCall('/bridge/report',{id:code,state,message:rest.slice(1).join(' ').slice(0,1000)})
    return `已回报 ${code} -> ${state}`
  }
  throw Error('未知命令')
}
