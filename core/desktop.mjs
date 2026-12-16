// sf-desktop 技能使用的 CLI 子命令：status / items / note（经 dispatch 复用桌面端的写入规则）。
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

export async function desktopCommand(cmd,args){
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
    const {token}=JSON.parse(readFileSync(join(dataDir(),'bridge.json'),'utf8').replace(/^﻿/,''))
    const port=Number(process.env.SPECFLOW_PORT??config().port)||42731
    const q=new URLSearchParams({id:code,state,message:rest.slice(1).join(' ').slice(0,1000)})
    const res=await fetch(`http://127.0.0.1:${port}/bridge/report?${q}`,{headers:{'X-SpecFlow-Token':token}})
    const body=await res.json().catch(()=>({}))
    if(!res.ok) throw Error(body.error||`回报失败 ${res.status}`)
    return `已回报 ${code} -> ${state}`
  }
  throw Error('未知命令')
}
