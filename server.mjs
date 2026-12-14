import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

let archive
function installer() {
  if(archive) return archive
  const dir=mkdtempSync(join(tmpdir(),'sf-package-'))
  try {
    const {version}=JSON.parse(readFileSync('package.json','utf8'))
    writeFileSync(join(dir,'package.json'),JSON.stringify({name:'specflow-setup',version,bin:{'specflow-setup':'install-sf.mjs'}}))
    writeFileSync(join(dir,'instance.json'),JSON.stringify({version,root:process.cwd(),node:process.execPath}))
    writeFileSync(join(dir,'install-sf.mjs'),readFileSync('install-sf.mjs','utf8').replaceAll('\r\n','\n'),{mode:0o755})
    archive=execFileSync('tar',['-czf','-','-C',dir,'.'])
    return archive
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
import {dispatch} from './core/dispatch.mjs'

const value=process.env.SPECFLOW_PORT??'42731'
const port=Number(value)
if(!/^[1-9][0-9]{3,4}$/.test(value)||port<1024||port>65535){
  console.error('SPECFLOW_PORT 无效：请使用 1024 至 65535 的十进制整数，不含空格、符号或前导零。')
  process.exit(1)
}
const host='127.0.0.1',authority=`${host}:${port}`,origin=`http://${authority}`
const types={html:'text/html',css:'text/css',mjs:'text/javascript'}
const server=createServer(async(req,res)=>{
  const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'")
  try {
    if(req.headers.host!==authority)return send(403,{error:'仅支持本机地址'})
    if(req.method==='POST' && req.url==='/api'){
      if(req.headers.origin!==origin||req.headers['x-specflow']!=='1')return send(403,{error:'请从本机工作台操作'})
      const chunks=[];let size=0
      for await(const c of req){if((size+=c.length)>16*1024*1024)return send(413,{error:'请求超过16MiB'});chunks.push(c)}
      const {action,data}=JSON.parse(Buffer.concat(chunks).toString())
      return send(200,{result:dispatch(action,data)??null})
    }
    if(req.method==='GET' && req.url==='/sf-install.tgz') {
      const body=installer()
      res.writeHead(200,{'Content-Type':'application/gzip','Content-Length':body.length})
      return res.end(body)
    }
    const path=req.url==='/'?'/index.html':req.url
    if(req.method!=='GET'||!/^\/[a-zA-Z0-9_-]+\.(html|css|mjs)$/.test(path))return send(404,{error:'不存在'})
    const body=readFileSync('web'+path)
    res.writeHead(200,{'Content-Type':types[path.split('.').pop()]+'; charset=utf-8'});res.end(body)
  }catch(e){send(400,{error:e.message})}
})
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
  console.log(`SpecFlow  ${origin}  | Ctrl+C 停止`)
  if(process.argv[2]==='--open-browser'){
    execFile('cmd.exe',['/d','/c','start',`${origin}/`],{windowsHide:true},err=>{
      if(err) console.error(`无法自动打开浏览器，请手动访问 ${origin}/`)
    })
  }
})
