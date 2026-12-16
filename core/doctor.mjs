import {execFileSync} from 'node:child_process'
import {existsSync,mkdtempSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {config,configPath,appRoot} from './config.mjs'
import {readText,writeText,withIO,ping,closeIO} from './fsio.mjs'

const sample='SpecFlow 自检：中文内容、emoji 😀、特殊符号 «»—…\n第二行\n'
function run(cmd,args,opts={}){
  return execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:15000,...opts}).trim()
}
function where(cmd){
  try{
    if(existsSync(cmd)) return cmd
    return run(process.platform==='win32'?'where':'which',[cmd]).split(/\r?\n/)[0]
  }catch{return '未找到'}
}
function pyCmd(){
  const py=String(config().python||'python').trim()
  return existsSync(py)?[py]:(py.match(/"[^"]*"|\S+/g)||[py]).map(s=>s.replace(/^"|"$/g,''))
}

export function doctor(){
  const out=[]
  const log=(...a)=>out.push(a.join(''))
  const ok=m=>log('  [通过] ',m)
  const warn=m=>log('  [警告] ',m)
  const bad=m=>log('  [失败] ',m)
  const section=t=>log('\n== ',t,' ==')
  const attempt=(name,fn)=>{try{fn()}catch(e){bad(`${name}：${String(e.message).split('\n')[0]}`)}}

  log('SpecFlow 环境自检')
  let cfg={io:'native',python:'python',gitPath:''}
  section('基础环境')
  log('  Node：',process.version,'（',process.platform,' ',process.arch,'）')
  log('  应用目录：',appRoot())
  attempt('读取 config.json',()=>{
    cfg=config()
    const p=configPath()
    log('  config.json：',p,existsSync(p)?'':'（不存在，使用默认值）')
    log('  内容：',JSON.stringify(cfg))
    log('  io 模式：',cfg.io)
  })

  section('Git')
  const git=cfg.gitPath||'git'
  attempt('git',()=>{
    log('  版本：',run(git,['--version']))
    log('  路径：',where(git))
  })

  section('Python')
  const [py,...pre]=pyCmd()
  attempt('python',()=>{
    log('  版本：',run(py,[...pre,'--version']))
    log('  路径：',where(py))
  })

  const dir=mkdtempSync(join(tmpdir(),'specflow-doctor-'))
  try{
    section('文件读写自检（临时目录 '+dir+'）')
    const f=join(dir,'native-写入.txt')
    attempt('原生写入',()=>{
      withIO('native',()=>writeText(f,sample))
      const a=withIO('native',()=>readText(f))
      a===sample?ok('node 原生写入再读取一致'):bad('node 原生写入再读取不一致')
    })
    attempt('python 读取',()=>{
      const a=withIO('native',()=>readText(f))
      const b=withIO('python',()=>readText(f))
      if(b===sample) ok('python 转接读取内容正确')
      else bad('python 转接读取内容与原文不一致')
      if(a===b) ok('node 原生读与 python 读一致（当前目录未加密或无差异）')
      else warn('node 原生读与 python 读不一致：存在透明加密，请在 config.json 设置 "io":"python"')
    })
    attempt('python 写入',()=>{
      const g=join(dir,'py-写入.txt')
      withIO('python',()=>writeText(g,sample))
      const b=withIO('python',()=>readText(g))
      b===sample?ok('python 转接写入再读取一致'):bad('python 转接写入再读取不一致')
      const n=withIO('native',()=>readText(g))
      if(n!==sample) warn('python 写入的文件经 node 原生读取不一致（加密环境下属预期）')
      let dup=false
      try{withIO('python',()=>writeText(g,'x',{flag:'wx'}))}catch(e){dup=e.code==='EEXIST'}
      dup?ok('python 写入 wx 标志语义正确'):bad('python 写入 wx 标志未报 EEXIST')
    })
    attempt('python 往返延迟',()=>{
      withIO('python',()=>ping())
      const t=process.hrtime.bigint()
      withIO('python',()=>{for(let i=0;i<50;i++) ping()})
      log('  单次往返：',(Number(process.hrtime.bigint()-t)/1e6/50).toFixed(3),' ms')
    })

    section('Git 自检')
    attempt('git 提交与读取',()=>{
      const repo=join(dir,'repo')
      mkdirSync(repo)
      const g=(...a)=>run(git,['-c','user.name=doctor','-c','user.email=doctor@specflow.invalid',...a],{cwd:repo})
      g('init','--initial-branch=master')
      writeText(join(repo,'中文.md'),sample)
      g('add','--','中文.md')
      g('commit','-m','doctor')
      const shown=execFileSync(git,['show','HEAD:中文.md'],{cwd:repo,encoding:'utf8',windowsHide:true})
      shown===sample?ok('git add/commit 后 git show 与原文一致'):bad('git show 与原文不一致：git 可能读到密文，需将 git 加入加密软件白名单')
      const back=readText(join(repo,'中文.md'))
      back===sample?ok(`当前 io 模式（${cfg.io}）读取与原文一致`):bad(`当前 io 模式（${cfg.io}）读取与原文不一致`)
    })
  }finally{
    closeIO()
    try{rmSync(dir,{recursive:true,force:true})}catch{}
  }

  section('SSH')
  const ssh=join(homedir(),'.ssh')
  if(existsSync(ssh)){
    ok('~/.ssh 存在：'+ssh)
    attempt('列出',()=>log('  文件：',readdirSync(ssh).join(', ')||'（空）'))
  }else warn('~/.ssh 不存在：'+ssh)
  try{
    const r=run('ssh-add',['-l'])
    log('  ssh-add -l：',r.split(/\r?\n/).length,' 个密钥已加载')
  }catch(e){
    const msg=String(e.stdout||e.stderr||e.message).trim().split(/\r?\n/)[0]
    warn('ssh-add -l 不可用或无密钥：'+msg)
  }
  return out.join('\n')
}
