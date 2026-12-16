import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {Worker,MessageChannel,receiveMessageOnPort} from 'node:worker_threads'
import {config,appRoot,homeDir} from './config.mjs'

const timeout=30000
const hint='，请检查 config.json 中 python 配置'
const workerCode=`
const {parentPort,workerData:w}=require('node:worker_threads')
const {spawn}=require('node:child_process')
const sig=new Int32Array(w.sab)
let child=null,chunks=[],cur=0,err=''
function reply(m){w.port.postMessage(m);Atomics.store(sig,0,1);Atomics.notify(sig,0)}
function die(msg){
  child=null;chunks=[]
  if(cur){const id=cur;cur=0;reply({id,ok:false,code:'EPYTHON',error:msg})}
}
function line(buf){
  let m
  try{m=JSON.parse(buf.toString('utf8'))}catch{return}
  if(m.id===cur){cur=0;reply(m)}
}
function start(){
  const [cmd,...pre]=w.cmd
  err=''
  const c=spawn(cmd,[...pre,w.script],{stdio:['pipe','pipe','pipe'],windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'}})
  child=c
  c.stdin.on('error',()=>{})
  c.stderr.on('data',d=>{err=(err+d).slice(-1000)})
  c.stdout.on('data',d=>{
    let i
    while((i=d.indexOf(10))>=0){
      chunks.push(d.subarray(0,i));line(Buffer.concat(chunks));chunks=[]
      d=d.subarray(i+1)
    }
    if(d.length) chunks.push(d)
  })
  c.on('error',e=>{if(child===c) die('无法启动 Python（'+cmd+'）：'+e.message)})
  c.on('exit',code=>{if(child===c) die('Python 进程意外退出（代码 '+code+'）'+(err?'：'+err.trim():''))})
}
parentPort.on('message',req=>{
  if(req.op==='close'){if(child){child.stdin.end();child=null}return}
  cur=req.id
  if(!child) start()
  child.stdin.write(JSON.stringify(req)+'\\n')
})
`

let state=null,seq=0

function scriptPath(){
  const homes=[homeDir(),join(appRoot(),'..'),appRoot()]
  for(const h of homes){const p=join(h,'bridge','specflow_io.py');if(existsSync(p)) return p}
  throw Error('找不到 bridge/specflow_io.py'+hint)
}
function command(){
  const py=String(config().python||'python').trim()
  if(existsSync(py)) return [py]
  return (py.match(/"[^"]*"|\S+/g)||[py]).map(s=>s.replace(/^"|"$/g,''))
}
function boot(){
  const {port1,port2}=new MessageChannel()
  const sab=new SharedArrayBuffer(4)
  const worker=new Worker(workerCode,{eval:true,workerData:{port:port2,sab,cmd:command(),script:scriptPath()},transferList:[port2]})
  const s={worker,port:port1,sig:new Int32Array(sab)}
  worker.on('error',()=>{if(state===s) state=null})
  worker.unref()
  return s
}
export function closeIO(){
  if(!state) return
  const s=state
  state=null
  try{s.worker.postMessage({op:'close'})}catch{}
  s.worker.terminate()
}
function call(req){
  const s=state||(state=boot())
  const id=++seq
  Atomics.store(s.sig,0,0)
  s.worker.postMessage({...req,id})
  if(Atomics.wait(s.sig,0,0,timeout)==='timed-out'){
    closeIO()
    throw Error(`Python 转接层响应超时（${timeout/1000} 秒）${hint}`)
  }
  let m
  while((m=receiveMessageOnPort(s.port))) if(m.message.id===id) break
  if(!m) throw Error('Python 转接层无响应'+hint)
  m=m.message
  if(!m.ok){
    if(m.code==='EPYTHON') throw Error(m.error+hint)
    throw Object.assign(Error(`${m.code}: ${m.error}`),{code:m.code})
  }
  return m
}
let override=''
const py=()=>(override||config().io)==='python'
const bad=r=>Object.assign(Error(`${r.code}: ${r.error}`),{code:r.code})

export function ioMode(){return py()?'python':'native'}
export function withIO(mode,fn){
  const old=override
  override=mode
  try{return fn()}finally{override=old}
}
export function ping(){return py()?call({op:'ping'}):{ok:true,native:true}}
export function readText(path){
  return py()?call({op:'read',path,enc:'utf8'}).data:readFileSync(path,'utf8')
}
export function readBuffer(path){
  return py()?Buffer.from(call({op:'read',path,enc:'base64'}).data,'base64'):readFileSync(path)
}
export function readMany(paths,{buffer=false}={}){
  const out=new Map()
  if(!py()){
    for(const p of paths){
      try{out.set(p,buffer?readFileSync(p):readFileSync(p,'utf8'))}catch(e){if(e.code!=='ENOENT') throw e}
    }
    return out
  }
  if(!paths.length) return out
  const {files}=call({op:'readMany',paths:[...paths],enc:buffer?'base64':'utf8'})
  for(const p of paths){
    const r=files[p]
    if(r.error){if(r.code==='ENOENT') continue;throw bad(r)}
    out.set(p,buffer?Buffer.from(r.data,'base64'):r.data)
  }
  return out
}
export function writeBuffer(path,data,{flag='w',mode,atomic=false}={}){
  if(!py()) return writeFileSync(path,data,{flag,mode})
  call({op:'write',path,enc:'base64',data:Buffer.from(data).toString('base64'),flag,mode,atomic})
}
export function writeText(path,text,{flag='w',mode,atomic=false}={}){
  if(!py()) return writeFileSync(path,text,{flag,mode})
  if(typeof text!=='string') return writeBuffer(path,text,{flag,mode,atomic})
  call({op:'write',path,enc:'utf8',data:text,flag,mode,atomic})
}
export const writeFile=writeText
