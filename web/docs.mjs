import {editor, icon, markdown} from './editor.mjs'
import * as ed from './editor.mjs'
import {buildCommand} from './main.mjs'
import {states} from './entities.mjs'

const folds = new Map()
let pendingEdit = null
let lastQuery = '', lastActive = '', refocus = false, searchKey = null
const lowCache = new Map()
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function markText(text, terms, esc) {
  if (!terms.length) return esc(text)
  const re = new RegExp('('+[...terms].sort((a,b) => b.length-a.length).map(reEsc).join('|')+')','gi')
  return String(text).split(re).map((x,i) => i % 2 ? `<mark>${esc(x)}</mark>` : esc(x)).join('')
}
const SIDE_KEY = 'specflow-side-off'
const TAB_KEY = 'specflow-side-tab'
const stateFlows = {
  draft:['interview','refine'], analyzing:['refine','spec-check','design','ppt','cases'],
  developing:['implement','review','reconcile','test'], paused:['reconcile','branch'],
  done:['delivery','deploy','spec-update','archive'], archived:['archive','debt']
}
const projectFlows = ['spec-init','spec-update','spec-check','debt']
const docFlows = [
  [/(^|\/)requirement\.md$/,['interview','refine','spec-check']], [/(^|\/)design\.md$/,['design','review']],
  [/(^|\/)delivery\.md$/,['delivery','test','deploy']], [/(^|\/)(plan|solution|cause|phenomenon)\.md$/,['implement']],
  [/(^|\/)(spec-delta|update-report)\.md$/,['spec-update']], [/(^|\/)(test-steps|cases(-delta)?)\.md$|(^|\/)cases\//,['cases']],
  [/(^|\/)delivery-report\.md$/,['delivery','deploy']],
  [/\/spec\/index\.md$/,['spec-init','spec-update','spec-check']], [/\/spec\/evolution\.md$/,['debt','spec-update']], [/\/spec\//,['spec-update','spec-check']]
]

export function recommend(flows, item, docName = '', path = '') {
  const hit = new Map()
  const add = (id, score, why) => {
    const h = hit.get(id) || {score:0, why:[]}
    h.score += score
    if (!h.why.includes(why)) h.why.push(why)
    hit.set(id,h)
  }
  if (item?.type === 'project') projectFlows.forEach((id,i) => add(id,10-i,'项目规范'))
  else if (item && stateFlows[item.status === 'suspended' ? 'paused' : item.status]) {
    const st = item.status === 'suspended' ? 'paused' : item.status
    stateFlows[st].forEach((id,i) => add(id,10-i,`状态·${states.get(st)}`))
  }
  const rule = docFlows.find(([re]) => re.test(path))
  if (rule) rule[1].forEach((id,i) => add(id,8-i,`文档·${docName || base(path)}`))
  return flows.map((w,i) => ({w, i, score:hit.get(w.id)?.score || 0, why:hit.get(w.id)?.why || []}))
    .sort((a,b) => b.score-a.score || a.i-b.i)
}

export async function sendBridge(ctx, w, code, item, prompt) {
  const project = item?.type === 'project' ? item.code : item?.projectIds?.[0] || ''
  const res = await ctx.api('bridgeEnqueue',{title:`${w.title} · ${code}`, prompt:prompt || buildCommand(w,code,ctx.s,null), workflow:w.id, code, project})
  let n = res?.pending ?? res?.queue
  if (n == null) try { n = (await ctx.api('bridgeStatus')).pending } catch {}
  ctx.toast(`已发送到 OpenBitFun，队列 ${n ?? '—'}`)
}

// 前端兜底：与 core/doctypes.mjs 保持同样内容；正常情况下以 state.docKinds / state.legacyDocs 为准
const FALLBACK_KINDS = {
  project: [
    {key:'index', title:'项目总览', desc:'概述、规范索引、项目规则、术语'},
    {key:'architecture', title:'架构与数据库', desc:'架构设计、模块边界、数据库表结构'},
    {key:'features', title:'功能与业务规则', desc:'功能清单、业务规则、示例'},
    {key:'evolution', title:'演进与技术债', desc:'演进记录、技术债清单'}
  ],
  ar: [
    {key:'requirement', title:'需求说明', desc:'背景、范围、验收标准'},
    {key:'design', title:'设计方案', desc:'方案、接口、数据与风险'},
    {key:'delivery', title:'交付说明', desc:'交付内容、验证结果、规范变更'}
  ],
  issue: [
    {key:'phenomenon', title:'问题现象', desc:'复现步骤、现象、影响范围'},
    {key:'cause', title:'问题原因', desc:'根因分析与证据'},
    {key:'solution', title:'处理方案', desc:'修复方案、改动点、风险'},
    {key:'test-steps', title:'测试步骤', desc:'验证步骤与预期结果'},
    {key:'delivery-report', title:'交付实施报告', desc:'实施过程、发布与回滚'},
    {key:'update-report', title:'项目文档与用例更新报告', desc:'项目文档与测试用例的同步更新'}
  ]
}
const FALLBACK_LEGACY = {
  rules:'项目规则', debt:'技术债', database:'数据库设计', 'business-rules':'业务规则', examples:'示例', cases:'测试用例',
  'spec-delta':'规范变更', plan:'实施方案', 'cases-delta':'测试用例变更'
}
let kinds = FALLBACK_KINDS, legacy = FALLBACK_LEGACY, names = {}, kindKeys = new Set(), allKinds = {}, projectSpec = {}
// 文档中文名 / 模板集合 / 项目知识占位，全部由 docKinds 与 legacyDocs 派生
function setKinds(s) {
  kinds = s.docKinds || FALLBACK_KINDS
  legacy = Array.isArray(s.legacyDocs) ? Object.fromEntries(s.legacyDocs.map(x => [x.key,x.title])) : s.legacyDocs || FALLBACK_LEGACY
  allKinds = {}
  for (const t of ['issue','project','ar']) for (const k of kinds[t] || []) allKinds[k.key] = k.title
  names = {...legacy, ...allKinds}
  kindKeys = new Set(Object.keys(allKinds))
  projectSpec = Object.fromEntries((kinds.project || []).map(k => [k.key,k.title]))
}
setKinds({})
const groups = new Map(Object.entries({
  '.specflow':'全局配置', templates:'文档模板', projects:'项目', spec:'项目知识', requirements:'需求',
  cases:'测试用例', verification:'执行记录', attachments:'附件', rules:'规则', issues:'问题单', '~legacy':'历史文档'
}))
const types = {project:'项目', ir:'初始需求', sr:'系统需求', ar:'分配需求', issue:'问题单'}
const globalTemplates = '.specflow/templates/'
const base = path => path.slice(path.lastIndexOf('/')+1)
const dir = path => path.slice(0,path.lastIndexOf('/')+1)
const front = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
const body = (text = '') => text.replace(front,'')
const isTemplate = path => path.startsWith(globalTemplates) || /^projects\/[^/]+\/templates\//.test(path)
const filename = path => {
  const key = base(path).replace(/\.md$/i,'')
  return Object.hasOwn(names,key) ? names[key] : key
}
const textExt = /\.(?:json|md|txt|csv|sql|xml|svg)$/i
const imgExt = /\.(?:png|jpe?g|gif|webp|bmp)$/i
const mimes = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',svg:'image/svg+xml'}
const fmtSize = n => n > 1048576 ? (n/1048576).toFixed(1)+' MiB' : n > 1024 ? (n/1024).toFixed(1)+' KiB' : n+' B'

export function assetDialog(ctx, path, label) {
  const {esc} = ctx
  const dialog = document.createElement('dialog')
  dialog.className = 'sd-a-dialog'
  dialog.setAttribute('aria-label',label)
  dialog.innerHTML = `<header><strong>${icon('file')}${esc(label)}</strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header><div class="sd-a-body"><div class="sd-empty">加载中…</div></div>`
  dialog.onclick = e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close() }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  const bodyBox = dialog.querySelector('.sd-a-body')
  ctx.api('assetRead',{path}).then(asset => {
    if (!dialog.isConnected) return
    const name = base(path)
    if (!asset.binary) {
      bodyBox.innerHTML = `<pre>${esc(asset.text)}</pre>`
    } else if (imgExt.test(name)) {
      const mime = mimes[name.split('.').pop().toLowerCase()] || 'image/png'
      bodyBox.innerHTML = `<div class="sd-a-preview"><img alt="${esc(name)}" src="data:${mime};base64,${asset.base64}"></div><small>${esc(name)} · ${fmtSize(asset.size)}</small>`
    } else {
      bodyBox.innerHTML = `<div class="sd-a-file"><p><strong>${esc(name)}</strong></p><p><small>二进制文件 · ${fmtSize(asset.size)}</small></p><button type="button" data-download class="sd-main">${icon('download')}下载</button></div>`
      bodyBox.querySelector('[data-download]').onclick = () => {
        const bytes = Uint8Array.from(atob(asset.base64),c => c.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes]))
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        setTimeout(() => URL.revokeObjectURL(url),5000)
      }
    }
  }).catch(err => {
    if (dialog.isConnected) bodyBox.innerHTML = `<div class="sd-empty">无法读取资产：${esc(err.message)}</div>`
  })
  return dialog
}

