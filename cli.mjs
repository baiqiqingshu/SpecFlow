import {readFileSync} from 'node:fs'
import {dispatch} from './core/dispatch.mjs'
const [cmd,code,repo,base,branch]=process.argv.slice(2)
try {
  if(!['list','context','compare','mutate'].includes(cmd)) throw Error('用法: node cli.mjs list | context <编号> | compare <项目> <仓ID> <基线> <分支> | mutate < request.json')
  const data=cmd==='mutate'?JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')):{code,project:code,repo,base,branch}
  console.log(JSON.stringify(dispatch(cmd,data)??null,null,2))
} catch(e) { console.error(e.message);process.exitCode=1 }
