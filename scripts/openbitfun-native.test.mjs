import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

test('workbench execution recovers a lost submit reply without starting another native session',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sf-native-test-'))
  const root=fileURLToPath(new URL('../',import.meta.url))
  const data=join(dir,'.local')
  const journal=join(data,'bridge.json')
  const tokenFile=join(data,'openbitfun-controller.token')
  const config=join(dir,'config.json')
  const token='obf_'+'a'.repeat(64)
  const sessionId=randomUUID()
  const id=randomUUID()
  const task={id,target:'session',state:'pending',title:'Refine AR-001',prompt:'Test task prompt',code:'AR-001',workflow:'refine',createdAt:Date.now()}
  let attempts=0,opens=0
  const controller=createServer(async(req,res)=>{
    if(req.headers.authorization!==`Bearer ${token}`) return res.writeHead(401).end()
    if(req.url==='/v1/workspaces') return res.end(JSON.stringify({workspaces:[{id:'ws-specflow',name:'SpecFlow'}]}))
    if(req.url==='/v1/turns'){
      assert.equal(req.method,'POST')
      const chunks=[]
      for await(const chunk of req) chunks.push(chunk)
      const request=JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(request.workspaceId,'ws-specflow')
      assert.equal(request.idempotencyKey,`specflow:${id}`)
      assert.match(request.prompt,/Test task prompt/)
      assert.match(request.prompt,new RegExp(`tasks report ${id}`))
      const saved=JSON.parse(readFileSync(journal,'utf8')).tasks
      assert.equal(saved.length,1)
      assert.equal(saved[0].target,'native')
      if(++attempts===1) return req.socket.destroy()
      return res.writeHead(202).end(JSON.stringify({sessionId,turnId:sessionId,workspaceId:'ws-specflow',admission:'started'}))
    }
    if(req.url===`/v1/turns/${sessionId}/open`){
      assert.equal(req.method,'POST')
      if(++opens===1) return res.writeHead(500).end()
      return res.writeHead(202).end()
    }
    res.writeHead(404).end()
  })
  controller.listen(0,'127.0.0.1')
  await once(controller,'listening')
  t.after(()=>{controller.closeAllConnections();controller.close()})
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  mkdirSync(data)
  writeFileSync(journal,JSON.stringify({token:'b'.repeat(24),tasks:[task]}))
  writeFileSync(config,JSON.stringify({openbitfun:{native:{enabled:true,port:controller.address().port}}}))
  writeFileSync(tokenFile,'obf_'+'c'.repeat(64))

  async function start(){
    const child=spawn(process.execPath,['server.mjs'],{
      cwd:root,env:{...process.env,SPECFLOW_CONFIG:config,SPECFLOW_HOME:dir,SPECFLOW_PORT:String(port),SPECFLOW_HOST:'127.0.0.1',SPECFLOW_OPENBITFUN_AUTOSYNC:'0'},
      stdio:['ignore','pipe','pipe']
    })
    t.after(()=>{if(child.exitCode===null&&!child.killed) child.kill()})
    await new Promise((resolve,reject)=>{
      child.once('exit',code=>reject(Error(`SpecFlow server exited with ${code}`)))
      child.stdout.on('data',data=>{if(String(data).includes('http://127.0.0.1:')) resolve()})
    })
    return child
  }
  const base=`http://127.0.0.1:${port}`
  const api=async(action,data)=>{
    const res=await fetch(`${base}/api`,{method:'POST',headers:{origin:base,'X-SpecFlow':'1','Content-Type':'application/json'},body:JSON.stringify({action,data})})
    return res.json()
  }
  const execute=()=>api('bridgeEnqueue',{title:task.title,code:task.code,workflow:task.workflow,prompt:task.prompt,target:'session'})
  const child=await start()
  assert.match((await execute()).error,/未授权/)
  assert.equal(attempts,0)
  assert.equal((await api('bridgeStatus')).result.pendingSession,1)
  writeFileSync(tokenFile,token)
  assert.match((await execute()).error,/未返回提交结果/)
  assert.equal((await api('bridgeStatus')).result.pendingSession,0)
  assert.ok(!(await api('bridgeStatus')).result.tasks[0].nativeBinding)
  const exited=once(child,'exit')
  child.kill()
  await exited
  await start()
  assert.deepEqual((await execute()).result,{native:true,opened:false})
  assert.deepEqual((await execute()).result,{native:true,opened:true})
  assert.equal(attempts,2)
  assert.equal(opens,2)
  const {tasks}= (await api('bridgeStatus')).result
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].id,id)
  assert.equal(tasks[0].sessionId,sessionId)
  assert.equal(tasks[0].state,'running')
})
