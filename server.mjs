import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, watch} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {appRoot, homeDir, dataDir, isRelease, config} from './core/config.mjs'
import {ensureDemo} from './demo.mjs'
import {handleBridge} from './core/bridge.mjs'
import {installMiniappToHost} from './core/install.mjs'
import {executeNative,nativeEnabled} from './core/openbitfun-native.mjs'

const appDir=appRoot()
let archive
function installer() {
  if(archive) return archive
  const dir=mkdtempSync(join(tmpdir(),'sf-package-'))
  try {
    const {version}=JSON.parse(readFileSync(join(appDir,'package.json'),'utf8'))
    const skills=isRelease()?join(homeDir(),'skills','sf'):join(appDir,'.agents','skills','sf')
    writeFileSync(join(dir,'package.json'),JSON.stringify({name:'specflow-setup',version,bin:{'specflow-setup':'install-sf.mjs'}}))
    writeFileSync(join(dir,'instance.json'),JSON.stringify({version,root:appDir,node:process.execPath,skills}))
    writeFileSync(join(dir,'install-sf.mjs'),readFileSync('install-sf.mjs','utf8').replaceAll('\r\n','\n'),{mode:0o755})
    archive=execFileSync('tar',['-czf','-','-C',dir,'.'])
    return archive
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
import {dispatch} from './core/dispatch.mjs'
import {gitState} from './core/git.mjs'

const value=process.env.SPECFLOW_PORT??String(config().port??42731)
const port=Number(value)
if(!/^[1-9][0-9]{3,4}$/.test(value)||port<1024||port>65535){
  console.error('SPECFLOW_PORT 无效：请使用 1024 至 65535 的十进制整数，不含空格、符号或前导零。')
  process.exit(1)
}
const host=process.env.SPECFLOW_HOST??'127.0.0.1'
const lan=host==='0.0.0.0',token=process.env.SPECFLOW_TOKEN
if(!lan && host!=='127.0.0.1'){
  console.error('SPECFLOW_HOST 仅支持 127.0.0.1 或 0.0.0.0')
  process.exit(1)
}
if(lan && !token?.trim()){
  console.error('局域网模式必须设置 SPECFLOW_TOKEN')
  process.exit(1)
}
const authority=`${host}:${port}`,origin=`http://${authority}`
const types={html:'text/html',css:'text/css',mjs:'text/javascript',js:'text/javascript',svg:'image/svg+xml',ico:'image/x-icon',png:'image/png'}
const webDir=join(appDir,'web')
const server=createServer(async(req,res)=>{
  const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'")
  try {
    if(!lan && req.headers.host!==authority)return send(403,{error:'仅支持本机地址'})
    const url=new URL(req.url,origin)
    const api=url.pathname==='/api'
    if(lan){
      res.setHeader('Referrer-Policy','no-referrer')
      const authorized=req.headers['x-specflow-token']===token
      if(!api && req.method==='GET'){
        const cookie=`specflow_token=${encodeURIComponent(token)}`
        if(authorized || url.searchParams.get('token')===token) res.setHeader('Set-Cookie',`${cookie}; Path=/; HttpOnly; SameSite=Strict`)
        else if(!req.headers.cookie?.split(/;\s*/).includes(cookie)) return send(403,{error:'访问令牌无效'})
      }else if(!authorized) return send(403,{error:'访问令牌无效'})
    }
    if(req.method==='POST' && api){
      const validOrigin=lan ? /^https?:\/\/[^/?#\s]+$/i.test(req.headers.origin) : req.headers.origin===origin
      if(!validOrigin||req.headers['x-specflow']!=='1')return send(403,{error:'请从工作台操作'})
      const chunks=[];let size=0
      for await(const c of req){if((size+=c.length)>16*1024*1024)return send(413,{error:'请求超过16MiB'});chunks.push(c)}
      const {action,data}=JSON.parse(Buffer.concat(chunks).toString())
      if(action==='quit'){
        send(200,{result:'bye'})
        return setTimeout(()=>process.exit(0),100)
      }
      if(!lan&&action==='bridgeEnqueue'&&data?.target==='session'&&nativeEnabled()){
        return send(200,{result:await executeNative(data)})
      }
      if(action==='bridgeStatus') return send(200,{result:{...dispatch(action,data),nativeEnabled:!lan&&nativeEnabled()}})
      return send(200,{result:dispatch(action,data)??null})
    }
    if(url.pathname.startsWith('/bridge/')){
      let body
      if(req.method==='POST'){
        const chunks=[];let size=0
        for await(const c of req){if((size+=c.length)>16*1024*1024)return send(413,{error:'请求超过16MiB'});chunks.push(c)}
        const text=Buffer.concat(chunks).toString()
        body=text?JSON.parse(text):undefined
      }
      return await handleBridge(req,res,url,body)
    }
    if(req.method==='GET' && url.pathname==='/sf-install.tgz') {
      const body=installer()
      res.writeHead(200,{'Content-Type':'application/gzip','Content-Length':body.length})
      return res.end(body)
    }
    const path=url.pathname==='/'?'/index.html':url.pathname
    if(req.method!=='GET'||!/^\/[a-zA-Z0-9_-]+\.(html|css|mjs|js|svg|ico|png)$/.test(path)||!existsSync(join(webDir,path)))return send(404,{error:'不存在'})
    const body=readFileSync(join(webDir,path))
    res.writeHead(200,{'Content-Type':types[path.split('.').pop()]+'; charset=utf-8'});res.end(body)
  }catch(e){send(400,{error:e.message})}
})
// 小应用“SpecFlow 桥”自动安装/更新到宿主目录的 data/miniapps/specflow-bridge/
// config.json：openbitfun.enabled=false 或 openbitfun.autoSync=false 关闭；源码态监听 openbitfun-app/ 变更即更新。
// 以 SPECFLOW_PORT 环境变量指定端口的实例（测试/并行实例）默认不同步，避免把临时令牌写进宿主；SPECFLOW_OPENBITFUN_AUTOSYNC=1/0 强制开/关。
function autoSyncMiniapp(){
  const ob=config().openbitfun||{},force=process.env.SPECFLOW_OPENBITFUN_AUTOSYNC
  if(force==='0'||ob.enabled===false||ob.autoSync===false) return
  if(force!=='1'&&process.env.SPECFLOW_PORT) return console.log('OpenBitFun 小应用：以 SPECFLOW_PORT 指定端口的实例不自动同步（SPECFLOW_OPENBITFUN_AUTOSYNC=1 可强制）')
  const label={installed:'已安装',updated:'已更新',unchanged:'已是最新',skipped:'跳过'}
  const run=()=>{
    try {
      const r=installMiniappToHost()
      const others=r.others?.length?` · 另有 ${r.others.length} 个手动导入的旧副本：${r.others.map(o=>o.path).join('、')}`:''
      console.log(`OpenBitFun 小应用：${label[r.status]||r.status}${r.reason?`（${r.reason}）`:`  ${r.path}`}${r.status==='updated'?'（请在 OpenBitFun 中重新打开“SpecFlow 桥”）':''}${others}`)
    } catch(e){ console.error(`OpenBitFun 小应用同步失败：${e.message}`) }
  }
  setTimeout(run,0)
  if(isRelease()) return
  let timer
  try {
    watch(join(appDir,'openbitfun-app'),{recursive:true},()=>{ clearTimeout(timer); timer=setTimeout(run,500) })
      .on('error',e=>console.error(`停止监听小应用源目录：${e.message}`))
  } catch(e){ console.error(`无法监听小应用源目录：${e.message}`) }
}
server.on('error',err=>{
  if(err.code==='EADDRINUSE') console.error(`${authority} 端口已被占用，请检查已有实例或设置 SPECFLOW_PORT 更换端口。`)
  else console.error(`无法监听 ${authority}：${err.message}`)
  process.exitCode=1
})
server.listen(port,host,()=>{
  if(process.argv[2]==='--check-port'){
    console.log(`SpecFlow 端口可用：${authority}`)
    return server.close()
  }
  if(config().demo) try {
    const demo=ensureDemo(dataDir())
    if(!demo.created && !gitState().root) dispatch('open',{root:demo.root,user:'demo',branch:demo.branch})
    console.log(`示例仓库：${demo.root}`)
  } catch(e) { console.error(`加载示例失败：${e.message}`) }
  console.log(`SpecFlow  ${origin}  | Ctrl+C 停止`)
  autoSyncMiniapp()
  if(lan) console.warn('仅限可信内网：使用 http://服务器地址:'+port+'/?token=访问令牌 。共享单一工作树，串行写入，用户标识由服务器统一配置。')
  if(!lan && process.argv[2]==='--open-browser'){
    execFile('cmd.exe',['/d','/c','start',`${origin}/`],{windowsHide:true},err=>{
      if(err) console.error(`无法自动打开浏览器，请手动访问 ${origin}/`)
    })
  }
})