/* ───────── 静态资源：数据、引用文本与右侧栏「静态资源」页签 ───────── */
const OWNER_TYPES = ['project','ar','issue']
const ownerRank = {project:0, ar:1, issue:2}
const ownerLabel = {project:'项目', ar:'AR', issue:'问题单'}
const assetsBaseOf = o => o.type === 'project' ? dir(o.path)+'spec/assets/' : dir(o.path)+'assets/'

// assetsAll 不可用时降级为逐个所有者 assetsList
async function fetchGroups(ctx, projectCode) {
  let groups
  try { groups = (await ctx.api('assetsAll',projectCode ? {project:projectCode} : {})).groups }
  catch {
    const owners = (ctx.s.items || []).filter(x => x.path && OWNER_TYPES.includes(x.type) &&
      (!projectCode || (x.type === 'project' ? x.code === projectCode : x.projectIds?.includes(projectCode))))
    groups = await Promise.all(owners.map(async o => {
      let assets = []
      try { assets = (await ctx.api('assetsList',{code:o.code})).assets } catch {}
      return {owner:{code:o.code,type:o.type,title:o.title}, base:assetsBaseOf(o), assets}
    }))
  }
  return (groups || []).sort((a,b) => (ownerRank[a.owner.type] ?? 9)-(ownerRank[b.owner.type] ?? 9))
}
const flatAssets = groups => groups.flatMap(g => g.assets.filter(a => a.name !== '.gitkeep').map(a => ({...a,owner:g.owner})))
const fallbackRef = (a, docPath) => docPath && a.path.startsWith(dir(docPath)+'assets/') ? 'assets/'+encodeURI(a.rel) : encodeURI(a.path)
function refText(a, docPath) {
  const ref = !docPath ? encodeURI(a.path) : typeof ed.assetRef === 'function' ? ed.assetRef(a,docPath) : fallbackRef(a,docPath)
  return `${imgExt.test(a.name) ? '!' : ''}[${a.name}](${ref})`
}

// 小弹框：从下拉里选择一项（用于移动资源），Esc 取消
function pickDialog(ctx, {title, label, options, value, ok = '确定'}) {
  const {esc} = ctx
  return new Promise(resolve => {
    const d = document.createElement('dialog')
    d.className = 'sd-a-dialog sd-pick'
    d.setAttribute('aria-label',title)
    d.innerHTML = `<header><strong>${icon('folder')}${esc(title)}</strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header>
      <form method="dialog" class="sd-pick-body"><label>${esc(label)}<select name="to">${options.map(([v,t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <div class="sd-pick-act"><button type="submit" value="cancel">取消</button><button type="submit" value="ok" class="sd-main">${esc(ok)}</button></div></form>`
    let result = null
    d.querySelector('form').onsubmit = e => { if (e.submitter?.value === 'ok') result = d.querySelector('select').value }
    d.onclick = e => { if (e.target === d || e.target.closest('[data-close]')) d.close() }
    d.onclose = () => { d.remove(); resolve(result) }
    document.body.append(d)
    d.showModal()
    d.querySelector('select').focus()
  })
}

function mountAssets(ctx, host, {project, current, getDocPath, onData}) {
  const {esc, s} = ctx
  const writable = s.writable
  const mutate = data => ctx.mutate({op:'asset',...data})
  host.innerHTML = `<div class="sd-aq"><input type="search" autocomplete="off" spellcheck="false" data-aq placeholder="搜索文件名、路径、所有者编号" aria-label="搜索静态资源"><button type="button" class="sd-icon" data-arefresh title="刷新" aria-label="刷新静态资源">${icon('redo')}</button></div><div class="sd-ag-list"><div class="sd-a-hint">加载中…</div></div><input type="file" multiple hidden>`
  const search = host.querySelector('[data-aq]'), list = host.querySelector('.sd-ag-list'), input = host.querySelector('input[type=file]')
  let groups = [], terms = [], uploadTo = null
  const groupOf = code => groups.find(g => g.owner.code === code)
  const keyOf = g => `ag:${g.owner.code}`
  const isOpen = g => terms.length ? true : folds.has(keyOf(g)) ? folds.get(keyOf(g)) : g.owner.code === current?.code
  const match = (g,a) => !terms.length || terms.every(w => `${a.rel}\n${a.name}\n${g.owner.code}\n${g.owner.title || ''}`.toLowerCase().includes(w))
  const dis = writable ? '' : 'disabled'

  function groupHtml(g) {
    const visible = g.assets.filter(a => a.name !== '.gitkeep' && match(g,a))
    if (terms.length && !visible.length) return ''
    const isCur = g.owner.code === current?.code
    const open = isOpen(g)
    const dirs = new Set()
    for (const a of terms.length ? visible : g.assets) {
      let acc = ''
      for (const part of a.rel.split('/').slice(0,-1)) { acc = acc ? acc+'/'+part : part; dirs.add(acc) }
    }
    const dirList = [...dirs].sort()
    const openKey = sub => `asset:${g.owner.code}:${sub}`
    const out = []
    const fileRow = (a,depth) => `<div class="sd-a-row" style="--depth:${depth}"><button type="button" class="sd-item" data-afile="${esc(a.rel)}" title="预览 ${esc(a.rel)} · ${fmtSize(a.size)}">${imgExt.test(a.name) ? icon('image') : icon('file')}<span>${esc(a.name)}<small>${fmtSize(a.size)}</small></span></button>
      <span class="sd-a-tools"><button type="button" class="sd-icon sd-ref" data-aref="${esc(a.rel)}" title="复制引用" aria-label="复制 ${esc(a.name)} 的引用">${icon('copy')}</button>
      <button type="button" class="sd-icon" data-arename="${esc(a.rel)}" title="重命名" aria-label="重命名 ${esc(a.name)}" ${dis}>${icon('edit')}</button>
      <button type="button" class="sd-icon" data-amove="${esc(a.rel)}" title="移动到" aria-label="移动 ${esc(a.name)}" ${dis}>${icon('move')}</button>
      <button type="button" class="sd-icon" data-adelete="${esc(a.rel)}" title="删除" aria-label="删除 ${esc(a.name)}" ${dis}>${icon('trash')}</button></span></div>`
    const walk = parent => {
      const depth = parent ? parent.split('/').length : 0
      for (const d of dirList) {
        if ((d.includes('/') ? d.slice(0,d.lastIndexOf('/')) : '') !== parent) continue
        const opened = terms.length || folds.get(openKey(d)) !== false
        out.push(`<div class="sd-a-row" data-adrop="${esc(d)}" style="--depth:${depth}"><button type="button" class="sd-item" data-afold="${esc(d)}" aria-expanded="${!!opened}" title="${esc(d)}">${icon('arrow')}${icon('folder')}<span>${esc(base(d))}</span></button>
          <span class="sd-a-tools"><button type="button" class="sd-icon" data-aupload="${esc(d)}" title="上传到此文件夹" aria-label="上传到 ${esc(d)}" ${dis}>${icon('upload')}</button>
          <button type="button" class="sd-icon" data-arename="${esc(d)}" title="重命名文件夹" aria-label="重命名文件夹 ${esc(d)}" ${dis}>${icon('edit')}</button>
          <button type="button" class="sd-icon" data-adelete="${esc(d)}" title="删除文件夹（含内容）" aria-label="删除文件夹 ${esc(d)}" ${dis}>${icon('trash')}</button></span></div>`)
        if (opened) {
          walk(d)
          for (const a of visible) if ((a.rel.includes('/') ? a.rel.slice(0,a.rel.lastIndexOf('/')) : '') === d) out.push(fileRow(a,depth+1))
        }
      }
      if (!parent) for (const a of visible) if (!a.rel.includes('/')) out.push(fileRow(a,0))
    }
    if (open) walk('')
    const total = g.assets.filter(a => a.name !== '.gitkeep').length
    const label = ownerLabel[g.owner.type] || g.owner.type
    return `<section class="sd-ag${isCur ? ' cur' : ''}" data-group="${esc(g.owner.code)}">
      <div class="sd-a-row sd-ag-head" data-adrop="">
        <button type="button" class="sd-item" data-agfold aria-expanded="${open}" title="${esc(g.base)}">${icon('arrow')}<i class="sd-ag-type" data-t="${esc(g.owner.type)}">${esc(label)}</i><span><b>${esc(g.owner.code)}</b> ${esc(g.owner.title || '')}<small>${isCur ? '当前 · ' : ''}${terms.length ? `${visible.length} / ${total}` : total} 项资源</small></span></button>
        <span class="sd-a-tools sd-ag-tools"><button type="button" class="sd-icon" data-aupload="" title="上传文件" aria-label="上传到 ${esc(g.owner.code)}" ${dis}>${icon('upload')}</button>
        <button type="button" class="sd-icon" data-amkdir="" title="新建文件夹" aria-label="在 ${esc(g.owner.code)} 新建文件夹" ${dis}>${icon('plus')}</button></span>
      </div>
      ${open ? `<div class="sd-a-tree">${out.join('') || '<div class="sd-a-hint">暂无资源，可上传或拖放文件到此处</div>'}</div>` : ''}</section>`
  }
  function paint() {
    const ordered = [...groups].sort((a,b) => (b.owner.code === current?.code) - (a.owner.code === current?.code))
    const html = ordered.map(groupHtml).join('')
    list.innerHTML = html || `<div class="sd-a-hint">${terms.length ? '没有匹配的静态资源' : '当前项目范围内暂无项目、AR 或问题单'}</div>`
  }
  async function load() {
    try {
      groups = await fetchGroups(ctx,project?.code)
      onData?.(flatAssets(groups))
      paint()
    } catch (err) { list.innerHTML = `<div class="sd-a-hint">${esc(err.message)}</div>` }
  }
  let timer
  search.oninput = () => {
    clearTimeout(timer)
    timer = setTimeout(() => { terms = search.value.toLowerCase().split(/\s+/).filter(Boolean); paint() },100)
  }
  search.onkeydown = e => {
    e.stopPropagation()
    if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; search.oninput() }
  }
  async function upload(g, picked, sub) {
    for (const f of picked) {
      if (f.size > 8*1024*1024) { ctx.toast(`${f.name} 超过 8 MiB，已跳过`); continue }
      const target = g.base+(sub ? sub+'/' : '')+f.name.replaceAll('\\','/').replace(/^.*\//,'')
      try {
        if (textExt.test(f.name)) await mutate({action:'write',path:target,text:await f.text()})
        else {
          const buf = new Uint8Array(await f.arrayBuffer())
          let bin = ''
          for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i,i+8192))
          await mutate({action:'write',path:target,base64:btoa(bin)})
        }
        ctx.toast(`已上传 ${f.name}`)
      } catch (err) { ctx.toast(`${f.name}：${err.message}`) }
    }
    load()
  }
  input.onchange = () => { if (uploadTo) upload(uploadTo.g,[...input.files],uploadTo.sub); input.value = '' }
  host.onclick = async e => {
    const btn = e.target.closest('button')
    if (!btn || !list.contains(btn) && btn.dataset.arefresh == null) return
    if (btn.dataset.arefresh != null) return load()
    const g = groupOf(btn.closest('[data-group]')?.dataset.group)
    if (!g) return
    const rel = btn.dataset.afile ?? btn.dataset.aref ?? btn.dataset.arename ?? btn.dataset.amove ?? btn.dataset.adelete
    const dirsOf = () => {
      const set = new Set()
      for (const a of g.assets) { let acc = ''; for (const part of a.rel.split('/').slice(0,-1)) { acc = acc ? acc+'/'+part : part; set.add(acc) } }
      return [...set].sort()
    }
    try {
      if (btn.dataset.agfold != null) { folds.set(keyOf(g),!isOpen(g)); return paint() }
      if (btn.dataset.afold != null) {
        const key = `asset:${g.owner.code}:${btn.dataset.afold}`
        folds.set(key,!(folds.get(key) !== false))
        return paint()
      }
      if (btn.dataset.afile) return assetDialog(ctx,g.base+rel,rel)
      if (btn.dataset.aref) {
        const a = g.assets.find(x => x.rel === rel)
        if (!a) return
        const text = refText({...a,owner:g.owner},getDocPath())
        await ctx.copy(text)
        return ctx.toast(`已复制引用 ${text}`)
      }
      if (btn.dataset.aupload != null) { uploadTo = {g,sub:btn.dataset.aupload}; input.click(); return }
      if (btn.dataset.amkdir != null) {
        const name = prompt('新建文件夹名称（可含 / 多级）：')
        const sub = name?.replace(/^\/+|\/+$/g,'')
        if (!sub) return
        await mutate({action:'mkdir',path:g.base+sub})
        ctx.toast('已创建文件夹')
        return load()
      }
      if (btn.dataset.arename) {
        const isDir = dirsOf().includes(rel)
        const name = prompt(isDir ? '重命名文件夹为：' : '重命名文件为：',base(rel))
        if (!name || name === base(rel)) return
        if (/[/\\]/.test(name)) return ctx.toast('名称不能包含 / 或 \\')
        const parent = rel.includes('/') ? rel.slice(0,rel.lastIndexOf('/')+1) : ''
        await mutate({action:'rename',from:g.base+rel,to:g.base+parent+name})
        ctx.toast('已重命名，文档引用已同步更新')
        return load()
      }
      if (btn.dataset.amove) {
        const current = rel.includes('/') ? rel.slice(0,rel.lastIndexOf('/')) : ''
        const dest = await pickDialog(ctx,{title:`移动 ${base(rel)}`,label:'目标文件夹',value:current,ok:'移动',
          options:[['','（根目录）'],...dirsOf().map(d => [d,d])]})
        if (dest == null || dest === current) return
        await mutate({action:'rename',from:g.base+rel,to:g.base+(dest ? dest+'/' : '')+base(rel)})
        ctx.toast('已移动，文档引用已同步更新')
        return load()
      }
      if (btn.dataset.adelete) {
        const isDir = dirsOf().includes(rel)
        if (!confirm(isDir ? `删除文件夹 ${rel} 及其全部内容？该操作不可撤销。` : `删除资源 ${rel}？`)) return
        await mutate({action:'delete',path:g.base+rel})
        ctx.toast('已删除')
        return load()
      }
    } catch (err) { ctx.toast(err.message) }
  }
  const over = e => e.target.closest?.('[data-adrop]')
  list.ondragover = e => {
    if (!writable || !e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    for (const r of list.querySelectorAll('[data-over]')) delete r.dataset.over
    const row = over(e) || e.target.closest?.('[data-group]')
    if (row) row.dataset.over = '1'
  }
  list.ondragleave = e => { if (!list.contains(e.relatedTarget)) for (const r of list.querySelectorAll('[data-over]')) delete r.dataset.over }
  list.ondrop = e => {
    for (const r of list.querySelectorAll('[data-over]')) delete r.dataset.over
    if (!writable || !e.dataTransfer?.files?.length) return
    const g = groupOf(e.target.closest('[data-group]')?.dataset.group)
    if (!g) return
    e.preventDefault()
    upload(g,[...e.dataTransfer.files],over(e)?.dataset.adrop ?? '')
  }
  load()
  return {reload: load}
}

