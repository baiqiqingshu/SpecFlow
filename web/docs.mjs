import {editor, icon, markdown} from './editor.mjs'
import * as ed from './editor.mjs'
import {buildCommand} from './main.mjs'
import {states} from './entities.mjs'
import {confirmDialog, promptDialog} from './ui.mjs'

const folds = new Map()
let pendingEdit = null
let tplQuery = '', activeDoc = null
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

// 问题单六段文档 → 相关工作流（按处理顺序）。第一篇未填写的文档即「下一步」，其工作流优先推荐。
const ISSUE_STEPS = [
  ['phenomenon', ['reconcile','test']], ['cause', ['reconcile','review']], ['solution', ['implement','review']],
  ['test-steps', ['test','cases']], ['delivery-report', ['delivery','deploy']], ['update-report', ['spec-update','cases']]
]
const ISSUE_FLOWS = ['implement','test','reconcile','delivery','spec-update']
// 问题单状态 → 处理该阶段常用的工作流（在通用状态推荐之上加分，使问题单相关流程排在前面）
const ISSUE_STATUS = {draft:['reconcile','test'], analyzing:['reconcile','review'], developing:['implement','test','review'],
  suspended:['reconcile','branch'], paused:['reconcile','branch'], done:['delivery','spec-update','deploy'], archived:['archive']}
