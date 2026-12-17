// OpenBitFun 桥接：SpecFlow 桌面端 → OpenBitFun 小应用的任务通道。
// session 由 CLI 领取，miniapp 由小应用轮询，native 由 OpenBitFun 外部控制直接执行。
// dispatch 动作：bridgeEnqueue / bridgeStatus / bridgeInfo / bridgeClear；HTTP：server.mjs 将 /bridge/* 转交 handleBridge
// （ping / poll[仅 miniapp] / claim[session] / list[session] / report）。
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {config,dataDir} from './config.mjs'

const MAX_PENDING=50,MAX_KEEP=200,MAX_PROMPT=256*1024,LEASE_MS=90*1000,ONLINE_MS=15*1000,MAX_WAIT=20,SESSION_TTL=24*3600*1000
const STATES=['pending','claimed','running','done','failed']
const TARGETS=['session','miniapp']
const file=()=>join(dataDir(),'bridge.json')
let state
const waiters=new Set()
let lastPollAt=0

function load(){
  if(state) return state
  let saved={}
  try { saved=JSON.parse(readFileSync(file(),'utf8').replace(/^\uFEFF/,'')) } catch { /* 首次启动 */ }
  const fresh=!/^[\w-]{24,}$/.test(saved.token||'')
  state={token:fresh?randomBytes(24).toString('base64url'):saved.token,tasks:Array.isArray(saved.tasks)?saved.tasks:[]}
  let changed=fresh
  for(const t of state.tasks) {
    if(t.target!=='native'&&!TARGETS.includes(t.target)) {t.target='miniapp';changed=true} // 升级前的任务都是小应用任务
    if(t.target==='miniapp'&&t.state==='running'&&!t.sessionId) {t.state='pending';t.startedAt=0;changed=true}
  }
  if(changed) save()
  return state
}
function save(required=false){
  try {
    mkdirSync(dataDir(),{recursive:true})
    const tmp=file()+'.tmp'
    writeFileSync(tmp,JSON.stringify(state,null,2)+'\n',{mode:0o600})
    renameSync(tmp,file())
  } catch(e) {
    if(required) throw Error('无法保存原生任务，未继续提交。',{cause:e})
  }
}
function prune(){
  const {tasks}=state
  while(tasks.length>MAX_KEEP){
    const i=tasks.findIndex(t=>t.state==='done'||t.state==='failed')
    if(i<0) break
    tasks.splice(i,1)
  }
}
function lease(){
  const now=Date.now()
  for(const t of state.tasks){
    if(t.target==='miniapp'&&t.state==='running'&&!t.sessionId&&now-t.startedAt>LEASE_MS) {t.state='pending';t.startedAt=0}
    else if(t.target==='session'&&t.state==='pending'&&now-t.createdAt>SESSION_TTL) {t.state='failed';t.message='超过 24 小时未领取，已过期';t.updatedAt=t.finishedAt=now}
  }
}
const clip=(v,n)=>typeof v==='string'&&v?v.slice(0,n):undefined
const pendingOf=target=>state.tasks.filter(t=>t.state==='pending'&&(!target||t.target===target))
const OPEN=['pending','claimed','running']
const brief=({prompt,nativeBinding,...t})=>({...t,promptChars:prompt.length})
// 按完整 id 或唯一前缀（≥6 位）查找
function find(id){
  id=String(id||'')
  if(!id) return
  const hit=state.tasks.find(t=>t.id===id)
  if(hit||id.length<6) return hit
  const list=state.tasks.filter(t=>t.id.startsWith(id))
  return list.length===1?list[0]:undefined
}
const wake=()=>{for(const w of [...waiters]) w()}
const sameTask=(t,{prompt,code,workflow,cwd})=>t.prompt===prompt&&t.code===clip(code,60)&&t.workflow===clip(workflow,60)&&t.cwd===clip(cwd,500)

function enqueueTask({title,prompt,workflow,code,project,cwd,mode,target}={},nativeBinding){
  load()
  if(typeof prompt!=='string'||!prompt.trim()) throw Error('提示词不能为空')
  if(prompt.length>MAX_PROMPT) throw Error('提示词过长')
  if(!nativeBinding&&target!==undefined&&!TARGETS.includes(target)) throw Error('target 须为 session 或 miniapp')
  target=target||'session'
  const same=state.tasks.find(t=>OPEN.includes(t.state)&&t.target===target&&sameTask(t,{prompt,code,workflow,cwd}))
  if(same) return {id:same.id,duplicate:true,target,...counts()}
  lease()
  if(pendingOf().length>=MAX_PENDING) throw Error('待处理任务过多（上限 '+MAX_PENDING+'），请先领取处理或清理队列')
  const task={id:randomUUID(),title:clip(title,120)||clip(workflow,60)||'SpecFlow 任务',prompt,workflow:clip(workflow,60),code:clip(code,60),project:clip(project,60),cwd:clip(cwd,500),mode:mode==='project'||mode==='assistant'?mode:undefined,target,state:'pending',createdAt:Date.now(),updatedAt:Date.now()}
  if(nativeBinding) task.nativeBinding=nativeBinding
  const prev=nativeBinding?state.tasks.slice():null
  state.tasks.push(task)
  prune()
  try { save(Boolean(nativeBinding)) } catch(e) { state.tasks=prev;throw e }
  if(target==='miniapp') wake()
  return {id:task.id,target,...counts()}
}
export function enqueue(data){ return enqueueTask(data) }

