// OpenBitFun 桥接：SpecFlow 桌面端 → OpenBitFun 小应用的任务通道。
// dispatch 动作：bridgeEnqueue / bridgeStatus / bridgeInfo / bridgeClear；HTTP：server.mjs 将 /bridge/* 转交 handleBridge。
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {config,dataDir} from './config.mjs'

const MAX_PENDING=50,MAX_KEEP=200,MAX_PROMPT=256*1024,LEASE_MS=90*1000,ONLINE_MS=15*1000,MAX_WAIT=20
const STATES=['pending','running','done','failed']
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
  for(const t of state.tasks) if(t.state==='running'&&!t.sessionId) {t.state='pending';t.startedAt=0;changed=true}
  if(changed) save()
  return state
}
function save(){
  try {
    mkdirSync(dataDir(),{recursive:true})
    const tmp=file()+'.tmp'
    writeFileSync(tmp,JSON.stringify(state,null,2)+'\n',{mode:0o600})
    renameSync(tmp,file())
  } catch { /* 落盘失败不影响内存通道 */ }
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
  for(const t of state.tasks) if(t.state==='running'&&!t.sessionId&&now-t.startedAt>LEASE_MS) {t.state='pending';t.startedAt=0}
}
const clip=(v,n)=>typeof v==='string'&&v?v.slice(0,n):undefined
const pendingOf=()=>state.tasks.filter(t=>t.state==='pending')
const wake=()=>{for(const w of [...waiters]) w()}

export function enqueue({title,prompt,workflow,code,project,cwd,mode}={}){
  load()
  if(typeof prompt!=='string'||!prompt.trim()) throw Error('提示词不能为空')
  if(prompt.length>MAX_PROMPT) throw Error('提示词过长')
  const same=state.tasks.find(t=>(t.state==='pending'||t.state==='running')&&t.prompt===prompt&&t.code===code&&t.workflow===workflow&&t.cwd===cwd)
  if(same) return {id:same.id,duplicate:true}
  lease()
  if(pendingOf().length>=MAX_PENDING) throw Error('待处理任务过多（上限 '+MAX_PENDING+'），请先在 OpenBitFun 处理或清理队列')
  const task={id:randomUUID(),title:clip(title,120)||clip(workflow,60)||'SpecFlow 任务',prompt,workflow:clip(workflow,60),code:clip(code,60),project:clip(project,60),cwd:clip(cwd,500),mode:mode==='project'||mode==='assistant'?mode:undefined,state:'pending',createdAt:Date.now(),updatedAt:Date.now()}
  state.tasks.push(task)
  prune()
  save()
  wake()
  return {id:task.id}
}
export function status(){
  load()
  lease()
  const now=Date.now()
  const waiting=waiters.size>0
  return {connected:waiting||now-lastPollAt<ONLINE_MS,lastPollAt,pending:pendingOf().length,
    tasks:state.tasks.slice(-20).reverse().map(({prompt,...t})=>({...t,promptChars:prompt.length}))}
}
export function clear(){
  load()
  const before=state.tasks.length
  const old=Date.now()-6*3600*1000
  state.tasks=state.tasks.filter(t=>t.state==='pending'||t.state==='running'&&(t.updatedAt||0)>old)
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
        const list=pendingOf().slice(0,max)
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
    if(path==='/bridge/report'&&(req.method==='POST'||req.method==='GET')){
      let data=req.method==='POST'?(body??await readBody(req)):Object.fromEntries(url.searchParams)
      if(!data||typeof data!=='object') data={}
      const task=state.tasks.find(t=>t.id===data.id)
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
