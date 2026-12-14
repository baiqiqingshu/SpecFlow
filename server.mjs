import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {dispatch} from './core/dispatch.mjs'
const host='127.0.0.1',port=42731,origin=`http://${host}:${port}`
const types={html:'text/html',css:'text/css',mjs:'text/javascript'}
createServer(async(req,res)=>{
  const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'")
  try {
    if(req.headers.host!==`${host}:${port}`)return send(403,{error:'仅支持本机地址'})
    if(req.method==='POST' && req.url==='/api'){
      if(req.headers.origin!==origin||req.headers['x-specflow']!=='1')return send(403,{error:'请从本机工作台操作'})
      const chunks=[];let size=0
      for await(const c of req){if((size+=c.length)>4*1024*1024)return send(413,{error:'请求超过4MiB'});chunks.push(c)}
      const {action,data}=JSON.parse(Buffer.concat(chunks).toString())
      return send(200,{result:dispatch(action,data)??null})
    }
    const path=req.url==='/'?'/index.html':req.url
    if(req.method!=='GET'||!/^\/[a-zA-Z0-9_-]+\.(html|css|mjs)$/.test(path))return send(404,{error:'不存在'})
    const body=readFileSync('web'+path)
    res.writeHead(200,{'Content-Type':types[path.split('.').pop()]+'; charset=utf-8'});res.end(body)
  }catch(e){send(400,{error:e.message})}
}).listen(port,host,()=>console.log(`SpecFlow  ${origin}  | Ctrl+C 停止`))
