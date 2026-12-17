import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {appRoot, config, dataDir} from './config.mjs'
import {recordNative, reserveNative} from './bridge.mjs'

const pending=new Map()
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function nativeEnabled(){
  const settings=config().openbitfun
  return settings.enabled!==false&&settings.native?.enabled===true
}

function controller(){
  const settings=config().openbitfun.native
  const port=settings.port??38371
  if(!Number.isInteger(port)||port<1024||port>65535) throw Error('OpenBitFun 外部控制端口无效。')
  let token
  try { token=readFileSync(join(dataDir(),'openbitfun-controller.token'),'utf8').trim() } catch {}
  if(!/^obf_[a-f0-9]{64}$/i.test(token||'')) throw Error('未配置有效的 OpenBitFun 外部控制令牌，请先完成一次性授权。')
  const origin=`http://127.0.0.1:${port}/v1`
  return {
    fingerprint: workspaceId=>createHash('sha256').update(JSON.stringify([origin,token,workspaceId])).digest('hex'),
    async call(path,body,method=body===undefined?'GET':'POST'){
      const headers={Authorization:`Bearer ${token}`}
      if(body!==undefined) headers['Content-Type']='application/json'
      let res
      try {
        res=await fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)})
      } catch {
        if(path==='/turns') throw Error('OpenBitFun 未返回提交结果。可再点「执行」核对同一任务，请勿改用其他方式重复启动。')
        throw Error('无法连接 OpenBitFun 外部控制，请确认桌面已启动且已启用外部控制。')
      }
      if(res.status===401||res.status===403) throw Error('OpenBitFun 未授权。请检查外部控制令牌和授权工作区。')
      if(res.status===413) throw Error('任务超过 OpenBitFun 外部控制的 64 KiB 请求限制。')
      if(res.status===202&&path.endsWith('/open')) return
      const payload=await res.json().catch(()=>null)
      if((res.ok&&payload) || (res.status===409&&payload?.admission==='failed'&&path==='/turns')) return payload
      throw Error(`OpenBitFun 外部控制请求未确认（HTTP ${res.status}）。`)
    }
  }
}

async function workspace(client,project){
  const settings=config().openbitfun.native
  const map=settings.workspaces
  const chosen=map?(typeof project==='string'&&Object.hasOwn(map,project)?map[project]:null):settings.workspaceId
  if(map&&!chosen) throw Error('此 SpecFlow 项目没有配置 OpenBitFun 工作区。')
  const {workspaces}=await client.call('/workspaces')
  if(!Array.isArray(workspaces)) throw Error('OpenBitFun 未返回授权工作区。')
  const selected=chosen?workspaces.find(w=>w.id===chosen):workspaces.length===1?workspaces[0]:null
  if(!selected?.id) throw Error('请选择一个授权的 OpenBitFun 工作区：仅授权一个，或在 SpecFlow 配置明确的工作区 ID。')
  return selected.id
}

function promptFor(task){
  return [
    task.prompt,
    '',
    `SpecFlow 任务 ID：${task.id}。该任务已直接派发到当前会话，不要再次领取。`,
    `完成或失败后，从 SpecFlow 应用目录 ${appRoot()} 运行 node cli.mjs tasks report ${task.id} --state done|failed --message "一句话结果"（任选一个状态）。`
  ].join('\n')
}

async function submit(client,workspaceId,task,prompt){
  if(!task.turnId){
    const r=await client.call('/turns',{workspaceId,title:task.title,prompt,idempotencyKey:`specflow:${task.id}`})
    if(!uuid.test(r.sessionId)||!uuid.test(r.turnId)||r.workspaceId!==workspaceId) throw Error('OpenBitFun 返回了无法验证的会话，未自动重派。')
    if(r.admission==='failed'){
      recordNative(task,{state:'failed',message:'OpenBitFun 拒绝启动会话。'})
      throw Error('OpenBitFun 拒绝启动会话，请在宿主中查看原因。')
    }
    if(!['started','queued'].includes(r.admission)) throw Error('OpenBitFun 尚未确认任务启动。再次点「执行」只核对同一任务。')
    recordNative(task,{sessionId:r.sessionId,turnId:r.turnId,state:'running',message:r.admission==='queued'?'OpenBitFun 已排队。':'已在 OpenBitFun 原生会话启动。'})
  }
  try {
    await client.call(`/turns/${task.turnId}/open`,undefined,'POST')
    return {native:true,opened:true}
  } catch {
    return {native:true,opened:false}
  }
}

export async function executeNative(data){
  const client=controller()
  const workspaceId=await workspace(client,data.project)
  // Reject oversized requests before reserving or converting a pending task.
  const sample={workspaceId,title:String(data.title||'').slice(0,120),prompt:promptFor({...data,id:'x'.repeat(36)}),idempotencyKey:`specflow:${'x'.repeat(36)}`}
  if(Buffer.byteLength(JSON.stringify(sample))>64*1024) throw Error('任务超过 OpenBitFun 外部控制的 64 KiB 请求限制。')
  const task=reserveNative(data,client.fingerprint(workspaceId))
  let run=pending.get(task.id)
  if(!run){
    run=submit(client,workspaceId,task,promptFor(task)).finally(()=>pending.delete(task.id))
    pending.set(task.id,run)
  }
  return run
}
