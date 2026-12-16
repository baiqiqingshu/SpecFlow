import {readFileSync as read,readdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {appRoot as getAppRoot,isRelease} from './config.mjs'
import {gitAction,gitState} from './git.mjs'
import {attachment,mutate,snapshot,assetsList,assetsAll,assetRead} from './model.mjs'
import {docKinds,legacyDocs} from './doctypes.mjs'
import {context,roots,configure,compare} from './context.mjs'
import {enqueue,retarget,status as bridgeStatus,clear as bridgeClear} from './bridge.mjs'
import {installSkills,skillsStatus,installMiniapp,installMiniappToHost,bridgeInfo,claimText} from './install.mjs'
import {doctor} from './doctor.mjs'

const appRoot=getAppRoot()
process.chdir(appRoot)
const workflows=JSON.parse(read('workflows.json','utf8').replace(/^\uFEFF/,''))
// 后台代码过期检测（仅源码态）：web/ 每次请求从磁盘读，后台模块只在启动时加载；
// 启动后 server.mjs/cli.mjs/demo.mjs/core/*.mjs 任一 mtime 变新即视为过期（页面已是新代码、后台仍是旧代码）。结果 2 秒内复用。
const codeTime=()=>Math.max(0,...['server.mjs','cli.mjs','demo.mjs',...readdirSync(join(appRoot,'core')).filter(f=>f.endsWith('.mjs')).map(f=>'core/'+f)]
  .map(f=>{try{return statSync(join(appRoot,f)).mtimeMs}catch{return 0}}))
const bootTime=isRelease()?0:codeTime()
let stale=false,staleChecked=0
function serverStale(){
  if(isRelease()||stale||Date.now()-staleChecked<2000) return stale
  staleChecked=Date.now()
  try{stale=codeTime()>bootTime}catch{}
  return stale
}
export function dispatch(action,data={}) {
  switch(action){
    case 'state': return {...snapshot(data.heavy===false?'none':data.light===false?'fresh':'cached'),roots:roots(),appRoot,workflows,docKinds,legacyDocs,serverStale:serverStale()}
    case 'list': {
      const {root,branch,head,writable,items}=snapshot()
      return {root,branch,head,writable,items}
    }
    case 'mutate': return mutate(data) ?? {head:gitState('none').head}
    case 'attachment': return attachment(data)
    case 'assetsList': return assetsList(data)
    case 'assetsAll': return assetsAll(data)
    case 'assetRead': return assetRead(data)
    case 'context': return context(snapshot(),data.code)
    case 'doctor': return {text:doctor()}
    case 'bridgeEnqueue': return {...enqueue(data),claim:claimText(),connected:bridgeStatus().connected}
    case 'bridgeRetarget': return retarget(data)
    case 'bridgeStatus': return bridgeStatus()
    case 'bridgeClear': return bridgeClear()
    case 'bridgeInfo': return bridgeInfo()
    case 'installSkills': return installSkills(data)
    case 'skillsStatus': return skillsStatus(data)
    case 'installMiniapp': return installMiniapp(data)
    case 'installMiniappHost': return installMiniappToHost(data)
    case 'roots': return configure(data.roots)
    case 'compare': return compare(snapshot(),data)
    case 'open': case 'init': case 'clone': case 'switch': case 'create': case 'sync': case 'push':
      return gitAction(action,data)
    default: throw Error('未知操作')
  }
}