const TREE_KEY = 'specflow-tree-w'
const timeOf = (text,key) => {
  const found = String(text || '').match(new RegExp(`^${key}: "(.+)"$`,'m'))
  return found ? Date.parse(found[1]) || 0 : 0
}
const sorts = {
  name: null,
  updated: p => timeOf(p.text,'updatedAt') || timeOf(p.text,'createdAt'),
  created: p => timeOf(p.text,'createdAt')
}
let treeSort = 'name'

export function render(el, ctx) {
  const {s,page,esc} = ctx
  setKinds(s)
  const {files = {}, items = []} = s
  const templates = page === 'templates', knowledge = page === 'knowledge', docsPage = page === 'docs'
  const owners = new Map(items.filter(x => x.path && Object.hasOwn(types,x.type)).map(x => [dir(x.path),x]))
  const byCode = new Map(items.map(x => [x.code,x]))
  const ownerOf = p => owners.get(dir(p)) || owners.get(dir(p).replace(/(?:spec|templates)\/$/,''))
  const projects = items.filter(x => x.type === 'project')
  const selected = byCode.get(ctx.code)
  const project = selected?.type === 'project' ? selected : projects.find(x => x.code === selected?.projectIds?.[0]) || projects[0]
  const prefix = project ? dir(project.path) : ''
  const exists = p => Object.hasOwn(files,p)
  // 概览模式：点击目录里的项目 / IR / SR / AR / 问题单节点（path 为空且 code 为对象编号）
  const overviewObj = docsPage && !ctx.path && selected?.path && Object.hasOwn(types,selected.type) ? selected : null
  const paths = new Set(Object.keys(files).filter(p => /\.md$/i.test(p) && !/^users\//i.test(p) &&
    (knowledge ? project && p.startsWith(prefix+'spec/') : isTemplate(p) === templates)))
  const add = (folder,labels) => Object.keys(labels).forEach(k => paths.add(folder+k+'.md'))
  if (templates) {
    add(globalTemplates,allKinds)
    for (const x of projects) add(dir(x.path)+'templates/',allKinds)
  } else if (knowledge && project) add(prefix+'spec/',projectSpec)
  // 带 path 跳转到尚未创建的受管文档（概览页的「未创建」卡片）：临时占位，可预览模板并创建
  if (docsPage && ctx.path && /\.md$/i.test(ctx.path) && !paths.has(ctx.path) && !isTemplate(ctx.path) && ownerOf(ctx.path)) paths.add(ctx.path)

  const target = templates ? (selected && project ? prefix+'templates/' : globalTemplates) :
    !knowledge && selected?.path && selected.type !== 'project' ? dir(selected.path) : prefix+'spec/'
  const list = [...paths].sort()
  const path = overviewObj ? '' : [ctx.path, target+'index.md', target+'requirement.md', list.find(p => p.startsWith(target)), list[0]].find(p => paths.has(p))
  // 目录展开/定位用：文档模式取文档路径，概览模式取对象目录
  const focusPath = path || (overviewObj ? dir(overviewObj.path)+'.' : '')
  const root = document.createElement('section')
  root.className = 'sf-docs'
  if (!templates) root.classList.add('with-side')
  if (!templates && localStorage.getItem(SIDE_KEY)) root.dataset.side = 'off'
  el.replaceChildren(root)
  const title = templates ? '文档模板' : knowledge ? '项目知识' : '文档目录'
  const picker = knowledge && project ? `<select aria-label="选择项目">${projects.map(x => `<option value="${esc(x.code)}" ${x === project?'selected':''}>${esc(x.title)} · ${esc(x.code)}</option>`).join('')}</select>` : ''
  const newBtn = docsPage ? `<button type="button" class="sd-new" data-new aria-label="新建文档" title="新建文档">${icon('plus')}新建</button>` : ''
  root.innerHTML = `<aside class="sd-tree" aria-label="${title}"><div class="sd-tree-head"><strong>${title}</strong>${newBtn}<small>${paths.size} 项</small>${picker}<label class="sd-sort">排序<select aria-label="文档排序"><option value="name">按名称</option><option value="updated" ${treeSort==='updated'?'selected':''}>按更新时间↓</option><option value="created" ${treeSort==='created'?'selected':''}>按创建时间↓</option></select></label></div><div class="sd-search"><input type="search" autocomplete="off" spellcheck="false" placeholder="搜索文档名、路径、需求、正文  (Ctrl+K)" aria-label="搜索文档目录" title="Ctrl+K 或 / 聚焦；↑↓ 选择，回车打开，Esc 清空"></div><div class="sd-entries" aria-label="文档目录"></div></aside><section class="sd-panel"></section>`
  const tree = root.querySelector('.sd-entries'), panel = root.lastElementChild
  const treeBox = root.querySelector('.sd-tree')
  const savedTreeW = +localStorage.getItem(TREE_KEY)
  if (savedTreeW) treeBox.style.width = Math.min(480, Math.max(180, savedTreeW)) + 'px'
  ;(() => {
    const grip = document.createElement('div')
    grip.className = 'sd-grip'
    grip.title = '拖动调整文件树宽度，双击恢复默认'
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-orientation', 'vertical')
    grip.setAttribute('aria-label', '调整文件树宽度')
    treeBox.append(grip)
    const clamp = w => Math.min(480, Math.max(180, w))
    grip.addEventListener('pointerdown', event => {
      event.preventDefault()
      grip.setPointerCapture(event.pointerId)
      grip.dataset.active = '1'
      const move = e => {
        const width = clamp(Math.round(e.clientX - treeBox.getBoundingClientRect().left))
        treeBox.style.width = width + 'px'
        localStorage.setItem(TREE_KEY, String(width))
      }
      const up = () => {
        delete grip.dataset.active
        grip.removeEventListener('pointermove', move)
        grip.removeEventListener('pointerup', up)
        grip.removeEventListener('pointercancel', up)
      }
      grip.addEventListener('pointermove', move)
      grip.addEventListener('pointerup', up)
      grip.addEventListener('pointercancel', up)
    })
    grip.addEventListener('dblclick', () => {
      localStorage.removeItem(TREE_KEY)
      treeBox.style.width = ''
    })
  })()
  let hits = null, terms = [], assetHits = [], assetsCache = [], afterAssets = () => {}
  const legacyKey = p => base(p).replace(/\.md$/i,'')
  // 历史文档：legacyDocs 中的 key、文件存在、且不是当前受管类型 → 归入同目录下的「历史文档」分组
  const isLegacy = p => docsPage && exists(p) && Object.hasOwn(legacy,legacyKey(p)) && !kindKeys.has(legacyKey(p)) && !!ownerOf(p)
  function buildTree() {
    tree.replaceChildren()
    folders.clear()
    folders.set('', tree)
    let ordered = list
    if (treeSort !== 'name') {
      const rank = sorts[treeSort]
      ordered = [...list].sort((a, b) => (rank({text: exists(b) ? files[b] : ''}) - rank({text: exists(a) ? files[a] : ''})) || (a < b ? -1 : a > b ? 1 : 0))
    }
    // 没有任何文档的对象（如新建的问题单）也要有目录行，才能点击进入概览
    const entries = ordered.map(p => ({p}))
    if (docsPage && !hits) {
      for (const d of owners.keys()) if (!ordered.some(p => p.startsWith(d))) entries.push({p:d+'\0', only:true})
      if (treeSort === 'name') entries.sort((a,b) => a.p < b.p ? -1 : a.p > b.p ? 1 : 0)
    }
    // 历史文档分组排在同目录其他文档之后
    for (const {p,only} of [...entries.filter(e => !isLegacy(e.p)),...entries.filter(e => isLegacy(e.p))]) {
      if (hits && !hits.has(p)) continue
      let folder = ''
      for (const key of p.split('/').slice(0,-1)) {
        if (!folders.has(folder+key+'/')) row(folder+key,true)
        folder += key+'/'
      }
      if (only) continue
      if (isLegacy(p)) {
        const vf = dir(p)+'~legacy'
        if (!folders.has(vf+'/')) row(vf,true)
        row(p,false,folders.get(vf+'/'))
      } else row(p,false)
    }
    if (hits) {
      if (assetHits.length) {
        const box = document.createElement('div')
        box.className = 'sd-sres'
        box.innerHTML = `<div class="sd-a-hint">静态资源 · ${assetHits.length} 项</div>` + assetHits.map(a => `<div class="sd-row"><button type="button" class="sd-item" data-sres="${esc(a.path)}" title="${esc(a.path)}">${imgExt.test(a.name) ? icon('image') : icon('file')}<span>${markText(a.name,terms,esc)}<small class="sd-sp">${markText(a.owner.code+' / '+a.rel,terms,esc)}</small></span></button></div>`).join('')
        tree.append(box)
      }
      if (!hits.size && !assetHits.length) tree.insertAdjacentHTML('beforeend','<div class="sd-empty">无匹配文档</div>')
    }
  }
  const sep = s.root?.includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/,'')+sep+p.replaceAll('/',sep)
  const copy = (p,label) => `<button type="button" data-copy="${esc(p)}" class="sd-icon" title="复制绝对路径：${esc(absolute(p))}" aria-label="复制${esc(label)}的绝对路径" ${s.root?'':'disabled'}>${icon('copy')}</button>`
  const folders = new Map([['',tree]])
  const ownerDetail = o => `${types[o.type]} · ${o.code}${o.status && states.has(o.status) ? ' · '+states.get(o.status) : ''}`
  function row(p,folder,into) {
    const parent = into || folders.get(dir(p))
    const owner = owners.get(p+'/')
    const virtual = folder && base(p) === '~legacy'
    const label = !folder ? filename(p) : owner ? owner.title : groups.get(base(p)) || base(p)
    const hl = x => hits ? markText(x,terms,esc) : esc(x)
    const opened = folder && (hits ? true : folds.has(p) ? folds.get(p) : virtual ? isLegacy(path) && dir(path) === dir(p) : focusPath.startsWith(p+'/') || !dir(p))
    const current = owner && overviewObj?.code === owner.code
    const action = folder ? `aria-expanded="${opened}" data-folder="${esc(p)}" ${current ? 'aria-current="page"' : ''}` : `data-file="${esc(p)}" ${path === p?'aria-current="page"':''}`
    const detail = owner ? ownerDetail(owner) : !folder && !exists(p) ? '未创建' : ''
    const entry = document.createElement('div')
    entry.className = 'sd-entry'
    entry.innerHTML = `<div class="sd-row"><button type="button" class="sd-item" ${action} title="${esc(label)} · ${esc(virtual ? dir(p) : p)}${owner && docsPage ? ' · 点击查看概览' : ''}">${folder ? icon('arrow')+icon('folder') : icon('file')}<span>${hl(label)}${detail ? `<small${owner ? ` data-oc="${esc(owner.code)}"` : ''}>${hl(detail)}</small>` : ''}${hits && !folder ? `<small class="sd-sp">${hl(p)}</small>${hits.get(p)?.snip ? `<small class="sd-snip">${hits.get(p).snip}</small>` : ''}` : ''}</span></button>${virtual ? '' : copy(p,label)}</div>`
    parent.append(entry)
    if (folder) {
      const children = document.createElement('div')
      children.className = 'sd-children'
      children.hidden = !opened
      entry.append(children)
      folders.set(p+'/',children)
    }
  }
  const searchBox = treeBox.querySelector('.sd-search input'), countEl = treeBox.querySelector('.sd-tree-head small')
  function lowOf(p) {
    const src = files[p]
    let c = lowCache.get(p)
    if (!c || c.src !== src) lowCache.set(p,c = {src,low:body(src).toLowerCase(),text:body(src)})
    return c
  }
  function snippet(p) {
    const {low,text} = lowOf(p)
    const shown = low.length === text.length ? text : low
    let at = -1, len = 0
    for (const w of terms) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) { at = i; len = w.length } }
    if (at < 0) return ''
    const from = Math.max(0,at-18), to = Math.min(shown.length,at+len+44)
    return (from ? '…' : '') + markText(shown.slice(from,to).replace(/\s+/g,' '),terms,esc) + (to < shown.length ? '…' : '')
  }
  function runSearch(q) {
    terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) { hits = null; assetHits = []; return }
    hits = new Map()
    for (const p of list) {
      const o = ownerOf(p)
      const head = [filename(p),base(p),p,o?.code,o?.title].filter(Boolean).join('\n').toLowerCase()
      const low = exists(p) ? lowOf(p).low : ''
      let ok = true, inBody = false
      for (const w of terms) {
        const inLow = low.includes(w)
        if (inLow) inBody = true
        else if (!head.includes(w)) { ok = false; break }
      }
      if (ok) hits.set(p,{snip:inBody ? snippet(p) : ''})
    }
    assetHits = assetsCache.filter(a => terms.every(w => `${a.rel}\n${a.owner?.code || ''}`.toLowerCase().includes(w)))
  }
  const hitButtons = () => [...tree.querySelectorAll('.sd-item[data-file],.sd-item[data-sres]')]
  function setActive(i, scroll = true) {
    const all = hitButtons()
    for (const r of tree.querySelectorAll('.sd-row[data-active]')) { r.removeAttribute('data-active'); r.firstElementChild.removeAttribute('aria-selected') }
    if (!hits || !all.length) { lastActive = ''; return }
    const b = all[Math.max(0,Math.min(all.length-1,i))]
    b.parentElement.dataset.active = '1'
    b.setAttribute('aria-selected','true')
    lastActive = b.dataset.file || ''
    if (scroll) b.scrollIntoView({block:'nearest'})
  }
  function applySearch(keepActive) {
    runSearch(searchBox.value)
    buildTree()
    countEl.textContent = hits ? `命中 ${hits.size+assetHits.length} / ${paths.size}` : `${paths.size} 项`
    const all = hitButtons()
    const keep = keepActive ? all.findIndex(b => b.dataset.file === lastActive) : -1
    setActive(keep >= 0 ? keep : 0,!!hits)
    if (!hits) { const current = tree.querySelector('[aria-current]'); if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2 }
    else if (keep < 0) tree.scrollTop = 0
  }
  afterAssets = found => { assetsCache = found; if (hits) applySearch(true) }
  let searchTimer
  const sync = () => { lastQuery = searchBox.value.trim(); applySearch(false) }
  searchBox.value = lastQuery
  searchBox.oninput = () => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(sync,80)
  }
  const flushSearch = () => { if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; sync() } }
  const openActive = () => {
    const b = hitButtons().find(x => x.parentElement.dataset.active)
    if (!b) return
    if (b.dataset.sres) return assetDialog(ctx,b.dataset.sres,b.dataset.sres.slice(b.dataset.sres.lastIndexOf('/')+1))
    if (b.dataset.file === path) return
    refocus = true
    ctx.go(page,ownerOf(b.dataset.file)?.code || ctx.code,b.dataset.file)
  }
  searchBox.onkeydown = e => {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      flushSearch()
      const all = hitButtons()
      const at = all.findIndex(b => b.parentElement.dataset.active)
      setActive(at < 0 ? 0 : at+(e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      flushSearch()
      openActive()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      clearTimeout(searchTimer)
      searchTimer = 0
      if (searchBox.value) { searchBox.value = ''; sync() } else searchBox.blur()
    }
  }
  tree.addEventListener('mouseover',e => {
    const b = e.target.closest('.sd-item[data-file],.sd-item[data-sres]')
    if (hits && b && !b.parentElement.dataset.active) setActive(hitButtons().indexOf(b),false)
  })
  if (searchKey) document.removeEventListener('keydown',searchKey)
  document.addEventListener('keydown',searchKey = e => {
    if (!root.isConnected) { document.removeEventListener('keydown',searchKey); return }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable
    if (((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing)) {
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      searchBox.focus()
      searchBox.select()
    }
  })
  if (lastQuery) runSearch(lastQuery)
  buildTree()
  if (hits) {
    countEl.textContent = `命中 ${hits.size+assetHits.length} / ${paths.size}`
    const all = hitButtons()
    setActive(Math.max(0,all.findIndex(b => b.dataset.file === (lastActive || path))),false)
    tree.querySelector('.sd-row[data-active]')?.scrollIntoView({block:'nearest'})
  }
  if (refocus) { refocus = false; setTimeout(() => searchBox.focus(),0) }
  treeBox.querySelector('.sd-sort select').onchange = e => {
    treeSort = e.target.value
    buildTree()
    if (hits) setActive(0,false)
    const current = tree.querySelector('[aria-current]')
    if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
  }

  // 静态资源已移到右侧栏「静态资源」页签（mountAssets）

  let flushHook = () => Promise.resolve(true)
  let editHook = null, docClick = null
  const pOwner = path ? ownerOf(path) : null
  const ownerFirst = list => list.find(o => OWNER_TYPES.includes(o?.type))
  // 当前所属对象：概览对象 > 当前文档所属对象 > 选中的对象（项目知识页取当前项目）
  const curOwner = ownerFirst([overviewObj,pOwner,selected]) || (knowledge ? project : null)
  const docDirOf = o => o.type === 'project' ? dir(o.path)+'spec/' : dir(o.path)
  const projectOfOwner = o => o.type === 'project' ? o : projects.find(x => x.code === o.projectIds?.[0])
  const byParent = new Map()
  for (const x of items) if (x.parent) byParent.set(x.parent,[...(byParent.get(x.parent) || []),x])
  const arsUnder = x => x.type === 'ar' ? [x] : (byParent.get(x.code) || []).flatMap(arsUnder)
  const projectsOf = x => x.type === 'ar' || x.type === 'issue' ? x.projectIds || [] : [...new Set(arsUnder(x).flatMap(a => a.projectIds || []))]

  /* ───── 新建文档 ───── */
  async function createDoc(o, key, titleText, beforeGo) {
    const p = docDirOf(o)+key+'.md'
    if (!exists(p)) {
      const pr = projectOfOwner(o)
      const tpl = [pr && dir(pr.path)+'templates/'+key+'.md', globalTemplates+key+'.md'].find(x => x && exists(x))
      await ctx.save({op:'doc',path:p,text:tpl ? body(files[tpl]) : `# ${o.title} · ${titleText}\n`},{render:false})
    }
    pendingEdit = p
    beforeGo?.()
    ctx.go('docs',o.code,p)
  }
  const keyOk = name => /^[\p{L}\p{N}_-]{1,100}$/u.test(name) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name)
  function newDocDialog(o, opener) {
    const ddir = docDirOf(o), kindList = kinds[o.type] || []
    const d = document.createElement('dialog')
    d.className = 'sd-n-dialog'
    d.setAttribute('aria-label',`新建文档 · ${o.code}`)
    d.innerHTML = `<header><strong>${icon('plus')}新建文档<small>${esc(types[o.type])} · ${esc(o.code)} ${esc(o.title)}</small></strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header>
      <div class="sd-n-body"><div class="sd-n-list" role="group" aria-label="文档类型">${kindList.map(k => `<button type="button" class="sd-n-kind" data-key="${esc(k.key)}" data-title="${esc(k.title)}"><span class="sd-n-t">${esc(k.title)}${exists(ddir+k.key+'.md') ? '<em>已有</em>' : ''}</span><small>${esc(k.desc || '')}</small><code>${esc(k.key)}.md</code></button>`).join('') || '<div class="sd-empty">该对象暂无预置文档类型</div>'}</div>
      <form class="sd-n-custom"><label for="sd-n-name"><b>自定义文档</b><small>名称限字母、数字、中文、_ 和 -（不含 / 与点），保存为「名称.md」</small></label>
      <div class="sd-n-input"><input id="sd-n-name" name="name" maxlength="100" autocomplete="off" spellcheck="false" placeholder="例如 接口约定"><button type="submit" class="sd-main">创建</button></div><div class="sd-n-err" role="alert"></div></form></div>`
    const err = d.querySelector('.sd-n-err')
    const run = async (key, titleText) => {
      d.inert = true
      try { await createDoc(o,key,titleText,() => d.close()) }
      catch (e) { d.inert = false; err.textContent = e.message; ctx.toast(e.message) }
    }
    d.onclick = e => {
      if (e.target === d || e.target.closest('[data-close]')) return d.close()
      const kind = e.target.closest('.sd-n-kind')
      if (kind) run(kind.dataset.key,kind.dataset.title)
    }
    d.querySelector('form').onsubmit = e => {
      e.preventDefault()
      const name = d.querySelector('input').value.trim()
      if (!keyOk(name)) { err.textContent = '名称只能包含字母、数字、中文、下划线和短横线，不含 / 与点，最长 100 字'; d.querySelector('input').focus(); return }
      err.textContent = ''
      run(name,name)
    }
    d.onclose = () => { d.remove(); if (opener?.isConnected) opener.focus({preventScroll:true}) }
    document.body.append(d)
    d.showModal()
    ;(d.querySelector('.sd-n-kind') || d.querySelector('input')).focus()
  }
  const newButton = treeBox.querySelector('[data-new]')
  if (newButton) {
    const o = docsPage ? ownerFirst([overviewObj,pOwner,selected]) : null
    newButton.disabled = !s.writable || !o
    newButton.title = !s.writable ? '当前分支只读，无法新建' : o ? `在 ${o.code} 下新建文档` : '请先在目录中选择项目、AR 或问题单'
    newButton.onclick = () => o && newDocDialog(o,newButton)
  }

  /* ───── 右侧栏：工作流 / 静态资源 页签 ───── */
  if (!templates) {
    const subjectKinds = ['project','ir','sr','ar','issue']
    let subject = overviewObj || (subjectKinds.includes(pOwner?.type) ? pOwner : subjectKinds.includes(selected?.type) ? selected : project)
    const code = subject?.code
    const stateMap = o => o?.type === 'issue' ? new Map([...states].map(([k,v]) => [k === 'paused' ? 'suspended' : k,v])) : states
    const flowsHtml = () => {
    const ranked = recommend(s.workflows || [], subject, path ? filename(path) : '', path || '')
    const topId = ranked[0]?.score ? ranked[0].w.id : ''
    const flowHtml = ({w,why}) => `<div class="sd-flow${why.length ? ' rec' : ''}${w.id === topId ? ' top' : ''}"><button type="button" class="sd-flow-main" data-wf="${esc(w.id)}" title="复制 /sf ${esc(w.id)} ${esc(code || '')} 指令" ${code ? '' : 'disabled'}><span class="sd-flow-t">${esc(w.title)}${w.id === topId ? '<i>首选</i>' : ''}</span><small>${esc(w.stage)} · ${esc(w.id)}</small>${why.length ? `<span class="sd-why">${why.map(x => `<em>${esc(x)}</em>`).join('')}</span>` : ''}</button><button type="button" class="sd-flow-run" data-wfrun="${esc(w.id)}" title="在 OpenBitFun 执行" aria-label="在 OpenBitFun 执行：${esc(w.title)}" ${code ? '' : 'disabled'}>执行</button></div>`
    const recs = ranked.filter(r => r.why.length), others = ranked.filter(r => !r.why.length)
    return `${recs.length ? `<div class="sd-flows-h">推荐</div>${recs.map(flowHtml).join('')}<div class="sd-flows-h">全部工作流</div>` : ''}${others.map(flowHtml).join('') || (ranked.length ? '' : '<div class="sd-empty">暂无可用工作流</div>')}`
    }
    const stateTag = st => st && stateMap(subject).has(st) ? `<span class="en-tag" data-status="${esc(st)}">${esc(stateMap(subject).get(st))}</span>` : '<span class="en-tag">未设置</span>'
    let status = subject?.status
    const stateOptions = [...stateMap(subject).entries()]
    if (status && !stateMap(subject).has(status)) stateOptions.push([status,`${status}（历史值）`])
    // 面包屑：项目 › IR › SR › AR（问题单：项目 › 问题单）
    const chainOf = o => {
      const out = []
      for (let x = o, n = 0; x && n < 4; x = ['ir','sr','ar'].includes(x.type) && x.parent ? byCode.get(x.parent) : null, n++) out.unshift(x)
      if (o.type === 'ar' || o.type === 'issue') {
        const pr = (o.projectIds || []).includes(project?.code) ? project : byCode.get(o.projectIds?.[0])
        if (pr) out.unshift(pr)
      }
      return out
    }
    const crumbsHtml = o => `<nav class="sd-crumbs" aria-label="所属层级">${chainOf(o).map((x,i,a) => i === a.length-1
      ? `<b aria-current="location" title="${esc(types[x.type])} ${esc(x.code)} ${esc(x.title)}">${x.type === 'issue' ? '问题单 · ' : ''}${esc(x.code)}</b>`
      : `<button type="button" class="sd-crumb" data-crumb="${esc(x.code)}" title="${esc(types[x.type])} ${esc(x.code)} ${esc(x.title)}" aria-label="查看${esc(types[x.type])} ${esc(x.code)}">${esc(x.code)}</button>`).join('<i aria-hidden="true">›</i>')}</nav>`
    const tab = localStorage.getItem(TAB_KEY) === 'assets' ? 'assets' : 'flow'
    const side = document.createElement('aside')
    side.className = 'sd-side'
    side.setAttribute('aria-label','工作流与静态资源')
    const tabBtn = (id,label) => `<button type="button" role="tab" id="sd-tab-${id}" data-tab="${id}" aria-controls="sd-pane-${id}" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}">${label}</button>`
    side.innerHTML = `<div class="sd-side-head"><div class="sd-tabs" role="tablist" aria-label="右侧栏">${tabBtn('flow','工作流')}${tabBtn('assets','静态资源')}</div><button type="button" class="sd-icon" data-side="toggle" aria-expanded="${root.dataset.side !== 'off'}" title="折叠或展开右侧栏" aria-label="折叠或展开右侧栏">${icon('arrow')}</button></div>
      <div class="sd-side-body" id="sd-pane-flow" role="tabpanel" aria-labelledby="sd-tab-flow" data-pane="flow" ${tab === 'flow' ? '' : 'hidden'}><div class="sd-subject">${subject ? `${crumbsHtml(subject)}<small>${types[subject.type]}</small><span><b>${esc(subject.code)}</b> ${esc(subject.title)}</span>` : '<small>暂无当前需求或项目</small>'}</div>
      ${subject ? `<label class="sd-state"><span>状态<span class="sd-st-tag">${stateTag(status)}</span></span><select data-side="state" aria-label="修改${esc(subject.code)}状态" ${s.writable ? '' : 'disabled'}>${status ? '' : '<option value="" selected disabled>未设置</option>'}${stateOptions.map(([id,text]) => `<option value="${esc(id)}" ${id === status ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>${s.writable ? '' : '<small>当前分支只读，无法修改状态</small>'}</label>` : ''}
      <div class="sd-flows">${flowsHtml()}</div>
      <div class="sd-bridge" role="status"></div></div>
      <div class="sd-side-body sd-assets-pane" id="sd-pane-assets" role="tabpanel" aria-labelledby="sd-tab-assets" data-pane="assets" ${tab === 'assets' ? '' : 'hidden'}></div>`
    root.append(side)
    const assetsApi = mountAssets(ctx,side.querySelector('[data-pane=assets]'),{
      project, current: curOwner, getDocPath: () => path || '', onData: found => afterAssets(found)
    })
    const selectTab = (id, focus) => {
      localStorage.setItem(TAB_KEY,id)
      for (const b of side.querySelectorAll('[role=tab]')) {
        const on = b.dataset.tab === id
        b.setAttribute('aria-selected',String(on))
        b.tabIndex = on ? 0 : -1
        if (on && focus) b.focus()
      }
      for (const pane of side.querySelectorAll('[data-pane]')) pane.hidden = pane.dataset.pane !== id
      if (id === 'assets') assetsApi.reload()
    }
    side.querySelector('[role=tablist]').onkeydown = e => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return
      e.preventDefault()
      selectTab(e.key === 'ArrowLeft' || e.key === 'Home' ? 'flow' : 'assets',true)
    }
    const bridgeBox = side.querySelector('.sd-bridge')
    const paintBridge = async () => {
      let on = '0', text = 'OpenBitFun 状态不可用，可点击复制'
      try {
        const b = await ctx.api('bridgeStatus')
        on = b?.connected ? '1' : '0'
        text = b?.connected ? `OpenBitFun 已连接 · 队列 ${b.pending ?? 0}` : 'OpenBitFun 小应用未连接，可点击复制'
      } catch {}
      if (!bridgeBox.isConnected) return
      bridgeBox.dataset.on = on
      bridgeBox.textContent = text
    }
    paintBridge()
    const poll = setInterval(() => bridgeBox.isConnected ? paintBridge() : clearInterval(poll),10000)
    side.onclick = async e => {
      const btn = e.target.closest('button')
      if (!btn) return
      try {
        if (btn.dataset.tab) return selectTab(btn.dataset.tab)
        if (btn.dataset.crumb) return ctx.go('docs',btn.dataset.crumb)
        if (btn.dataset.side === 'toggle') {
          const off = root.dataset.side !== 'off'
          if (off) { root.dataset.side = 'off'; localStorage.setItem(SIDE_KEY,'1') } else { delete root.dataset.side; localStorage.removeItem(SIDE_KEY) }
          btn.setAttribute('aria-expanded',String(!off))
          return
        }
        const w = (s.workflows || []).find(x => x.id === (btn.dataset.wf || btn.dataset.wfrun))
        if (!w || !code) return
        if (btn.dataset.wf) return await ctx.copy(buildCommand(w,code,s,null))
        btn.disabled = true
        try { await sendBridge(ctx,w,code,subject); paintBridge() } finally { btn.disabled = false }
      } catch (err) { ctx.toast(err.message) }
    }
    const paintSide = () => {
      const tag = side.querySelector('.sd-st-tag')
      if (tag) tag.innerHTML = stateTag(status)
      side.querySelector('.sd-flows').innerHTML = flowsHtml()
      for (const small of tree.querySelectorAll(`small[data-oc="${CSS.escape(subject.code)}"]`)) small.textContent = ownerDetail(subject)
    }
    const stateSelect = side.querySelector('select[data-side=state]')
    if (stateSelect) stateSelect.onchange = async () => {
      const value = stateSelect.value
      if (!s.writable) { stateSelect.value = status || ''; return ctx.toast('当前分支只读，无法修改状态') }
      const prev = status
      try {
        flushHook().catch(() => {})
        const item = ctx.s.items.find(x => x.code === subject.code) || subject
        await ctx.save({op:'upsert',item:{...item,status:value}},{render:false})
        status = value
        subject = {...item,status:value}
        paintSide()
        ctx.toast(`${subject.code} 状态已改为「${stateMap(subject).get(value) || value}」`)
      } catch (err) {
        ctx.toast(err.message)
        status = prev
        if (stateSelect.isConnected) stateSelect.value = status || ''
      }
    }
  }

  /* ───── 目录交互（文档 / 概览两种模式共用） ───── */
  tree.onclick = e => {
    const btn = e.target.closest('button')
    if (btn?.hasAttribute('aria-expanded')) {
      const children = btn.parentElement.nextElementSibling
      const folder = btn.dataset.folder
      const node = docsPage && folder != null ? owners.get(folder+'/') : null
      if (node && overviewObj?.code !== node.code) {
        // 点击对象节点：展开并切换到该对象概览
        folds.set(folder,true)
        ctx.go(page,node.code)
        return
      }
      children.hidden = !children.hidden
      btn.setAttribute('aria-expanded',!children.hidden)
      if (folder != null && !hits) folds.set(folder,!children.hidden)
    } else if (btn?.dataset.sres) {
      assetDialog(ctx,btn.dataset.sres,btn.dataset.sres.slice(btn.dataset.sres.lastIndexOf('/')+1))
    } else if (btn?.dataset.file && btn.dataset.file !== path) {
      const file = btn.dataset.file
      ctx.go(page,ownerOf(file)?.code || ctx.code,file)
    }
  }
  tree.ondblclick = e => {
    const file = e.target.closest('button')?.dataset.file
    if (!file) return
    if (file === path) editHook?.()
    else { pendingEdit = file; ctx.go(page,ownerOf(file)?.code || ctx.code,file) }
  }
  if (picker) root.querySelector('select').onchange = e => {
    const code = e.target.value
    if (ctx.go(page,code,`projects/${code}/spec/index.md`) === false) e.target.value = project.code
  }
  root.onclick = async e => {
    const chip = e.target.closest('a.sd-chip')
    if (chip) {
      e.preventDefault()
      if (chip.closest('[contenteditable=true]')) return
      let href = chip.getAttribute('href') || ''
      try { href = decodeURIComponent(href) } catch {}
      const target = ed.resolveAsset(href,path)
      if (target) assetDialog(ctx,target,target.slice(target.lastIndexOf('/')+1))
      return
    }
    const btn = e.target.closest('button')
    if (!btn) return
    try {
      if (btn.dataset.copy) return await ctx.copy(absolute(btn.dataset.copy))
      await docClick?.(btn)
    } catch (err) { ctx.toast(err.message) }
  }

  /* ───── 对象概览页 ───── */
  const fmtTime = t => { const d = new Date(t); return `${d.toLocaleDateString('sv')} ${d.toTimeString().slice(0,5)}` }
  const summary = text => {
    const out = []
    let fence = false
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      if (/^(```|~~~)/.test(line)) { fence = !fence; continue }
      if (fence || !line || /^\|?[\s:|-]+\|?$/.test(line) || /^<!--/.test(line)) continue
      out.push(line.replace(/^(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s*)?|\d+\.\s+)/,'').replace(/[`*_]|!?\[([^\]]*)\]\([^)]*\)/g,'$1'))
      if (out.length >= 4) break
    }
    const joined = out.join(' · ')
    return joined.length > 150 ? joined.slice(0,150)+'…' : joined
  }
  function renderOverview(o) {
    const map = o.type === 'issue' ? new Map([...states].map(([k,v]) => [k === 'paused' ? 'suspended' : k,v])) : states
    const tag = st => st && map.has(st) ? `<span class="en-tag" data-status="${esc(st)}">${esc(map.get(st))}</span>` : '<span class="en-tag">未设置</span>'
    const prj = projectsOf(o)
    const isDoc = OWNER_TYPES.includes(o.type)
    const ddir = isDoc ? docDirOf(o) : ''
    const reqRow = x => {
      const ps = projectsOf(x), n = x.type === 'ar' || x.type === 'issue' ? 0 : (byParent.get(x.code) || []).length
      return `<button type="button" class="sd-nr" data-ov="${esc(x.code)}" title="${esc(types[x.type])} ${esc(x.code)} · ${esc(x.title)}"><span class="sd-nr-c">${esc(x.code)}</span><span class="sd-nr-t">${esc(x.title)}</span>${tag(x.status)}${n ? `<small>${n} 个下级</small>` : ''}${ps.length ? `<span class="sd-nr-p" title="关联项目">${ps.map(c => `<i>${esc(c)}</i>`).join('')}</span>` : ''}</button>`
    }
    const section = (title, html, extra = '') => `<section class="sd-ov-sec"><h3>${title}${extra}</h3>${html}</section>`
    const card = (p, title, desc, badge = '') => {
      const has = exists(p)
      const t = has ? timeOf(files[p],'updatedAt') || timeOf(files[p],'createdAt') : 0
      const sum = has ? summary(body(files[p])) : ''
      const act = has ? '编辑' : '创建'
      return `<article class="sd-card" data-card="${esc(p)}" data-has="${has}"><button type="button" class="sd-card-main" data-open="${esc(p)}" aria-label="打开${esc(title)}${has ? '' : '（未创建）'}" title="${esc(p)}"><span class="sd-card-t">${icon('file')}<b>${esc(title)}</b>${badge}${has ? '' : '<em class="sd-miss">未创建</em>'}</span><span class="sd-card-time">${has ? (t ? '更新于 '+fmtTime(t) : '已创建') : '尚未创建'}</span><span class="sd-card-sum">${esc(has ? sum || '（正文为空）' : desc || '')}</span></button><div class="sd-card-act"><button type="button" data-cardedit="${esc(p)}" aria-label="${act}${esc(title)}" ${s.writable ? '' : 'disabled'}>${act}</button></div></article>`
    }
    let main = ''
    if (isDoc) {
      const kindList = kinds[o.type] || []
      const made = kindList.filter(k => exists(ddir+k.key+'.md')).length
      main += section('核心文档',`<div class="sd-cards">${kindList.map(k => card(ddir+k.key+'.md',k.title,k.desc)).join('')}</div>`,`<small>${made} / ${kindList.length} 已创建</small>`)
      const own = new Set(kindList.map(k => k.key+'.md'))
      const others = Object.keys(files).filter(p => p.startsWith(ddir) && !p.slice(ddir.length).includes('/') && /\.md$/i.test(p) && !own.has(base(p))).sort()
      if (others.length) main += section('历史 / 自定义文档',`<div class="sd-cards">${others.map(p => {
        const key = legacyKey(p), old = Object.hasOwn(legacy,key)
        return card(p,Object.hasOwn(names,key) ? names[key] : key,'',`<em class="sd-badge">${old ? '历史' : '自定义'}</em>`)
      }).join('')}</div>`,`<small>${others.length} 篇</small>`)
    } else {
      const kids = byParent.get(o.code) || []
      main += section(o.type === 'ir' ? '系统需求（SR）' : '分配需求（AR）',kids.length ? `<div class="sd-nlist">${kids.map(reqRow).join('')}</div>` : '<div class="sd-empty">暂无下级需求</div>',`<small>${kids.length} 项</small>`)
    }
    if (o.type === 'project') {
      const ars = items.filter(x => x.type === 'ar' && x.projectIds?.includes(o.code))
      const issues = items.filter(x => x.type === 'issue' && x.projectIds?.includes(o.code))
      main += section('关联 AR',ars.length ? `<div class="sd-nlist">${ars.map(reqRow).join('')}</div>` : '<div class="sd-empty">暂无关联 AR</div>',`<small>${ars.length} 项</small>`)
      main += section('关联问题单',issues.length ? `<div class="sd-nlist">${issues.map(reqRow).join('')}</div>` : '<div class="sd-empty">暂无关联问题单</div>',`<small>${issues.length} 项</small>`)
    }
    panel.innerHTML = `<div class="sd-head"><div class="sd-location"><h2>${esc(o.title)}</h2><div class="sd-meta">${esc(types[o.type])} · <b>${esc(o.code)}</b> ${tag(o.status)}${o.type !== 'project' && prj.length ? `<span class="sd-nr-p" title="关联项目">${prj.map(c => `<i>${esc(c)}</i>`).join('')}</span>` : ''}</div></div><div class="sd-actions">${isDoc ? `<button type="button" class="sd-main" data-new aria-label="新建文档" ${s.writable ? '' : 'disabled'}>${icon('plus')}新建文档</button>` : ''}</div></div><div class="sd-content sd-ov">${main}</div>`
    const open = (p, edit) => { if (edit) pendingEdit = p; ctx.go('docs',o.code,p) }
    const fromKind = p => {
      const key = base(p).replace(/\.md$/i,'')
      return [key,Object.hasOwn(names,key) ? names[key] : key]
    }
    panel.onclick = e => {
      const btn = e.target.closest('button')
      if (!btn) return
      if (btn.dataset.new != null) return newDocDialog(o,btn)
      if (btn.dataset.ov) return ctx.go('docs',btn.dataset.ov)
      const p = btn.dataset.open || btn.dataset.cardedit
      if (!p) return
      const has = exists(p)
      if (btn.dataset.cardedit || (e.detail >= 2 && has)) {
        if (has) return open(p,true)
        const [key,t] = fromKind(p)
        return createDoc(o,key,t).catch(err => ctx.toast(err.message))
      }
      open(p,false)
    }
    panel.ondblclick = e => {
      const p = e.target.closest('.sd-card')?.dataset.card
      if (!p || !s.writable) return
      if (exists(p)) return open(p,true)
      const [key,t] = fromKind(p)
      createDoc(o,key,t).catch(err => ctx.toast(err.message))
    }
  }

  if (overviewObj) {
    renderOverview(overviewObj)
    const current = tree.querySelector('[aria-current]')
    if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
    return
  }
  if (!path) {
    tree.textContent = '暂无文件'
    panel.innerHTML = `<div class="sd-empty">${knowledge ? '请先创建项目，再维护项目知识。' : '创建项目或分配需求后，可在这里查看文档。'}</div>`
    return
  }
  const owner = ownerOf(path)
  const local = owner?.type === 'project' ? owner : projects.find(x => x.code === owner?.projectIds?.[0])
  const tpl = [local && dir(local.path)+'templates/'+base(path), globalTemplates+base(path)].find(p => p && p !== path && exists(p))
  let created = exists(path)
  const initial = body(created ? files[path] : tpl ? files[tpl] : '')
  const managed = !created || files[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1')
  const writable = s.writable && managed && path.endsWith('.md') && (templates || ['ar','issue'].includes(owner?.type) || (local && dir(path) === dir(local.path)+'spec/'))
  const caption = [owner?.title,filename(path)].filter(Boolean).join(' / ')
  const tool = (id,label,key = '',cls = '') => `<button type="button" data-action="${id}" class="${cls}">${key ? icon(key) : ''}${label}</button>`
  panel.innerHTML = `<div class="sd-head"><div class="sd-location"><h2>${esc(caption)}</h2><div class="sd-path">${esc(path)}</div></div>${copy(path,filename(path))}<div class="sd-actions"></div></div><div class="sd-content"></div>`
  const actions = panel.querySelector('.sd-actions'), content = panel.lastElementChild
  let draft, saving = null, dirty = false, discard = false, timer, shown = initial, lastText = initial
  function view() {
    draft = null
    dirty = false
    actions.innerHTML = (['ar','project'].includes(owner?.type) ? tool('skills','技能') : '') +
      ((s.workflows || []).length ? `<span style="position:relative;display:inline-flex"><button type="button" data-action="cmd">复制指令</button></span>` : '') +
      (writable ? tool('edit',created?'编辑':'创建','edit','sd-main') : `<small>${managed ? '只读' : '非受管文档 · 只读'}</small>`)
    const hint = !created && tpl ? `模板预览 · ${tpl}` : templates ? '项目模板优先于全局同名模板' : ''
    content.innerHTML = `${hint ? `<div class="sd-hint">${esc(hint)}</div>` : ''}<article class="sd-md"></article>`
    if (shown) markdown(content.lastElementChild,shown,esc,false,{docPath:path,api:ctx.api})
    else content.lastElementChild.innerHTML = `<div class="sd-empty">${created ? '正文为空' : writable ? '尚未创建，点击「创建」开始编写。' : '尚未创建'}</div>`
  }
  const stamp = () => new Date().toTimeString().slice(0,8)
  function setStatus(kind, msg = '') {
    const box = actions.querySelector('.sd-st')
    if (!box) return
    box.dataset.state = kind
    if (kind === 'error') {
      box.innerHTML = `<button type="button" data-action="retry" title="${esc(msg)}">保存失败（点击重试）</button>`
      return
    }
    box.textContent = kind === 'dirty' ? '未保存…' : kind === 'saving' ? '保存中…' : kind === 'saved' ? `已保存 ${stamp()}` : created ? '编辑中' : '新建中'
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => flush().catch(() => {}),1200)
  }
  function flush(force = false) {
    clearTimeout(timer)
    if (!draft || !writable) return Promise.resolve(true)
    if (saving) return saving.then(() => flush(force))
    if (!dirty && !force) return Promise.resolve(true)
    let text
    try { text = draft.read() } catch (err) { setStatus('error',err.message); ctx.toast(err.message); return Promise.resolve(false) }
    if (!force && text === lastText) { dirty = false; setStatus('saved'); return Promise.resolve(true) }
    setStatus('saving')
    return saving = (async () => {
      try {
        await ctx.save({op:'doc',path,text},{render:false})
        lastText = shown = text
        created = true
        if (draft && root.isConnected) {
          try { dirty = draft.read() !== text } catch { dirty = true }
          setStatus(dirty ? 'dirty' : 'saved')
          if (dirty) schedule()
        } else dirty = false
        return true
      } catch (err) {
        dirty = true
        if (root.isConnected) { setStatus('error',err.message); ctx.toast(`保存失败：${err.message}`) }
        return false
      } finally { saving = null }
    })()
  }
  flushHook = flush
  function leave() {
    if (!draft || discard || (!saving && !dirty)) return true
    return flush().then(ok => ok || (discard = confirm('自动保存失败，当前修改尚未保存，确定放弃并离开？')))
  }
  function edit() {
    if (draft) return
    actions.innerHTML = `<span class="sd-st" role="status"></span>` +
      (tpl ? tool('apply','套用模板','template') : '') + tool('done','完成') + tool('save','保存','save','sd-main')
    if (tpl) actions.querySelector('[data-action=apply]').title = tpl
    actions.lastElementChild.title = '立即保存 (Ctrl+S)'
    lastText = shown
    dirty = false
    const scope = (local || project)?.code
    draft = editor(content,shown,ctx,() => { dirty = true; setStatus('dirty'); schedule() },
      {assets: async () => {
        try { return flatAssets(await fetchGroups(ctx,scope)) }
        catch { return [] }
      }, docPath: path})
    setStatus('idle')
    ctx.setGuard(leave)
    focusEditor()
  }
  const focusEditor = () => content.querySelector('[contenteditable=true],textarea:not([hidden])')?.focus({preventScroll:true})
  content.addEventListener('focusout',e => {
    if (draft && !content.contains(e.relatedTarget) && actions.querySelector('.sd-st')?.dataset.state !== 'error') flush().catch(() => {})
  })
  async function done() {
    if (!(await flush())) {
      if (!confirm('保存失败，当前修改尚未保存，确定放弃并退出编辑？')) return
      discard = true
    }
    clearTimeout(timer)
    ctx.setGuard(null)
    view()
    actions.lastElementChild.focus()
  }
  document.addEventListener('visibilitychange',function hide() {
    if (!root.isConnected) return document.removeEventListener('visibilitychange',hide)
    if (document.hidden && draft && dirty) flush().catch(() => {})
  })
  editHook = () => { if (writable && !draft) edit() }
  docClick = async btn => {
    {
      switch (btn.dataset.action) {
        case 'skills': return ctx.go('skills',owner.code)
        case 'cmd': {
          const host = btn.parentElement
          if (host.querySelector('.sd-cmdmenu')) { host.querySelector('.sd-cmdmenu').remove(); return }
          const menu = document.createElement('div')
          menu.className = 'sd-cmdmenu'
          menu.setAttribute('role','menu')
          menu.style.cssText = 'position:absolute;top:calc(100% + 4px);right:0;z-index:30;min-width:220px;padding:4px;display:flex;flex-direction:column;gap:2px;background:var(--surface,#fff);border:1px solid var(--line,#e3e8f4);border-radius:8px;box-shadow:var(--shadow,0 5px 16px #20376220)'
          for (const w of s.workflows || []) {
            const item = document.createElement('button')
            item.type = 'button'
            item.setAttribute('role','menuitem')
            item.style.cssText = 'text-align:left;white-space:nowrap'
            item.innerHTML = `<small>${esc(w.stage)} · ${esc(w.id)}</small>${esc(w.title)}`
            item.onclick = async ev => {
              ev.stopPropagation()
              menu.remove()
              try {
                await ctx.copy(buildCommand(w, owner?.code || '<编号>', s, null))
                ctx.toast(`已复制 /sf ${w.id} ${owner?.code || '<编号>'} 指令`)
              } catch (err) { ctx.toast(err.message) }
            }
            menu.append(item)
          }
          host.append(menu)
          const closer = ev => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click',closer) } }
          setTimeout(()=>document.addEventListener('click',closer))
          return
        }
        case 'edit': return edit()
        case 'done': return await done()
        case 'retry': case 'save': {
          if (!(await flush(btn.dataset.action === 'save' && !created))) return
          ctx.toast('已保存')
          return
        }
        case 'apply':
          if (confirm(`用 ${tpl} 替换当前正文？保存后生效。`)) draft.replace(body(files[tpl]))
      }
    }
  }
  // 正文任意处双击进入编辑（链接与资源芯片除外）
  content.addEventListener('dblclick',e => {
    if (draft || e.target.closest('a,button,[contenteditable=true]')) return
    if (!e.target.closest('.sd-md,.sd-empty')) return
    if (!writable) return ctx.toast(!s.writable ? '当前分支只读，无法编辑' : managed ? '该文档为只读' : '非受管文档，只读')
    window.getSelection()?.removeAllRanges()
    edit()
  })
  root.onkeydown = e => {
    if (!draft || e.isComposing) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      flush(!created).then(ok => ok && ctx.toast('已保存')).catch(err => ctx.toast(err.message))
    } else if (e.key === 'Escape') done()
  }
  view()
  // 导航后 main.mjs 的 go() 会把焦点移到视图容器，所以进入编辑后延后再聚焦一次
  if (pendingEdit === path) { pendingEdit = null; if (writable) { edit(); setTimeout(() => draft && root.isConnected && !root.contains(document.activeElement) && focusEditor(),0) } }
  pendingEdit = null
  const current = tree.querySelector('[aria-current]')
  if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
}