// 与 core/model.mjs 默认模板提示句一致：原样保留的提示句不算填写；仓库自定义模板的行同样视为提示。
const ISSUE_HINTS = {
  phenomenon: ['环境、前置条件与操作步骤。', '实际出现的现象，附日志或截图。', '应当出现的行为。', '受影响的功能、用户与严重程度。'],
  cause: ['问题产生的直接与根本原因。', '日志、代码位置、复现数据。', '什么情况下会出现。'],
  solution: ['准备如何修复，备选方案与取舍。', '涉及的模块、文件与配置。', '兼容性、回归范围与回滚。'],
  'test-steps': ['环境、账号与数据。', '逐步操作。', '每步应观察到的结果。', '需要一并回归的功能。'],
  'delivery-report': ['实际做了什么，涉及仓库与版本。', '发布顺序、配置变更与负责人。', '回滚条件与步骤。', '线上或测试环境的验证结果。'],
  'update-report': ['需要或已经更新的项目 spec 及章节。', '新增、修改、删除的测试用例及编号。', '暂未同步的内容与原因。']
}
const trivialLine = /^(?:#{1,6}(?:\s.*)?|[-*+]|\d+\.|[-*+]\s*\[[ xX]?\])$/
function issueFilled(files, item, key) {
  const text = files[`${item.path ? dir(item.path) : `issues/${item.code}/`}${key}.md`]
  if (text == null) return false
  const hints = new Set(ISSUE_HINTS[key])
  const project = item.projectIds?.[0]
  for (const p of [project && `projects/${project}/templates/${key}.md`, globalTemplates+key+'.md'])
    if (p && files[p] != null) for (const l of body(files[p]).split(/\r?\n/)) if (l.trim()) hints.add(l.trim())
  return body(text).replace(/<!--[\s\S]*?-->/g,'').split(/\r?\n/).some(l => { const t = l.trim(); return t && !hints.has(t) && !trivialLine.test(t) })
}
function issueNext(files, item) {
  if (!files) return null
  for (const [key, ids] of ISSUE_STEPS) if (!issueFilled(files,item,key))
    return {key, ids, title:(kinds.issue || []).find(k => k.key === key)?.title || allKinds[key] || key}
  return null
}

// files（可选，即 s.files）：问题单据此判断六段填写情况，首个未填文档对应的工作流优先；不传则跳过该项（兼容旧调用）
export function recommend(flows, item, docName = '', path = '', files = null) {
  const hit = new Map()
  const add = (id, score, why) => {
    const h = hit.get(id) || {score:0, why:[]}
    h.score += score
    if (!h.why.includes(why)) h.why.push(why)
    hit.set(id,h)
  }
  const issue = item?.type === 'issue'
  const next = issue ? issueNext(files,item) : null
  if (next) next.ids.forEach((id,i) => add(id,14-i,`待补·${next.title}`))
  if (item?.type === 'project') projectFlows.forEach((id,i) => add(id,10-i,'项目规范'))
  else if (item && stateFlows[item.status === 'suspended' ? 'paused' : item.status]) {
    const st = item.status === 'suspended' ? 'paused' : item.status
    stateFlows[st].forEach((id,i) => add(id,10-i,`状态·${states.get(st)}`))
  }
  const rule = docFlows.find(([re]) => re.test(path))
  if (rule) rule[1].forEach((id,i) => add(id,8-i,`文档·${docName || base(path)}`))
  if (issue) {
    ;(ISSUE_STATUS[item.status] || []).forEach((id,i) => add(id,9-i,'问题单'))
    ISSUE_FLOWS.forEach(id => add(id,3,'问题单'))
  }
  return flows.map((w,i) => ({w, i, score:hit.get(w.id)?.score || 0, why:hit.get(w.id)?.why || []}))
    .sort((a,b) => b.score-a.score || a.i-b.i)
}

function docFlowsFor(s, item) {
  const all = s.workflows || []
  const routes = item?.type === 'ar' ? all.filter(w => w.stage === '组合流程') : []
  const singles = all.filter(w => w.stage !== '组合流程')
  return {routes, singles}
}

// 原生执行启用时直接打开 OpenBitFun；否则保留原来的领取流程。
export async function sendBridge(ctx, w, code, item, prompt, target = 'session') {
  if (w.stage === '组合流程' && item?.type !== 'ar') throw Error('组合流程仅适用于 AR')
  const project = item?.type === 'project' ? item.code : item?.projectIds?.[0] || ''
  const res = await ctx.api('bridgeEnqueue',{title:`${w.title} · ${code}`, prompt:prompt || buildCommand(w,code,ctx.s), workflow:w.id, code, project, target})
  if (res?.native) return ctx.toast(res.opened ? '已派发到 OpenBitFun 原生会话' : '已派发，但未能打开窗口；请在 OpenBitFun 左侧列表查看')
  if (target === 'miniapp') return ctx.toast(`已发送到 OpenBitFun 小应用，队列 ${res?.pendingMiniapp ?? res?.pending ?? '—'}`)
  claimDialog(ctx, res || {})
}

function claimDialog(ctx, res) {
  const {esc} = ctx
  const text = res.claim || '领取 SpecFlow 任务：在 SpecFlow 应用根目录运行 node cli.mjs tasks claim 获取任务并在本会话执行，完成后按说明回报'
  const dialog = document.createElement('dialog')
  dialog.className = 'sd-a-dialog sd-claim'
  dialog.setAttribute('aria-label','已加入待领取队列')
  dialog.innerHTML = `<header><strong>${icon('file')}已加入待领取队列${res.duplicate ? '（任务已存在）' : ''}</strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header>
    <div class="sd-a-body"><p>请到想执行的 OpenBitFun 会话（<b>小舟</b>或某个<b>项目会话</b>）发送：<b>领取 SpecFlow 任务</b>。该会话的 Agent 会运行 CLI 领取并在本会话执行、回报。</p>
      <pre>${esc(text)}</pre>
      <p class="sd-claim-meta">当前待领取 ${res.pendingSession ?? res.pending ?? '—'} 个。需已安装 sf-desktop 技能（「OpenBitFun 集成」页可一键安装）。</p>
      <div class="sd-pick-act"><button type="button" data-miniapp ${res.connected && res.id ? '' : 'hidden'} title="改由已连接的“SpecFlow 桥”小应用直接新建并启动助手会话">改用小应用（启动助手会话）</button><button type="button" class="sd-main" data-copy>复制领取指令</button></div></div>`
  dialog.onclick = async e => {
    if (e.target === dialog || e.target.closest('[data-close]')) return dialog.close()
    try {
      if (e.target.closest('[data-copy]')) await ctx.copy(text)
      else if (e.target.closest('[data-miniapp]')) {
        await ctx.api('bridgeRetarget',{id:res.id, target:'miniapp'})
        ctx.toast('已改由小应用启动助手会话执行')
        dialog.close()
      }
    } catch (err) { ctx.toast(err.message) }
  }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  dialog.querySelector('[data-copy]').focus()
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
// 文档中文名 / 模板集合 / 项目文档占位，全部由 docKinds 与 legacyDocs 派生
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
  '.specflow':'全局配置', templates:'文档模板', projects:'项目', spec:'项目文档', requirements:'需求',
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
const rasterMimes = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',ico:'image/x-icon'}
const extensionOf = name => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || ''
const isRaster = name => Object.hasOwn(rasterMimes,extensionOf(name))
const fmtSize = n => n > 1048576 ? (n/1048576).toFixed(1)+' MiB' : n > 1024 ? (n/1024).toFixed(1)+' KiB' : n+' B'

export function assetDialog(ctx, path, label = base(path), opener = document.activeElement, {viewSvg = false} = {}) {
  const {esc} = ctx
  const dialog = document.createElement('dialog')
  dialog.className = 'sd-a-dialog'
  dialog.setAttribute('aria-label',label)
  dialog.innerHTML = `<header><strong>${icon('file')}${esc(label)}</strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header><div class="sd-a-body"><div class="sd-empty" role="status">加载中…</div></div>`
  dialog.onclick = e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close() }
  dialog.onclose = () => {
    dialog.remove()
    if (opener?.isConnected) opener.focus({preventScroll:true})
  }
  document.body.append(dialog)
  dialog.showModal()
  const bodyBox = dialog.querySelector('.sd-a-body')
  ctx.api('assetRead',{path}).then(asset => {
    if (!dialog.open) return
    const name = base(path)
    const ext = extensionOf(name)
    const svg = viewSvg && ext === 'svg' && !asset.binary
    if (svg || (asset.binary && Object.hasOwn(rasterMimes,ext))) {
      bodyBox.innerHTML = `<div class="sd-a-preview"><img alt="${esc(label)}"></div><small>${esc(name)} · ${fmtSize(asset.size)}</small>`
      const img = bodyBox.querySelector('img')
      img.onerror = () => { bodyBox.innerHTML = '<div class="sd-empty" role="alert">无法显示图片：文件可能已损坏，或浏览器不支持此格式。</div>' }
      img.src = svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(asset.text)}`
        : `data:${rasterMimes[ext]};base64,${asset.base64}`
    } else if (!asset.binary) {
      bodyBox.innerHTML = `<pre>${esc(asset.text)}</pre>`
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
    if (dialog.open) bodyBox.innerHTML = `<div class="sd-empty" role="alert">无法读取资产：${esc(err.message)}</div>`
  })
  return dialog
}

export const imagePreview = ctx => (path,label,opener) => assetDialog(ctx,path,label || base(path),opener,{viewSvg:true})

/* ───────── 静态资源：数据、引用文本与右侧栏「静态资源」页签 ───────── */
const OWNER_TYPES = ['project','ar','issue']
const ownerRank = {project:0, ar:1, issue:2}
const ownerLabel = {project:'项目', ar:'AR', issue:'问题单'}
const assetsBaseOf = o => o.type === 'project' ? dir(o.path)+'spec/assets/' : dir(o.path)+'assets/'

export const IMAGE_PENDING = '图片正在上传，请稍候再试。'
const imageLimit = 8 * 1024 * 1024
const rasterTypes = new Map(Object.entries(rasterMimes).map(([ext,mime]) => [mime,ext === 'jpeg' ? 'jpg' : ext]))
rasterTypes.set('image/vnd.microsoft.icon','ico')
rasterTypes.set('image/x-ms-bmp','bmp')
const toBase64 = bytes => {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(bin)
}

// The editor uses assetRef to pick an owner-relative or repository-relative reference.
export function pasteImageFor(ctx, owner, {globalTemplate = false, beforeWrite, onSaved} = {}) {
  return async file => {
    beforeWrite?.()
    if (!ctx.s.writable) throw Error('当前分支只读，无法粘贴图片。')
    if (globalTemplate) throw Error('全局模板没有所属项目，请在项目模板或所属文档中粘贴图片。')
    if (!owner?.path || !OWNER_TYPES.includes(owner.type)) throw Error('该文档没有可保存图片的资源目录。')
    if (!file?.size) throw Error('剪贴板图片为空，请重新复制后再试。')
    if (file.size > imageLimit) throw Error('图片超过 8 MiB，请缩小后再粘贴。')
    const type = (file.type || '').split(';',1)[0].trim().toLowerCase()
    const mimeExt = rasterTypes.get(type)
    const namedExt = extensionOf(file.name || '')
    const namedMime = Object.hasOwn(rasterMimes,namedExt) && rasterMimes[namedExt]
    // Clipboard files can be unnamed or lack a MIME type. Do not accept contradictory metadata.
    if ((!mimeExt && type && type !== 'application/octet-stream') ||
        (namedExt && !namedMime) || (!namedMime && !mimeExt)) {
      throw Error('仅支持 PNG、JPEG、GIF、WebP、BMP、AVIF 或 ICO 图片。')
    }
    if (namedMime && mimeExt && namedMime !== rasterMimes[mimeExt]) throw Error('图片格式与扩展名不一致，请重新复制图片。')
    let bytes
    try { bytes = new Uint8Array(await file.arrayBuffer()) }
    catch { throw Error('无法读取剪贴板图片，请重新复制后再试。') }
    if (!bytes.length) throw Error('剪贴板图片为空，请重新复制后再试。')
    if (bytes.length > imageLimit) throw Error('图片超过 8 MiB，请缩小后再粘贴。')
    // getRandomValues is available even on non-secure local origins (unlike randomUUID).
    const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2,'0')).join('')
    const name = `image-${Date.now().toString(36)}-${id}.${namedExt || mimeExt}`
    const rel = `img/${name}`
    const path = assetsBaseOf(owner)+rel
    await ctx.mutate({op:'asset',action:'write',path,base64:toBase64(bytes)})
    // A resource-list refresh must never prevent insertion of the saved reference.
    try { Promise.resolve(onSaved?.()).catch(() => {}) } catch {}
    return {asset:{path,rel,name}}
  }
}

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
  return `${isRaster(a.name) ? '!' : ''}[${a.name}](${ref})`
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

function mountAssets(ctx, host, {project, current, getDocPath, onData, lazy = false}) {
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
    const fileRow = (a,depth) => `<div class="sd-a-row" style="--depth:${depth}"><button type="button" class="sd-item" data-afile="${esc(a.rel)}" title="预览 ${esc(a.rel)} · ${fmtSize(a.size)}">${isRaster(a.name) ? icon('image') : icon('file')}<span>${esc(a.name)}<small>${fmtSize(a.size)}</small></span></button>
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
          await mutate({action:'write',path:target,base64:toBase64(buf)})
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
      if (btn.dataset.afile) return assetDialog(ctx,g.base+rel,rel,btn)
      if (btn.dataset.aref) {
        const a = g.assets.find(x => x.rel === rel)
        if (!a) return
        const text = refText({...a,owner:g.owner},getDocPath())
        await ctx.copy(text)
        return ctx.toast(`已复制引用 ${text}`)
      }
      if (btn.dataset.aupload != null) { uploadTo = {g,sub:btn.dataset.aupload}; input.click(); return }
      if (btn.dataset.amkdir != null) {
        const name = await promptDialog({title:'新建文件夹',label:'文件夹名称（可用 / 创建多级目录）',confirmLabel:'创建'})
        const sub = name?.trim().replace(/^\/+|\/+$/g,'')
        if (!sub || !host.isConnected) return
        await mutate({action:'mkdir',path:g.base+sub})
        ctx.toast('已创建文件夹')
        return load()
      }
      if (btn.dataset.arename) {
        const isDir = dirsOf().includes(rel)
        const name = await promptDialog({title:isDir ? '重命名文件夹' : '重命名资源',label:'新名称',value:base(rel),confirmLabel:'重命名'})
        if (!name?.trim() || name === base(rel) || !host.isConnected) return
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
        const title = isDir ? '删除资源文件夹' : '删除资源'
        const message = isDir ? `将删除「${rel}」及其全部内容。此操作会提交到本地 Git。` : `将删除「${rel}」。此操作会提交到本地 Git。`
        if (!(await confirmDialog({title,message,confirmLabel:'删除',danger:true})) || !host.isConnected) return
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
  if (!lazy) load()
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
const BACK = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>'
const fmtTime = t => { const d = new Date(t); return `${d.toLocaleDateString('sv')} ${d.toTimeString().slice(0,5)}` }
const keyOk = name => /^[\p{L}\p{N}_-]{1,100}$/u.test(name) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name)

/* ───────── 对象与文档归属（需求 / 项目 / 问题单页面共用） ───────── */
// 对象所属页面：project → projects，issue → issues，其他（IR/SR/AR）→ needs
export const pageOf = item => item?.type === 'project' ? 'projects' : item?.type === 'issue' ? 'issues' : 'needs'
// 对象文档目录：项目为 spec/，AR / 问题单为对象目录；IR / SR 等没有文档目录
export const docDirOf = item => !item?.path ? '' : item.type === 'project' ? dir(item.path)+'spec/' : ['ar','issue'].includes(item.type) ? dir(item.path) : ''
let ownerCache = {items:null, map:null}
function ownersMap(s) {
  const items = s.items || []
  if (ownerCache.items !== items) ownerCache = {items, map:new Map(items.filter(x => x.path && Object.hasOwn(types,x.type)).map(x => [dir(x.path),x]))}
  return ownerCache.map
}
// 文档路径 → 所属对象（项目 spec/ 与 templates/ 归属项目）
export function ownerOf(s, path) {
  if (!path) return null
  const owners = ownersMap(s)
  return owners.get(dir(path)) || owners.get(dir(path).replace(/(?:spec|templates)\/$/,'')) || null
}
// Mirror the model's direct-child locations and filename rule, including older names.
function managedDocPath(s, path) {
  if (typeof path !== 'string' || !path.endsWith('.md')) return false
  const key = base(path).slice(0,-3)
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.@-]{0,99}$/u.test(key) || key.endsWith('.') ||
      /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(key)) return false
  const folder = dir(path)
  if (folder === globalTemplates) return true
  const owner = ownerOf(s,path)
  return !!owner && (folder === docDirOf(owner) || (owner.type === 'project' && folder === dir(owner.path)+'templates/'))
}
const firstProject = (s, o) => !o ? null : o.type === 'project' ? o : (s.items || []).find(x => x.type === 'project' && x.code === o.projectIds?.[0]) || null
// 静态资源范围：项目自身 / 对象的首个关联项目；IR、SR 取下级 AR 的首个关联项目；都没有则不限定
function scopeProject(s, o) {
  if (!o) return null
  if (o.type === 'project') return o
  const items = s.items || []
  let ids = o.projectIds || []
  if (!ids.length && (o.type === 'ir' || o.type === 'sr')) {
    const under = x => items.filter(y => y.parent === x.code && ['sr','ar'].includes(y.type)).flatMap(y => y.type === 'ar' ? [y] : under(y))
    ids = under(o).flatMap(a => a.projectIds || [])
  }
  return items.find(x => x.type === 'project' && ids.includes(x.code)) || null
}

// 目录 → .md 路径索引：同一次同步渲染内复用（列表为每个节点取文档清单时不必反复扫描全部文件）
let mdIndex = {files:null, live:false, map:null}
function mdByDir(files) {
  if (mdIndex.files === files && mdIndex.live) return mdIndex.map
  const map = new Map()
  for (const p of Object.keys(files)) if (/\.md$/i.test(p)) { const d = dir(p); if (!map.has(d)) map.set(d,[]); map.get(d).push(p) }
  mdIndex = {files, live:true, map}
  queueMicrotask(() => { mdIndex.live = false })
  return map
}
// 对象文档清单：先按 docKinds 顺序列核心文档（含未创建），再列目录下一层其他 .md（历史 / 自定义）
export function docList(s, item) {
  setKinds(s)
  const d = docDirOf(item)
  if (!d) return []
  const files = s.files || {}
  const out = (kinds[item.type] || []).map(k => {
    const path = d+k.key+'.md'
    return {path, key:k.key, title:k.title, desc:k.desc || '', exists:Object.hasOwn(files,path), core:true, legacy:false}
  })
  const own = new Set(out.map(x => x.path))
  for (const p of (mdByDir(files).get(d) || []).filter(p => !own.has(p)).sort()) {
    const key = base(p).replace(/\.md$/i,'')
    out.push({path:p, key, title:Object.hasOwn(names,key) ? names[key] : key, desc:'', exists:true, core:false, legacy:Object.hasOwn(legacy,key)})
  }
  return out
}

export function canDeleteDoc(s, path) {
  return !!s.writable && managedDocPath(s,path) && !!s.files?.[path]?.match(front)?.[0].split(/\r?\n/).includes('specflow: 1')
}

// Keep state changes local until the Git commit succeeds; the host decides where to go next.
export async function deleteDoc(ctx, path, {name, source} = {}) {
  if (!canDeleteDoc(ctx.s,path) || (source && !source.isConnected)) return false
  const message = `将删除「${name || filename(path)}」（${path}）。只删除此文档，不删除所属条目或资源。可从 Git 历史恢复。`
  if (!(await confirmDialog({title:'删除文档',message,confirmLabel:'删除文档',danger:true})) ||
      (source && !source.isConnected) || !canDeleteDoc(ctx.s,path)) return false
  await ctx.save({op:'docDelete',path},{render:false})
  mdIndex.live = false
  lowCache.delete(path)
  ctx.toast('文档已删除')
  return true
}

/* ───────── 新建文档 ───────── */
async function openForEdit(ctx, page, code, path) {
  // go() retries asynchronously on a draft guard. Set pendingEdit only once the draft is settled.
  const doc = liveDoc()
  if (doc) {
    const leave = doc.leave()
    if (leave === false || (leave?.then && (!(await leave) || !doc.panel.isConnected))) return false
  }
  pendingEdit = path
  const ok = ctx.go(page,code,path)
  if (ok === false) pendingEdit = null
  return ok
}
async function makeDoc(ctx, item, key, titleText, beforeGo) {
  const files = ctx.s.files || {}
  const p = docDirOf(item)+key+'.md'
  if (!docDirOf(item)) throw Error('该对象没有文档目录')
  if (!Object.hasOwn(files,p)) {
    const pr = firstProject(ctx.s,item)
    const tpl = [pr && dir(pr.path)+'templates/'+key+'.md', globalTemplates+key+'.md'].find(x => x && Object.hasOwn(files,x))
    await ctx.save({op:'doc',path:p,text:tpl ? body(files[tpl]) : `# ${item.title} · ${titleText || key}\n`},{render:false})
  }
  beforeGo?.()
  return openForEdit(ctx,pageOf(item),item.code,p)
}
// 已存在则打开编辑，否则按模板（项目模板优先于全局 .specflow/templates/）创建后打开编辑
export async function createDoc(ctx, item, key, title) {
  return makeDoc(ctx,item,key,title)
}
// 新建文档弹框（核心类型 + 自定义名称），创建后跳转并进入编辑
export function newDocDialog(ctx, item, opener) {
  const {esc, s} = ctx
  setKinds(s)
  const files = s.files || {}
  const ddir = docDirOf(item), kindList = kinds[item?.type] || []
  if (!ddir) return ctx.toast('该对象没有文档目录')
  if (!s.writable) return ctx.toast('当前分支只读，无法新建文档')
  const d = document.createElement('dialog')
  d.className = 'sd-n-dialog'
  d.setAttribute('aria-label',`新建文档 · ${item.code}`)
  d.innerHTML = `<header><strong>${icon('plus')}新建文档<small>${esc(types[item.type])} · ${esc(item.code)} ${esc(item.title)}</small></strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header>
    <div class="sd-n-body"><div class="sd-n-list" role="group" aria-label="文档类型">${kindList.map(k => `<button type="button" class="sd-n-kind" data-key="${esc(k.key)}" data-title="${esc(k.title)}"><span class="sd-n-t">${esc(k.title)}${Object.hasOwn(files,ddir+k.key+'.md') ? '<em>已有</em>' : ''}</span><small>${esc(k.desc || '')}</small><code>${esc(k.key)}.md</code></button>`).join('') || '<div class="sd-empty">该对象暂无预置文档类型</div>'}</div>
    <form class="sd-n-custom"><label for="sd-n-name"><b>自定义文档</b><small>名称限字母、数字、中文、_ 和 -（不含 / 与点），保存为「名称.md」</small></label>
    <div class="sd-n-input"><input id="sd-n-name" name="name" maxlength="100" autocomplete="off" spellcheck="false" placeholder="例如 接口约定"><button type="submit" class="sd-main">创建</button></div><div class="sd-n-err" role="alert"></div></form></div>`
  const err = d.querySelector('.sd-n-err')
  const run = async (key, titleText) => {
    d.inert = true
    try { await makeDoc(ctx,item,key,titleText,() => d.close()) }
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

/* ───────── 对象详情里的「文档」卡片区 ───────── */
function summary(text) {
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
// 在 host 内渲染对象（project / ar / issue）的文档卡片：核心文档逐项（含未创建），再列历史 / 自定义文档
export function mountDocCards(host, ctx, item) {
  const {s, esc} = ctx
  const files = s.files || {}
  const list = docList(s,item)
  host.classList.add('sf-docs','sd-cardhost')
  if (!docDirOf(item)) { host.replaceChildren(); return }
  const core = list.filter(d => d.core), others = list.filter(d => !d.core)
  const page = pageOf(item)
  const card = d => {
    const t = d.exists ? timeOf(files[d.path],'updatedAt') || timeOf(files[d.path],'createdAt') : 0
    const sum = d.exists ? summary(body(files[d.path])) : ''
    const act = d.exists ? '编辑' : '创建'
    const badge = d.core ? '' : `<em class="sd-badge">${d.legacy ? '历史' : '自定义'}</em>`
    return `<article class="sd-card" data-card="${esc(d.path)}" data-has="${d.exists}"><button type="button" class="sd-card-main" data-open="${esc(d.path)}" aria-label="打开${esc(d.title)}${d.exists ? '' : '（未创建）'}" title="${esc(d.path)}"><span class="sd-card-t">${icon('file')}<b>${esc(d.title)}</b>${badge}${d.exists ? '' : '<em class="sd-miss">未创建</em>'}</span><span class="sd-card-time">${d.exists ? (t ? '更新于 '+fmtTime(t) : '已创建') : '尚未创建'}</span><span class="sd-card-sum">${esc(d.exists ? sum || '（正文为空）' : d.desc || '')}</span></button><div class="sd-card-act"><button type="button" data-cardedit="${esc(d.path)}" aria-label="${act}${esc(d.title)}" ${s.writable ? '' : 'disabled'}>${act}</button></div></article>`
  }
  const made = core.filter(d => d.exists).length
  host.innerHTML = `<div class="sd-cards-head"><h3>文档<small>${core.length ? `核心 ${made} / ${core.length} 已创建` : ''}${others.length ? ` · 其他 ${others.length} 篇` : ''}</small></h3><button type="button" class="sd-main sd-cards-new" data-new ${s.writable ? '' : 'disabled title="当前分支只读"'}>${icon('plus')}新建文档</button></div>
    ${core.length ? `<div class="sd-cards">${core.map(card).join('')}</div>` : ''}
    ${others.length ? `<div class="sd-cards-sub">历史 / 自定义文档</div><div class="sd-cards">${others.map(card).join('')}</div>` : ''}`
  const byPath = p => list.find(d => d.path === p)
  const editOrCreate = d => (d.exists ? openForEdit(ctx,page,item.code,d.path) : makeDoc(ctx,item,d.key,d.title)).catch(err => ctx.toast(err.message))
  host.onclick = e => {
    const btn = e.target.closest('button')
    if (!btn || btn.disabled) return
    if (btn.dataset.new != null) return newDocDialog(ctx,item,btn)
    const d = byPath(btn.dataset.open || btn.dataset.cardedit)
    if (!d) return
    if (btn.dataset.cardedit) return editOrCreate(d)
    if (e.detail < 2) ctx.go(page,item.code,d.path)
  }
  host.ondblclick = e => {
    const d = byPath(e.target.closest('.sd-card')?.dataset.card)
    if (d && s.writable) editOrCreate(d)
  }
}

/* ───────── 单篇文档：查看 / 编辑 / 自动保存 ───────── */
function docPanel(panel, ctx, path, {back = false, onSaved, onDeleted, onAssetSaved} = {}) {
  const {s, esc} = ctx
  setKinds(s)
  const files = s.files || {}
  const exists = p => Object.hasOwn(files,p)
  const tplDoc = isTemplate(path)
  const owner = ownerOf(s,path)
  const {routes, singles} = docFlowsFor(s,owner)
  const local = firstProject(s,owner)
  const tpl = [local && dir(local.path)+'templates/'+base(path), globalTemplates+base(path)].find(p => p && p !== path && exists(p))
  let created = exists(path)
  const initial = body(created ? files[path] : tpl ? files[tpl] : '')
  const hasDocHeader = !created || files[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1')
  const managed = managedDocPath(s,path)
  const writable = s.writable && managed && hasDocHeader
  const name = filename(path)
  const sep = s.root?.includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/,'')+sep+p.replaceAll('/',sep)
  const tool = (id,label,key = '',cls = '') => `<button type="button" data-action="${id}" class="${cls}">${key ? icon(key) : ''}${label}</button>`
  const backBtn = back && owner ? `<button type="button" class="sd-back" data-action="back" title="返回 ${esc(types[owner.type] || '')} ${esc(owner.code)} 详情">${BACK}返回 ${esc(owner.code)} 详情</button>` : ''
  panel.innerHTML = `<div class="sd-head">${backBtn}<div class="sd-location">${owner ? `<div class="sd-own" title="${esc(types[owner.type] || '')} ${esc(owner.code)} · ${esc(owner.title)}">${esc(types[owner.type] || '')} ${esc(owner.code)} · ${esc(owner.title)}</div>` : ''}<h2>${esc(name)}</h2><div class="sd-path">${esc(path)}${created ? '' : ' · 未创建'}</div></div><button type="button" data-copy="${esc(path)}" class="sd-icon" title="复制绝对路径：${esc(absolute(path))}" aria-label="复制${esc(name)}的绝对路径" ${s.root ? '' : 'disabled'}>${icon('copy')}</button><div class="sd-actions"></div></div><div class="sd-content"></div>`
  const actions = panel.querySelector('.sd-actions'), location = panel.querySelector('.sd-path'), content = panel.lastElementChild
  let draft, saving = null, dirty = false, discard = false, timer, shown = initial, lastText = initial
  let settling = null, deciding = false, applying = false, deleting = false
  const onPreviewImage = imagePreview(ctx)
  const onPasteImage = pasteImageFor(ctx,owner,{
    globalTemplate:path.startsWith(globalTemplates),
    beforeWrite() {
      if (settling || deciding || applying || discard) throw Error('请先完成当前文档操作，再粘贴图片。')
    },
    onSaved:onAssetSaved
  })
  function view() {
    draft = null
    dirty = discard = false
    actions.innerHTML = (['ar','project','issue'].includes(owner?.type) && !tplDoc ? tool('skills','技能') : '') +
      (routes.length || singles.length ? `<span style="position:relative;display:inline-flex"><button type="button" data-action="cmd">复制指令</button></span>` : '') +
      (canDeleteDoc(s,path) ? tool('delete','删除文档','trash') : '') +
      (writable ? tool('edit',created ? '编辑' : '创建','edit','sd-main') : `<small>${!managed ? '非受管文档 · 只读' : s.writable ? '无文档头 · 不可编辑' : '只读'}</small>`)
    const hint = !created && tpl ? `模板预览 · ${tpl}` : tplDoc ? '项目模板优先于全局同名模板' : ''
    content.innerHTML = `${hint ? `<div class="sd-hint">${esc(hint)}</div>` : ''}<article class="sd-md"></article>`
    if (shown) markdown(content.lastElementChild,shown,esc,false,{docPath:path,api:ctx.api,onPreviewImage})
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
    if (deciding || discard) return
    timer = setTimeout(() => flush().catch(() => {}),1200)
  }
  function flush(force = false) {
    clearTimeout(timer)
    if (!draft || !writable || !panel.isConnected) return Promise.resolve(true)
    if (deciding || discard) return Promise.resolve(false)
    if (saving) return saving.then(ok => ok && flush(force && !created))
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
        location.textContent = path
        try { onSaved?.(path) } catch {}
        if (draft && panel.isConnected) {
          try { dirty = draft.read() !== text } catch { dirty = true }
          setStatus(dirty ? 'dirty' : 'saved')
          if (dirty) schedule()
        } else dirty = false
        return true
      } catch (err) {
        dirty = true
        if (panel.isConnected) { setStatus('error',err.message); ctx.toast(`保存失败：${err.message}`) }
        return false
      } finally { saving = null }
    })()
  }
  function settleDraft(exitEditor) {
    if (draft?.imagePending) { ctx.toast(IMAGE_PENDING); return false }
    if (settling) return settling
    const current = draft
    settling = (async () => {
      while (panel.isConnected && draft === current) {
        const ok = await flush()
        if (!panel.isConnected || draft !== current) return false
        if (!ok && !discard) {
          deciding = true
          try {
            if (!(await confirmDialog({
              title:'放弃未保存的修改？', message:`保存未成功，放弃后将${exitEditor ? '退出编辑' : '离开此页'}。`,
              confirmLabel:exitEditor ? '放弃并退出编辑' : '放弃并离开', cancelLabel:'继续编辑', danger:true
            }))) return false
            if (!panel.isConnected || draft !== current) return false
            discard = true
          } finally { deciding = false }
        }
        if (!dirty || discard) break
      }
      if (!panel.isConnected || draft !== current) return false
      clearTimeout(timer)
      if (exitEditor) {
        ctx.setGuard(null)
        view()
        actions.querySelector('[data-action=edit]')?.focus()
      }
      return true
    })().finally(() => { settling = null })
    return settling
  }
  function leave({unloading = false} = {}) {
    if (draft?.imagePending) {
      if (!unloading) ctx.toast(IMAGE_PENDING)
      return false
    }
    if (!draft || discard || (!saving && !dirty && !settling)) return true
    // beforeunload cannot wait for an application dialog.
    if (unloading) return false
    return settleDraft(false)
  }
  const focusEditor = () => content.querySelector('[contenteditable=true],textarea:not([hidden])')?.focus({preventScroll:true})
  function edit() {
    if (draft || deleting || !writable) return
    actions.innerHTML = `<span class="sd-st" role="status"></span>` +
      (tpl ? tool('apply','套用模板','template') : '') + tool('done','完成') + tool('save','保存','save','sd-main')
    if (tpl) actions.querySelector('[data-action=apply]').title = tpl
    actions.lastElementChild.title = '立即保存 (Ctrl+S)'
    lastText = shown
    dirty = false
    const scope = local?.code
    draft = editor(content,shown,ctx,() => { discard = false; dirty = true; setStatus('dirty'); schedule() },
      {assets: async () => {
        try { return flatAssets(await fetchGroups(ctx,scope)) }
        catch { return [] }
      }, docPath:path, onPasteImage, onPreviewImage})
    setStatus('idle')
    ctx.setGuard(leave)
    focusEditor()
  }
  content.addEventListener('focusout',e => {
    if (draft && !settling && !content.contains(e.relatedTarget) && actions.querySelector('.sd-st')?.dataset.state !== 'error') flush().catch(() => {})
  })
  function done() {
    return draft ? settleDraft(true) : true
  }
  async function remove(btn) {
    if (draft || deleting || !canDeleteDoc(s,path)) return
    deleting = true
    btn.setAttribute('aria-busy','true')
    ctx.setGuard(() => false)
    let removed
    try { removed = await deleteDoc(ctx,path,{name,source:panel}) }
    finally {
      deleting = false
      btn.removeAttribute('aria-busy')
      if (panel.isConnected) ctx.setGuard(null)
    }
    if (!removed || !panel.isConnected) return
    created = false
    shown = tpl ? body(files[tpl]) : ''
    location.textContent = `${path} · 未创建`
    view()
    if (onDeleted) return onDeleted(path)
    if (owner) ctx.go(pageOf(owner),owner.code)
  }
  document.addEventListener('visibilitychange',function hide() {
    if (!panel.isConnected) return document.removeEventListener('visibilitychange',hide)
    if (document.hidden && draft && dirty) flush().catch(() => {})
  })
  function cmdMenu(btn) {
    const host = btn.parentElement
    if (host.querySelector('.sd-cmdmenu')) { host.querySelector('.sd-cmdmenu').remove(); return }
    const menu = document.createElement('div')
    menu.className = 'sd-cmdmenu'
    menu.setAttribute('role','menu')
    menu.style.cssText = 'position:absolute;top:calc(100% + 4px);right:0;z-index:30;min-width:220px;max-height:60dvh;overflow:auto;padding:4px;display:flex;flex-direction:column;gap:2px;background:var(--surface,#fff);border:1px solid var(--line,#e3e8f4);border-radius:8px;box-shadow:var(--shadow,0 5px 16px #20376220)'
    const more = document.createElement('details')
    more.innerHTML = '<summary style="cursor:pointer;padding:6px">单步命令</summary>'
    for (const w of [...routes,...singles]) {
      const item = document.createElement('button')
      item.type = 'button'
      item.setAttribute('role','menuitem')
      item.style.cssText = 'width:100%;text-align:left;white-space:nowrap;justify-content:flex-start'
      item.innerHTML = routes.includes(w)
        ? `<b>${esc(w.title)}</b><small style="white-space:normal">${esc(w.scene)}</small>`
        : `<small>${esc(w.stage)} · ${esc(w.id)}</small>${esc(w.title)}`
      item.onclick = async ev => {
        ev.stopPropagation()
        menu.remove()
        try {
          await ctx.copy(buildCommand(w, owner?.code || '<编号>', s))
          ctx.toast(`已复制 /sf ${w.id} ${owner?.code || '<编号>'} 指令`)
        } catch (err) { ctx.toast(err.message) }
      }
      const group = routes.length && !routes.includes(w) ? more : menu
      group.append(item)
    }
    if (routes.length && singles.length) menu.append(more)
    host.append(menu)
    const closer = ev => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click',closer) } }
    setTimeout(() => document.addEventListener('click',closer))
  }
  // A blocked click must not move focus away from the pending insertion point.
  panel.addEventListener('mousedown',e => {
    if (draft?.imagePending && e.target.closest('[data-action=done],[data-action=apply],[data-action=back],[data-action=skills]')) e.preventDefault()
  })
  panel.onclick = async e => {
    const chip = e.target.closest('a.sd-chip')
    if (chip) {
      e.preventDefault()
      if (chip.closest('[contenteditable=true]')) return
      let href = chip.getAttribute('href') || ''
      try { href = decodeURIComponent(href) } catch {}
      const target = ed.resolveAsset(href,path)
      if (target) assetDialog(ctx,target,base(target),chip)
      return
    }
    const btn = e.target.closest('button')
    if (!btn || !panel.contains(btn) || deleting) return
    try {
      if (btn.dataset.copy) return await ctx.copy(absolute(btn.dataset.copy))
      switch (btn.dataset.action) {
        case 'back': return ctx.go(ctx.page,owner.code)
        case 'skills': return ctx.go('skills',owner.code)
        case 'cmd': return cmdMenu(btn)
        case 'edit': return edit()
        case 'delete': return await remove(btn)
        case 'done': return await done()
        case 'retry': case 'save': {
          if (!(await flush(btn.dataset.action === 'save' && !created))) return
          ctx.toast('已保存')
          return
        }
        case 'apply': {
          const current = draft
          if (!current || settling || applying) return
          if (current.imagePending) return ctx.toast(IMAGE_PENDING)
          applying = true
          try {
            const ok = await confirmDialog({title:'套用模板？',message:`用 ${tpl} 替换当前正文。`,confirmLabel:'替换正文',danger:true})
            if (ok && panel.isConnected && draft === current && !current.imagePending && !settling && !discard) current.replace(body(files[tpl]))
          } finally { applying = false }
        }
      }
    } catch (err) { ctx.toast(err.message) }
  }
  // 正文任意处双击进入编辑（链接与资源芯片除外）
  content.addEventListener('dblclick',e => {
    if (draft || e.target.closest('a,button,.sd-img,[contenteditable=true]')) return
    if (!e.target.closest('.sd-md,.sd-empty')) return
    if (!writable) return ctx.toast(!s.writable ? '当前分支只读，无法编辑' : managed ? '该文档为只读' : '非受管文档，只读')
    window.getSelection()?.removeAllRanges()
    edit()
  })
  panel.onkeydown = e => {
    if (!draft || e.isComposing) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      flush(!created).then(ok => ok && ctx.toast('已保存')).catch(err => ctx.toast(err.message))
    } else if (e.key === 'Escape' && !e.defaultPrevented) Promise.resolve(done()).catch(err => ctx.toast(err.message))
  }
  view()
  activeDoc = {panel, leave, flush, busy: () => !!draft || deleting}
  // 导航后 main.mjs 的 go() 会把焦点移到视图容器，所以进入编辑后延后再聚焦一次
  if (pendingEdit === path && writable) { edit(); setTimeout(() => draft && panel.isConnected && !panel.contains(document.activeElement) && focusEditor(),0) }
  pendingEdit = null
  return {edit, flush, owner, done}
}
const liveDoc = () => activeDoc?.panel.isConnected ? activeDoc : null

// 在 host 内渲染单篇文档（头部含「返回 <编号> 详情」），行为与原文档中心一致
// opts.onSaved(path)：文档保存成功（自动保存 / Ctrl+S / 保存 / 完成）后回调，供宿主页局部刷新列表状态
// opts.onDeleted(path)：如提供，由宿主页负责删除后的定位；默认返回所属对象详情。
export function mountDoc(host, ctx, path, opts = {}) {
  host.classList.add('sf-docs','sd-dochost')
  const panel = document.createElement('section')
  panel.className = 'sd-panel'
  host.replaceChildren(panel)
  return docPanel(panel,ctx,path,{...opts,back:true})
}

/* ───────── 右侧栏：工作流 / 静态资源 ───────── */
// subject 为当前对象（project / ir / sr / ar / issue，可空 → 取第一个项目），path 为当前文档（可空，用于按文档推荐工作流）
export function mountSide(host, ctx, subject, path, {beforeStatusChange} = {}) {
  const {s, esc} = ctx
  setKinds(s)
  const items = s.items || []
  const byCode = new Map(items.map(x => [x.code,x]))
  const subjectKinds = ['project','ir','sr','ar','issue']
  if (!subjectKinds.includes(subject?.type)) subject = items.find(x => x.type === 'project') || null
  const code = subject?.code
  const {routes, singles} = docFlowsFor(s,subject)
  const project = scopeProject(s,subject)
  host.classList.add('sf-docs','sd-sidehost')
  const off = () => host.dataset.side === 'off'
  if (localStorage.getItem(SIDE_KEY)) host.dataset.side = 'off'
  else delete host.dataset.side
  const stateMap = o => o?.type === 'issue' ? new Map([...states].map(([k,v]) => [k === 'paused' ? 'suspended' : k,v])) : states
  const flowsHtml = () => {
    const ranked = recommend(singles, subject, path ? filename(path) : '', path || '', s.files)
    const topId = ranked[0]?.score ? ranked[0].w.id : ''
    const flowHtml = ({w,why=[]}) => `<div class="sd-flow${why.length ? ' rec' : ''}${w.id === topId ? ' top' : ''}"><button type="button" class="sd-flow-main" data-wf="${esc(w.id)}" title="复制 /sf ${esc(w.id)} ${esc(code || '')} 指令" ${code ? '' : 'disabled'}><span class="sd-flow-t">${esc(w.title)}${w.id === topId ? '<i>首选</i>' : ''}</span><small>${esc(w.scene || `${w.stage} · ${w.id}`)}</small>${why.length ? `<span class="sd-why">${why.map(x => `<em>${esc(x)}</em>`).join('')}</span>` : ''}</button><button type="button" class="sd-flow-run" data-wfrun="${esc(w.id)}" title="在 OpenBitFun 执行" aria-label="在 OpenBitFun 执行：${esc(w.title)}" ${code ? '' : 'disabled'}>执行</button></div>`
    if (routes.length) {
      const more = singles.length ? `<details><summary style="cursor:pointer;padding:6px">单步命令</summary>${ranked.map(flowHtml).join('')}</details>` : ''
      return `<div class="sd-flows-h">组合流程 · 点击名称复制</div>${routes.map(w => flowHtml({w})).join('')}${more}`
    }
    const recs = ranked.filter(r => r.why.length), others = ranked.filter(r => !r.why.length)
    return `${recs.length ? `<div class="sd-flows-h">推荐</div>${recs.map(flowHtml).join('')}<div class="sd-flows-h">全部工作流</div>` : ''}${others.map(flowHtml).join('') || (ranked.length ? '' : '<div class="sd-empty">暂无可用工作流</div>')}`
  }
  const stateTag = st => st && stateMap(subject).has(st) ? `<span class="en-tag" data-status="${esc(st === 'suspended' ? 'paused' : st)}">${esc(stateMap(subject).get(st))}</span>` : '<span class="en-tag">未设置</span>'
  let status = subject?.status
  const stateOptions = [...stateMap(subject).entries()]
  if (status && !stateMap(subject).has(status)) stateOptions.push([status,`${status}（历史值）`])
  // 面包屑：项目 › IR › SR › AR（问题单：项目 › 问题单）
  const chainOf = o => {
    const out = []
    for (let x = o, n = 0; x && n < 4; x = ['ir','sr','ar'].includes(x.type) && x.parent ? byCode.get(x.parent) : null, n++) out.unshift(x)
    if (o.type === 'ar' || o.type === 'issue') {
      const pr = byCode.get(o.projectIds?.[0])
      if (pr) out.unshift(pr)
    }
    return out
  }
  const crumbsHtml = o => `<nav class="sd-crumbs" aria-label="所属层级">${chainOf(o).map((x,i,a) => i === a.length-1
    ? `<b aria-current="location" title="${esc(types[x.type])} ${esc(x.code)} ${esc(x.title)}">${x.type === 'issue' ? '问题单 · ' : ''}${esc(x.code)}</b>`
    : `<button type="button" class="sd-crumb" data-crumb="${esc(x.code)}" title="${esc(types[x.type])} ${esc(x.code)} ${esc(x.title)}" aria-label="查看${esc(types[x.type])} ${esc(x.code)}">${esc(x.code)}</button>`).join('<i aria-hidden="true">›</i>')}</nav>`
  const tab = localStorage.getItem(TAB_KEY) === 'assets' ? 'assets' : 'flow'
  const tabBtn = (id,label) => `<button type="button" role="tab" id="sd-tab-${id}" data-tab="${id}" aria-controls="sd-pane-${id}" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}">${label}</button>`
  const toggleLabel = () => off() ? '展开右侧栏（工作流与静态资源）' : '收起右侧栏'
  host.innerHTML = `<aside class="sd-side" aria-label="工作流与静态资源"><div class="sd-side-head"><div class="sd-tabs" role="tablist" aria-label="右侧栏">${tabBtn('flow','工作流')}${tabBtn('assets','静态资源')}</div><button type="button" class="sd-icon sd-side-toggle" data-side="toggle" aria-expanded="${!off()}" title="${toggleLabel()}" aria-label="${toggleLabel()}">${icon('arrow')}</button><span class="sd-side-vlabel" aria-hidden="true">工作流 · 静态资源</span></div>
    <div class="sd-side-body" id="sd-pane-flow" role="tabpanel" aria-labelledby="sd-tab-flow" data-pane="flow" ${tab === 'flow' ? '' : 'hidden'}><div class="sd-subject">${subject ? `${crumbsHtml(subject)}<small>${types[subject.type]}</small><span><b>${esc(subject.code)}</b> ${esc(subject.title)}</span>` : '<small>暂无当前需求或项目</small>'}</div>
    ${subject ? `<label class="sd-state"><span>状态<span class="sd-st-tag">${stateTag(status)}</span></span><select data-side="state" aria-label="修改${esc(subject.code)}状态" ${s.writable ? '' : 'disabled'}>${status ? '' : '<option value="" selected disabled>未设置</option>'}${stateOptions.map(([id,text]) => `<option value="${esc(id)}" ${id === status ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>${s.writable ? '' : '<small>当前分支只读，无法修改状态</small>'}</label>` : ''}
    <div class="sd-flows">${flowsHtml()}</div>
    <div class="sd-bridge" role="status"></div></div>
    <div class="sd-side-body sd-assets-pane" id="sd-pane-assets" role="tabpanel" aria-labelledby="sd-tab-assets" data-pane="assets" ${tab === 'assets' ? '' : 'hidden'}></div></aside>`
  const side = host.firstElementChild
  const assetsApi = mountAssets(ctx,side.querySelector('[data-pane=assets]'),{
    project, current: OWNER_TYPES.includes(subject?.type) ? subject : null, getDocPath: () => path || '', lazy: tab !== 'assets' || off()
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
    if (off()) return
    let on = '0', text = 'OpenBitFun 状态不可用'
    try {
      const b = await ctx.api('bridgeStatus')
      const wait = b?.pendingSession ?? 0
      on = b?.nativeEnabled || b?.connected || wait ? '1' : '0'
      text = b?.nativeEnabled ? '已配置原生执行 · 无需手动领取' : `待领取 ${wait}${b?.connected ? ` · 小应用已连接，队列 ${b.pendingMiniapp ?? 0}` : ' · 在 OpenBitFun 会话发送“领取 SpecFlow 任务”'}`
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
      if (btn.dataset.crumb) { const x = byCode.get(btn.dataset.crumb); return x && ctx.go(pageOf(x),x.code) }
      if (btn.dataset.side === 'toggle') {
        if (off()) { delete host.dataset.side; localStorage.removeItem(SIDE_KEY) } else { host.dataset.side = 'off'; localStorage.setItem(SIDE_KEY,'1') }
        btn.setAttribute('aria-expanded',String(!off()))
        btn.title = toggleLabel()
        btn.setAttribute('aria-label',toggleLabel())
        if (!off()) { paintBridge(); if (localStorage.getItem(TAB_KEY) === 'assets') assetsApi.reload() }
        return
      }
      const w = [...routes,...singles].find(x => x.id === (btn.dataset.wf || btn.dataset.wfrun))
      if (!w || !code) return
      if (btn.dataset.wf) return await ctx.copy(buildCommand(w,code,s))
      btn.disabled = true
      try { await sendBridge(ctx,w,code,subject); paintBridge() } finally { btn.disabled = false }
    } catch (err) { ctx.toast(err.message) }
  }
  const stateSelect = side.querySelector('select[data-side=state]')
  if (stateSelect) stateSelect.onchange = async () => {
    const value = stateSelect.value
    if (!s.writable) { stateSelect.value = status || ''; return ctx.toast('当前分支只读，无法修改状态') }
    const prev = status
    try {
      if (beforeStatusChange && !(await beforeStatusChange())) { stateSelect.value = prev || ''; return }
      const doc = liveDoc()
      doc?.flush().catch(() => {})
      const item = ctx.s.items.find(x => x.code === subject.code) || subject
      // 文档编辑或删除期间不重绘页面，只更新侧栏；否则重绘以同步列表与详情中的状态
      await ctx.save({op:'upsert',item:{...item,status:value}},{render:!doc?.busy()})
      status = value
      subject = {...item,status:value}
      if (side.isConnected) {
        side.querySelector('.sd-st-tag').innerHTML = stateTag(status)
        side.querySelector('.sd-flows').innerHTML = flowsHtml()
      }
      ctx.toast(`${subject.code} 状态已改为「${stateMap(subject).get(value) || value}」`)
    } catch (err) {
      ctx.toast(err.message)
      status = prev
      if (stateSelect.isConnected) stateSelect.value = status || ''
    }
  }
  return {
    reloadAssets: () => { if (side.isConnected && !off() && !side.querySelector('[data-pane=assets]').hidden) return assetsApi.reload() },
    refreshFlows: () => { if (side.isConnected) side.querySelector('.sd-flows').innerHTML = flowsHtml() }
  }
}

/* ───────── 模板管理页 ───────── */
export function render(el, ctx) {
  const {s, esc} = ctx
  setKinds(s)
  const {files = {}, items = []} = s
  const projects = items.filter(x => x.type === 'project')
  const owners = new Map(projects.filter(x => x.path).map(x => [dir(x.path),x]))
  const selected = items.find(x => x.code === ctx.code)
  const project = selected?.type === 'project' ? selected : projects.find(x => x.code === selected?.projectIds?.[0])
  const exists = p => Object.hasOwn(files,p)
  const paths = new Set(Object.keys(files).filter(p => /\.md$/i.test(p) && isTemplate(p)))
  const add = folder => Object.keys(allKinds).forEach(k => paths.add(folder+k+'.md'))
  add(globalTemplates)
  for (const x of projects) add(dir(x.path)+'templates/')
  const target = project ? dir(project.path)+'templates/' : globalTemplates
  const list = [...paths].sort()
  const path = [ctx.path, target+'index.md', target+'requirement.md', list.find(p => p.startsWith(target)), list[0]].find(p => p && paths.has(p))
  const root = document.createElement('section')
  root.className = 'sf-docs sd-tpl'
  el.replaceChildren(root)
  root.innerHTML = `<aside class="sd-tree" aria-label="文档模板"><div class="sd-tree-head"><strong>文档模板</strong><small>${paths.size} 项</small><label class="sd-sort">排序<select aria-label="模板排序"><option value="name">按名称</option><option value="updated" ${treeSort === 'updated' ? 'selected' : ''}>按更新时间↓</option><option value="created" ${treeSort === 'created' ? 'selected' : ''}>按创建时间↓</option></select></label></div><div class="sd-search"><input type="search" autocomplete="off" spellcheck="false" placeholder="搜索模板名、路径、正文" aria-label="搜索文档模板"></div><div class="sd-entries" aria-label="模板目录"></div></aside><section class="sd-panel"></section>`
  const treeBox = root.querySelector('.sd-tree'), tree = root.querySelector('.sd-entries'), panel = root.lastElementChild
  const searchBox = treeBox.querySelector('.sd-search input'), countEl = treeBox.querySelector('.sd-tree-head small')
  const savedTreeW = +localStorage.getItem(TREE_KEY)
  if (savedTreeW) treeBox.style.width = Math.min(480, Math.max(180, savedTreeW)) + 'px'
  ;(() => {
    const grip = document.createElement('div')
    grip.className = 'sd-grip'
    grip.title = '拖动调整目录宽度，双击恢复默认'
    grip.setAttribute('role','separator')
    grip.setAttribute('aria-orientation','vertical')
    grip.setAttribute('aria-label','调整目录宽度')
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
    grip.addEventListener('dblclick', () => { localStorage.removeItem(TREE_KEY); treeBox.style.width = '' })
  })()
  const sep = s.root?.includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/,'')+sep+p.replaceAll('/',sep)
  const lowOf = p => {
    const src = files[p]
    let c = lowCache.get(p)
    if (!c || c.src !== src) lowCache.set(p,c = {src,low:body(src).toLowerCase()})
    return c.low
  }
  let terms = [], hits = null
  const folders = new Map()
  function row(p, folder) {
    const parent = folders.get(dir(p))
    const owner = owners.get(p+'/')
    const label = !folder ? filename(p) : owner ? owner.title : groups.get(base(p)) || base(p)
    const hl = x => hits ? markText(x,terms,esc) : esc(x)
    const opened = folder && (hits ? true : folds.has('tpl:'+p) ? folds.get('tpl:'+p) : (path || '').startsWith(p+'/') || !dir(p))
    const act = folder ? `aria-expanded="${opened}" data-folder="${esc(p)}"` : `data-file="${esc(p)}" ${path === p ? 'aria-current="page"' : ''}`
    const detail = owner ? `项目 · ${owner.code}` : !folder && !exists(p) ? '未创建' : ''
    const entry = document.createElement('div')
    entry.className = 'sd-entry'
    entry.innerHTML = `<div class="sd-row"><button type="button" class="sd-item" ${act} title="${esc(label)} · ${esc(p)}">${folder ? icon('arrow')+icon('folder') : icon('file')}<span>${hl(label)}${detail ? `<small>${hl(detail)}</small>` : ''}${hits && !folder ? `<small class="sd-sp">${hl(p)}</small>` : ''}</span></button><button type="button" data-copy="${esc(p)}" class="sd-icon" title="复制绝对路径：${esc(absolute(p))}" aria-label="复制${esc(label)}的绝对路径" ${s.root ? '' : 'disabled'}>${icon('copy')}</button></div>`
    parent.append(entry)
    if (folder) {
      const children = document.createElement('div')
      children.className = 'sd-children'
      children.hidden = !opened
      entry.append(children)
      folders.set(p+'/',children)
    }
  }
  function buildTree() {
    tree.replaceChildren()
    folders.clear()
    folders.set('',tree)
    let ordered = list
    if (treeSort !== 'name') {
      const rank = sorts[treeSort]
      ordered = [...list].sort((a,b) => (rank({text:exists(b) ? files[b] : ''})-rank({text:exists(a) ? files[a] : ''})) || (a < b ? -1 : a > b ? 1 : 0))
    }
    for (const p of ordered) {
      if (hits && !hits.has(p)) continue
      let folder = ''
      for (const key of p.split('/').slice(0,-1)) {
        if (!folders.has(folder+key+'/')) row(folder+key,true)
        folder += key+'/'
      }
      row(p,false)
    }
    if (hits && !hits.size) tree.insertAdjacentHTML('beforeend','<div class="sd-empty">无匹配模板</div>')
    countEl.textContent = hits ? `命中 ${hits.size} / ${paths.size}` : `${paths.size} 项`
  }
  function runSearch() {
    tplQuery = searchBox.value.trim()
    terms = tplQuery.toLowerCase().split(/\s+/).filter(Boolean)
    hits = terms.length ? new Set(list.filter(p => {
      const head = [filename(p),p].join('\n').toLowerCase(), low = exists(p) ? lowOf(p) : ''
      return terms.every(w => head.includes(w) || low.includes(w))
    })) : null
    buildTree()
  }
  let searchTimer
  searchBox.value = tplQuery
  searchBox.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch,80) }
  searchBox.onkeydown = e => {
    if (e.key === 'Escape' && searchBox.value) { e.preventDefault(); searchBox.value = ''; runSearch() }
    else if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); runSearch(); tree.querySelector('[data-file]')?.click() }
  }
  treeBox.querySelector('.sd-sort select').onchange = e => { treeSort = e.target.value; buildTree() }
  runSearch()
  const current = tree.querySelector('[aria-current]')
  if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
  const ownerCode = file => ownerOf(s,file)?.code || ctx.code
  let doc = null
  tree.onclick = async e => {
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn.dataset.copy) { try { await ctx.copy(absolute(btn.dataset.copy)) } catch (err) { ctx.toast(err.message) } return }
    if (btn.hasAttribute('aria-expanded')) {
      const children = btn.parentElement.nextElementSibling
      children.hidden = !children.hidden
      btn.setAttribute('aria-expanded',!children.hidden)
      if (!hits) folds.set('tpl:'+btn.dataset.folder,!children.hidden)
    } else if (btn.dataset.file && btn.dataset.file !== path) ctx.go('templates',ownerCode(btn.dataset.file),btn.dataset.file)
  }
  tree.ondblclick = e => {
    const file = e.target.closest('button')?.dataset.file
    if (!file) return
    if (file === path) doc?.edit()
    else openForEdit(ctx,'templates',ownerCode(file),file).catch(err => ctx.toast(err.message))
  }
  if (!path) { panel.innerHTML = '<div class="sd-empty">暂无模板</div>'; return }
  doc = docPanel(panel,ctx,path,{onDeleted(deleted) {
    const peers = list.filter(p => p !== deleted && dir(p) === dir(deleted))
    const visible = peers.filter(p => !hits || hits.has(p))
    const next = visible.find(exists) || visible[0] || peers.find(exists) || peers[0]
    // Avoid selecting a row that the old template's search filter would hide.
    if (hits && !hits.has(next)) tplQuery = ''
    ctx.go('templates',ownerCode(next || deleted),next)
  }})
}
