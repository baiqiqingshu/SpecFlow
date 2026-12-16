// 同步 SpecFlow 技能与小应用到 OpenBitFun：安装全局技能；把“SpecFlow 桥”直接安装/更新到
// %APPDATA%/openbitfun/data/miniapps/specflow-bridge/；另生成导入包作为备选。
// 用法：node scripts/sync-openbitfun.mjs [--check]（--check 只报告，不写入任何文件）
import {installMiniapp,installMiniappToHost,installSkills,skillsStatus} from '../core/install.mjs'

const check=process.argv.includes('--check')
let failed=false

console.log(check?'[检查模式] 不写入任何文件':'[同步] 安装技能、安装/更新小应用并生成导入包')

// 1) 技能
console.log('\n== 全局技能 ==')
if(check){
  const g=skillsStatus().scopes.find(s=>s.scope==='global')
  console.log(`目录：${g.dir}`)
  for(const s of g.skills) console.log(`  ${s.name}: ${!s.installed?'未安装':s.upToDate?'unchanged（已是最新）':'需更新'}`)
} else {
  for(const r of installSkills({scope:'global'})){
    console.log(`  ${r.name}: ${r.status}  ${r.path}${r.backup?`\n    备份：${r.backup}`:''}${r.error?`\n    错误：${r.error}`:''}`)
    if(r.status==='failed') failed=true
  }
}

// 2) 小应用直接安装/更新到 OpenBitFun
console.log('\n== 小应用“SpecFlow 桥” ==')
const label={installed:check?'将安装':'已安装',updated:check?'将更新':'已更新',unchanged:'unchanged（已是最新）',skipped:'跳过'}
let host
try {
  host=installMiniappToHost({check})
  console.log(`  ${label[host.status]||host.status}${host.reason?`（${host.reason}）`:''}${host.version?`  version ${host.version}`:''}\n  目录：${host.path}`)
  if(!check&&host.status==='updated') console.log('  已在宿主中打开的“SpecFlow 桥”需关闭后重新打开才会加载新版本。')
  if(!check&&host.status==='installed') console.log('  若 OpenBitFun 正在运行且小应用列表未出现“SpecFlow 桥”，请重启 OpenBitFun。')
  if(host.others?.length){
    console.log('  另有以前手动导入的副本（随机 ID，不会自动删除；确认新版可用后可在 OpenBitFun 中删除）：')
    for(const o of host.others) console.log(`    ${o.name}  ${o.path}`)
  }
} catch(e){ console.log(`  安装失败：${e.message}`); failed=true }

// 3) 导入包（备选：在 OpenBitFun「导入小应用」手动选择）
console.log('\n== 小应用导入包（备选） ==')
if(check) console.log('  （检查模式跳过生成）')
else {
  try {
    const r=installMiniapp()
    console.log(`  导入包：${r.path}\n  单文件：${r.json}`)
  } catch(e){ console.log(`  生成失败：${e.message}`); failed=true }
}

process.exit(failed?1:0)
