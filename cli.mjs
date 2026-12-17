import {readFileSync} from 'node:fs'
import {dispatch} from './core/dispatch.mjs'
import {desktopCommand} from './core/desktop.mjs'
const [cmd,code,repo,base,branch]=process.argv.slice(2)
try {
  if(cmd==='doctor') console.log(dispatch('doctor').text)
  else if(['status','items','note','report','tasks','miniapp'].includes(cmd)) console.log(await desktopCommand(cmd,process.argv.slice(3)))
  else {
    if(!['list','context','compare','mutate'].includes(cmd)) throw Error('用法: node cli.mjs list | context <编号> | compare <项目> <仓ID> <基线> <分支> | mutate < request.json | doctor | status <编号> [新状态] | items [--type ar|sr|ir|project|case] | note <AR编号> "进度文字" | report <任务ID> <running|done|failed> [说明] | tasks list | tasks claim [任务ID] | tasks report <任务ID> --state running|done|failed --message "说明" | miniapp install')
    const data=cmd==='mutate'?JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')):{code,project:code,repo,base,branch}
    console.log(JSON.stringify(dispatch(cmd,data)??null,null,2))
  }
} catch(e) { console.error(e.message);process.exitCode=1 }