// Persist the task ID before the controller can start a turn. A lost response can
// then be retried with the same ID, but never against a different grant or workspace.
export function reserveNative(data,binding){
  load()
  lease()
  const existing=state.tasks.find(t=>OPEN.includes(t.state)&&t.target==='native'&&sameTask(t,data))
  if(existing){
    if(existing.nativeBinding!==binding) throw Error('该任务已有原生提交记录，但授权或工作区已变更。请先到 OpenBitFun 核对原会话。')
    return existing
  }
  const queued=state.tasks.find(t=>OPEN.includes(t.state)&&t.target!=='native'&&sameTask(t,data))
  if(queued){
    if(queued.target!=='session'||queued.state!=='pending') throw Error('该任务已有正在处理或等待小应用处理的记录。请先核对原任务，避免重复执行。')
    queued.target='native'
    queued.nativeBinding=binding
    try { save(true) } catch(e) { queued.target='session';delete queued.nativeBinding;throw e }
    return queued
  }
  return find(enqueueTask({...data,target:'native'},binding).id)
}

export function recordNative(task,{sessionId,turnId,state:next,message}){
  const previous={...task}
  if(sessionId) task.sessionId=sessionId
  if(turnId) task.turnId=turnId
  if(OPEN.includes(task.state)){
    task.state=next
    task.message=message
    task.updatedAt=Date.now()
    if(next==='running') task.startedAt ||= task.updatedAt
    if(next==='failed') task.finishedAt=task.updatedAt
  }
  try { save(true) } catch(e) {
    for(const key of Object.keys(task)) if(!Object.hasOwn(previous,key)) delete task[key]
    Object.assign(task,previous)
    throw e
  }
}
function counts(){
  return {pending:pendingOf().length,pendingSession:pendingOf('session').length,pendingMiniapp:pendingOf('miniapp').length}
}
// 改派：仅待领取的任务可在 session / miniapp 之间切换（“改用小应用后台会话”）
export function retarget({id,target}={}){
  load()
  if(!TARGETS.includes(target)) throw Error('target 须为 session 或 miniapp')
  const task=find(id)
  if(!task) throw Error('任务不存在')
  if(task.target==='native'||task.state!=='pending') throw Error('任务已提交或已被领取，无法改派')
  task.target=target;task.createdAt=task.updatedAt=Date.now()
  save()
  if(target==='miniapp') wake()
  return {id:task.id,target,...counts()}
}
// 主会话领取：指定 id（可用前缀）或取最早的 session 待领取任务；置为 running 并返回完整任务。已被领取的任务可按 id 重新读取。
export function claim({id,by}={}){
  load()
  lease()
  let task
  if(id){
    task=find(id)
    if(!task) throw Error('任务不存在')
    if(task.target!=='session') throw Error('该任务不是主会话待领取任务')
    if(task.state==='done'||task.state==='failed') throw Error('任务已结束：'+task.state)
  } else task=pendingOf('session')[0]
  if(!task) return null
  if(task.state==='pending'){
    const now=Date.now()
    task.state='running';task.claimedAt=now;task.startedAt=now;task.updatedAt=now
    const who=clip(by,60);if(who) task.claimedBy=who
    task.message='已被主会话领取'
    save()
  }
  const {id:tid,title,code,project,workflow,cwd,prompt,target,state:st,claimedAt,claimedBy,createdAt}=task
  return {id:tid,title,code,project,workflow,cwd,prompt,target,state:st,claimedAt,claimedBy,createdAt}
}
// 主会话任务摘要：待领取与进行中（不含 prompt）
export function list(){
  load()
  lease()
  return state.tasks.filter(t=>t.target==='session'&&OPEN.includes(t.state)).map(brief)
}
export function status(){
  load()
  lease()
  const now=Date.now()
  const waiting=waiters.size>0
  return {connected:waiting||now-lastPollAt<ONLINE_MS,lastPollAt,...counts(),
    running:state.tasks.filter(t=>t.state==='running'||t.state==='claimed').length,
    tasks:state.tasks.slice(-20).reverse().map(brief)}
}
export function clear(){
  load()
  const before=state.tasks.length
  const old=Date.now()-6*3600*1000
  state.tasks=state.tasks.filter(t=>t.state==='pending'||(t.state==='running'||t.state==='claimed')&&(t.target==='native'||(t.updatedAt||0)>old))
  save()
  return {removed:before-state.tasks.length}
}
export function info(){
  load()
  const port=Number(process.env.SPECFLOW_PORT??config().port)||42731
  return {token:state.token,port,url:`http://127.0.0.1:${port}`}
}

