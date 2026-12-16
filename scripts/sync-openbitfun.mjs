// 同步 SpecFlow 技能与小应用导入包到 OpenBitFun。
// 用法：node scripts/sync-openbitfun.mjs [--check]
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {installMiniapp,installSkills,skillsStatus} from '../core/install.mjs'

const check=process.argv.includes('--check')
const appData=process.env.APPDATA||join(homedir(),'AppData/Roaming')
const miniappsDir=join(appData,'openbitfun','data','miniapps')
let failed=false

console.log(check?'[检查模式] 不写入任何文件':'[同步] 安装技能并生成小应用导入包')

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

// 2) 小应用导入包
console.log('\n== 小应用导入包 ==')
if(check) console.log('  （检查模式跳过生成）')
else {
  try {
    const r=installMiniapp()
    console.log(`  导入包：${r.path}\n  单文件：${r.json}`)
  } catch(e){ console.log(`  生成失败：${e.message}`); failed=true }
}

// 3) 宿主已安装的小应用
console.log('\n== OpenBitFun 已装小应用 ==')
const found=[]
if(existsSync(miniappsDir)){
  for(const e of readdirSync(miniappsDir,{withFileTypes:true})){
    if(!e.isDirectory()) continue
    try {
      const meta=JSON.parse(readFileSync(join(miniappsDir,e.name,'meta.json'),'utf8').replace(/^\uFEFF/,''))
      if(String(meta.name||'').includes('SpecFlow')) found.push({dir:join(miniappsDir,e.name),name:meta.name})
    } catch { /* 无 meta.json 或损坏，忽略 */ }
  }
}
if(found.length){
  console.log('  需在 OpenBitFun 中删除旧的并重新导入以更新：')
  for(const f of found) console.log(`    ${f.name}  ${f.dir}`)
} else {
  console.log(`  未发现 SpecFlow 桥（扫描：${miniappsDir}）。首次导入：OpenBitFun → 首页「小应用」→「导入小应用」→ 选择上面生成的导入包文件夹。`)
}

process.exit(failed?1:0)
