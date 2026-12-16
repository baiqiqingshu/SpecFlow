import {readFileSync as read} from 'node:fs'
import {appRoot as getAppRoot} from './config.mjs'
import {gitAction,gitState} from './git.mjs'
import {attachment,mutate,snapshot,assetsList,assetsAll,assetRead} from './model.mjs'
import {docKinds,legacyDocs} from './doctypes.mjs'
import {context,roots,configure,compare} from './context.mjs'
import {enqueue,status as bridgeStatus,clear as bridgeClear} from './bridge.mjs'
import {installSkills,skillsStatus,installMiniapp,bridgeInfo} from './install.mjs'
import {doctor} from './doctor.mjs'

const appRoot=getAppRoot()
process.chdir(appRoot)
const workflows=JSON.parse(read('workflows.json','utf8').replace(/^\uFEFF/,''))
export function dispatch(action,data={}) {
  switch(action){
    case 'state': return {...snapshot(data.heavy===false?'none':data.light===false?'fresh':'cached'),roots:roots(),appRoot,workflows,docKinds,legacyDocs}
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
    case 'bridgeEnqueue': return enqueue(data)
    case 'bridgeStatus': return bridgeStatus()
    case 'bridgeClear': return bridgeClear()
    case 'bridgeInfo': return bridgeInfo()
    case 'installSkills': return installSkills(data)
    case 'skillsStatus': return skillsStatus(data)
    case 'installMiniapp': return installMiniapp(data)
    case 'roots': return configure(data.roots)
    case 'compare': return compare(snapshot(),data)
    case 'open': case 'init': case 'clone': case 'switch': case 'create': case 'sync': case 'push':
      return gitAction(action,data)
    default: throw Error('未知操作')
  }
}