const LOOPBACK=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
function same(a,b){
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''))
  return x.length===y.length&&timingSafeEqual(x,y)
}
function readBody(req){
  return new Promise((resolve,reject)=>{
    const chunks=[];let size=0
    req.on('data',c=>{if((size+=c.length)>1024*1024){reject(Error('请求过大'));req.destroy()}else chunks.push(c)})
    req.on('end',()=>{try{resolve(chunks.length?JSON.parse(Buffer.concat(chunks).toString().replace(/^\uFEFF/,'')):{})}catch{reject(Error('JSON 无效'))}})
    req.on('error',reject)
  })
}

// 返回 true 表示已处理。req/res 为 node:http 对象，url 为 URL，body 为已解析的 JSON（POST）或 undefined。
export async function handleBridge(req,res,url,body){
  const send=(code,obj)=>{
    if(res.writableEnded||res.destroyed) return true
    res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
    res.end(JSON.stringify(obj))
    return true
  }
  try {
    const path=url.pathname.replace(/\/+$/,'')
    if(!LOOPBACK.has(req.socket.remoteAddress)) return send(403,{error:'仅限本机访问'})
    if(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'不允许跨域'})
    const {token}=load()
    const given=req.headers['x-specflow-token']||url.searchParams.get('token')
    if(path==='/bridge/ping') return send(200,{ok:true,service:'specflow-bridge',auth:same(given,token)})
    if(!same(given,token)) return send(401,{error:'令牌无效'})
    if(path==='/bridge/poll'&&req.method==='GET'){
      lastPollAt=Date.now()
      lease()
      const max=Math.min(Math.max(parseInt(url.searchParams.get('max'))||1,1),5)
      const wait=Math.min(Math.max(Number(url.searchParams.get('wait')),0)||0,MAX_WAIT)
      const take=()=>{
        const list=pendingOf('miniapp').slice(0,max)
        const now=Date.now()
        for(const t of list) {t.state='running';t.startedAt=now;t.updatedAt=now}
        if(list.length) save()
        return list.map(({id,title,prompt,workflow,code,project,cwd,mode})=>({id,title,prompt,workflow,code,project,cwd,mode}))
      }
      let list=take()
      if(!list.length&&wait){
        await new Promise(resolve=>{
          const done=()=>{clearTimeout(timer);waiters.delete(done);req.off('close',done);resolve()}
          const timer=setTimeout(done,wait*1000)
          waiters.add(done)
          req.on('close',done)
        })
        lastPollAt=Date.now()
        if(res.destroyed||res.socket?.destroyed) return true
        list=take()
      }
      return send(200,{ok:true,tasks:list,serverTime:Date.now()})
    }
    if(path==='/bridge/claim'&&(req.method==='GET'||req.method==='POST')){
      const data=req.method==='POST'?(body??await readBody(req)):Object.fromEntries(url.searchParams)
      return send(200,{ok:true,task:claim(data||{}),...counts()})
    }
    if(path==='/bridge/list'&&req.method==='GET') return send(200,{ok:true,tasks:list(),...counts()})
    if(path==='/bridge/report'&&(req.method==='POST'||req.method==='GET')){
      let data=req.method==='POST'?(body??await readBody(req)):Object.fromEntries(url.searchParams)
      if(!data||typeof data!=='object') data={}
      const task=find(data.id)
      if(!task) return send(404,{error:'任务不存在'})
      if(data.state!==undefined&&!STATES.includes(data.state)) return send(400,{error:'状态无效'})
      if(data.state) task.state=data.state
      if(data.state==='pending') task.startedAt=0
      const sid=clip(data.sessionId,200);if(sid) task.sessionId=sid
      const msg=clip(data.message,1000);if(msg!==undefined) task.message=msg
      task.updatedAt=Date.now()
      if(task.state==='done'||task.state==='failed') task.finishedAt=task.updatedAt
      save()
      return send(200,{ok:true})
    }
    return send(404,{error:'未知桥接路径'})
  } catch(e){ return send(400,{error:e.message}) }
}
