import {readFileSync as read} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {gitAction,gitState} from './git.mjs'
import {attachment,mutate,snapshot,assetsList,assetRead} from './model.mjs'
import {context,roots,configure,compare} from './context.mjs'

const appRoot=fileURLToPath(new URL('../',import.meta.url))
process.chdir(appRoot)
const workflows=JSON.parse(read('workflows.json','utf8').replace(/^\uFEFF/,''))
export function dispatch(action,data={}) {
  switch(action){
    case 'state': return {...snapshot(),roots:roots(),appRoot,workflows}
    case 'list': {
      const {root,branch,head,writable,items}=snapshot()
      return {root,branch,head,writable,items}
    }
    case 'mutate': return mutate(data) ?? {head:gitState().head}
    case 'attachment': return attachment(data)
    case 'assetsList': return assetsList(data)
    case 'assetRead': return assetRead(data)
    case 'context': return context(snapshot(),data.code)
    case 'roots': return configure(data.roots)
    case 'compare': return compare(snapshot(),data)
    case 'open': case 'init': case 'clone': case 'switch': case 'create': case 'sync': case 'push':
      return gitAction(action,data)
    default: throw Error('未知操作')
  }
}
