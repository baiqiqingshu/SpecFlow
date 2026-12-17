import * as ed from './editor.mjs'
import * as docs from './docs.mjs'
import { codeTitle, copyIcon, confirmDialog, promptDialog } from './ui.mjs'

const statusList = [
  ['draft', '草稿'],
  ['analyzing', '分析中'],
  ['developing', '开发中'],
  ['suspended', '挂起'],
  ['done', '已完成'],
  ['archived', '已归档']
]
const statusName = new Map(statusList)
const statusOrder = new Map(statusList.map(([key], i) => [key, i]))
const sorts = [
  ['updated-desc', '更新时间↓'],
  ['updated-asc', '更新时间↑'],
  ['created-desc', '创建时间↓'],
  ['created-asc', '创建时间↑'],
  ['status', '状态'],
  ['code', '编号']
]
const reqTypes = ['ir', 'sr', 'ar']
const typeName = { ir: 'IR', sr: 'SR', ar: 'AR', project: '项目' }
const list = value => Array.isArray(value) ? value : []
const byCodeName = (a, b) => String(a.code).localeCompare(String(b.code), 'zh-CN', { numeric: true })
const size = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`
const stamp = value => {
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toLocaleString() : (value || '—')
}
// TODO: 兜底常量，需与 core/doctypes.mjs 的 docKinds.issue 保持一致；正常情况下以 s.docKinds.issue 为准。
const fallbackKinds = [
  { key: 'phenomenon', title: '问题现象', desc: '复现步骤、现象、影响范围' },
  { key: 'cause', title: '问题原因', desc: '根因分析与证据' },
  { key: 'solution', title: '处理方案', desc: '修复方案、改动点、风险' },
  { key: 'test-steps', title: '测试步骤', desc: '验证步骤与预期结果' },
  { key: 'delivery-report', title: '交付实施报告', desc: '实施过程、发布与回滚' },
  { key: 'update-report', title: '项目文档与用例更新报告', desc: '项目文档与测试用例的同步更新' }
]
const legacyTitles = { plan: '实施方案', delivery: '交付结果', 'cases-delta': '测试用例变更', 'spec-delta': '规范变更', cases: '测试用例', rules: '项目规则', debt: '技术债' }
const front = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
const bodyOf = text => String(text ?? '').replace(front, '')
// 有实质文字：去掉 frontmatter、注释、标题行与空列表标记后仍有内容
// hints：默认模板里的提示句（原样出现的行不算填写）
const filled = (text, hints) => bodyOf(text).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
  .some(l => { const t = l.trim(); return t && !hints?.has(t) && !/^(?:#{1,6}(?:\s.*)?|[-*+]|\d+\.|[-*+]\s*\[[ xX]?\])$/.test(t) })
// 检索用正文：去掉 frontmatter、注释、标题行与模板提示句，避免模板文字让所有问题单都命中
const content = (text, hints) => bodyOf(text).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
  .filter(l => { const t = l.trim(); return t && !hints?.has(t) && !/^#{1,6}\s/.test(t) }).join('\n')
// 兜底提示句：与 core/model.mjs 中问题单默认模板的提示句一致；若仓库存在自定义模板则以模板内容为准。
const fallbackHints = {
  phenomenon: ['环境、前置条件与操作步骤。', '实际出现的现象，附日志或截图。', '应当出现的行为。', '受影响的功能、用户与严重程度。'],
  cause: ['问题产生的直接与根本原因。', '日志、代码位置、复现数据。', '什么情况下会出现。'],
  solution: ['准备如何修复，备选方案与取舍。', '涉及的模块、文件与配置。', '兼容性、回归范围与回滚。'],
  'test-steps': ['环境、账号与数据。', '逐步操作。', '每步应观察到的结果。', '需要一并回归的功能。'],
  'delivery-report': ['实际做了什么，涉及仓库与版本。', '发布顺序、配置变更与负责人。', '回滚条件与步骤。', '线上或测试环境的验证结果。'],
  'update-report': ['需要或已经更新的项目 spec 及章节。', '新增、修改、删除的测试用例及编号。', '暂未同步的内容与原因。']
}
const dirOf = path => path.slice(0, path.lastIndexOf('/') + 1)
const fallbackResolve = (href, docPath) => /^assets\//.test(href) ? dirOf(docPath) + href.slice(7)
  : /^(?:projects|requirements|issues)\/.+\/assets\//.test(href) ? href : null
const icons = {
  add: 'M5 12h14M12 5v14', fold: 'M5 3l7 6 7-6M5 21l7-6 7 6', edit: 'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  folder: 'M3 5h6l2 2h10v12H3z', doc: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4', copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5', arrow: 'M9 5l7 7-7 7',
  newdoc: 'M5 3h9l5 5v13H5zM14 3v6h5M12 11v6M9 14h6',
  flow: 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM6 9v2a4 4 0 0 0 4 4h5',
  back: 'M15 5l-7 7 7 7'
}
const icon = key => `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="${icons[key]}"/></svg>`

function encode(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () => reject(Error(`无法读取 ${file.name}`))
    reader.onload = () => resolve({ name: file.name, base64: reader.result.slice(reader.result.indexOf(',') + 1) })
    reader.readAsDataURL(file)
  })
}

// 模块级记忆：筛选条件、列表滚动位置与文档展开状态，跨刷新重绘保留
let memory = { query: '', status: '', link: '', sort: 'updated-desc', incomplete: false, scroll: 0 }
const expanded = new Set()

export function render(el, ctx) {
  const { s, esc } = ctx
  const h = value => esc(String(value ?? ''))
  const onPreviewImage = docs.imagePreview(ctx)
  const root = document.createElement('div')
  root.className = 'issues'
  el.replaceChildren(root)
  const items = list(s.items)
  const issues = items.filter(i => i.type === 'issue')
  const projects = items.filter(i => i.type === 'project').sort(byCodeName)
  const byCode = new Map(items.map(i => [i.code, i]))
  const readonly = !s.writable
  const lock = readonly ? 'disabled title="当前分支只读"' : ''
  const F = () => s.files || {} // main 同步后会替换 s.files，始终现取
  const exists = path => Object.hasOwn(F(), path)
  const kinds = list(s.docKinds?.issue).length ? s.docKinds.issue : fallbackKinds
  const kindPath = (i, key) => `issues/${i.code}/${key}.md`
  const hintCache = new Map()
  const hintsOf = (i, key) => {
    const pr = byCode.get(list(i.projectIds)[0])
    const id = (pr?.code || '') + '|' + key
    if (!hintCache.has(id)) {
      const set = new Set(fallbackHints[key] || [])
      const dir = pr?.path ? dirOf(pr.path) : ''
      for (const p of [dir && `${dir}templates/${key}.md`, `.specflow/templates/${key}.md`]) {
        if (p && Object.hasOwn(F(), p)) for (const l of bodyOf(F()[p]).split(/\r?\n/)) if (l.trim()) set.add(l.trim())
      }
      hintCache.set(id, set)
    }
    return hintCache.get(id)
  }
  const isFilled = (i, key) => filled(F()[kindPath(i, key)], hintsOf(i, key))
  const progress = i => kinds.reduce((n, k) => n + (isFilled(i, k.key) ? 1 : 0), 0)
  const dots = i => {
    const on = kinds.map(k => isFilled(i, k.key)), n = on.filter(Boolean).length
    return `<span class="is-prog" data-prog="${h(i.code)}" title="六段填写进度 ${n}/${kinds.length}：${kinds.map((k, x) => `${k.title}${on[x] ? '✓' : '○'}`).join(' ')}" aria-label="已填 ${n}/${kinds.length}">${on.map(v => `<i class="${v ? 'on' : ''}"></i>`).join('')}</span>`
  }
  const sep = (s.root || '').includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/, '') + sep + p.replaceAll('/', sep)
  const state = { query: memory.query, status: memory.status, link: memory.link, sort: memory.sort, incomplete: memory.incomplete }
  // 选中：ctx.code 优先；只给了文档路径时按 issues/<code>/ 前缀找所属问题单
  const pathCode = /^issues\/([^/]+)\//.exec(typeof ctx.path === 'string' ? ctx.path : '')?.[1]
  const selected = issues.find(i => i.code === ctx.code) || (pathCode && issues.find(i => i.code === pathCode)) || null
  const docPath = selected && typeof ctx.path === 'string' && ctx.path.startsWith(`issues/${selected.code}/`) ? ctx.path : ''
  if (selected) expanded.add(selected.code)

  const empty = text => `<div class="is-empty">${h(text)}</div>`
  const panel = (name, body, tools = '') => `<section class="is-card"><div class="is-bar"><h3>${h(name)}</h3><div class="is-tools">${tools}</div></div>${body}</section>`
  const option = (value, label, current) => `<option value="${h(value)}" ${value === current ? 'selected' : ''}>${h(label)}</option>`
  const rtag = type => `<span class="is-rt" data-t="${h(type)}">${h(typeName[type] || type)}</span>`
  // 检索高亮
  const mark = text => {
    const t = String(text ?? ''), q = state.query.trim()
    if (!q) return h(t)
    const lower = t.toLowerCase(), ql = q.toLowerCase()
    let out = '', at = 0, j
    while ((j = lower.indexOf(ql, at)) >= 0) { out += h(t.slice(at, j)) + '<mark>' + h(t.slice(j, j + ql.length)) + '</mark>'; at = j + ql.length }
    return out + h(t.slice(at))
  }

  // ---- 需求层级（IR → SR → AR），用于关联筛选与编辑弹框 ----
  const reqKids = new Map()
  for (const r of items) if (reqTypes.includes(r.type)) {
    const p = r.type === 'ir' ? '' : r.parent || ''
    if (!reqKids.has(p)) reqKids.set(p, [])
    reqKids.get(p).push(r)
  }
  const reqOrder = []
  ;(function walk(parent, depth, seen) {
    for (const r of (reqKids.get(parent) || []).sort(byCodeName)) {
      if (seen.has(r.code) || (depth === 0 && r.type !== 'ir')) continue
      reqOrder.push({ item: r, depth })
      walk(r.code, depth + 1, new Set(seen).add(r.code))
    }
  })('', 0, new Set())
  // 编号自身及其上级需求编号
  const reqChain = code => {
    const out = [], seen = new Set()
    let x = byCode.get(code)
    while (x && reqTypes.includes(x.type) && !seen.has(x.code)) { out.push(x.code); seen.add(x.code); x = x.parent && byCode.get(x.parent) }
    return out
  }
  const usedReq = new Set()
  for (const i of issues) for (const r of list(i.reqIds)) for (const c of reqChain(r)) usedReq.add(c)
  const linkValues = new Set(['', 'none', ...projects.map(p => 'p:' + p.code), ...[...usedReq].map(c => 'r:' + c)])
  if (!linkValues.has(state.link)) state.link = ''
  const linkOptions = () => option('', '全部', state.link) + option('none', '未关联', state.link) +
    (projects.length ? `<optgroup label="项目">${projects.map(p => option('p:' + p.code, `${p.code} ${p.title}`, state.link)).join('')}</optgroup>` : '') +
    (usedReq.size ? `<optgroup label="需求">${reqOrder.filter(r => usedReq.has(r.item.code)).map(({ item, depth }) => option('r:' + item.code, `${'　'.repeat(depth)}${item.code} ${item.title}`, state.link)).join('')}</optgroup>` : '')
  const linkOk = i => {
    if (!state.link) return true
    if (state.link === 'none') return !list(i.projectIds).length && !list(i.reqIds).length
    const code = state.link.slice(2)
    if (state.link.startsWith('p:')) return list(i.projectIds).includes(code)
    return list(i.reqIds).some(r => reqChain(r).includes(code))
  }
  const linkSummary = i => [...list(i.projectIds), ...list(i.reqIds)].join('、')

  // ---- 文档清单（docs.docList，缺失时退回本地 6 篇核心 + 目录下其他 .md） ----
  const otherDocs = i => {
    const dir = `issues/${i.code}/`
    const core = new Set(kinds.map(k => kindPath(i, k.key)))
    return Object.keys(F())
      .filter(p => p.startsWith(dir) && /\.md$/i.test(p) && !p.slice(dir.length).includes('/') && !core.has(p))
      .sort()
      .map(p => { const key = p.slice(dir.length).replace(/\.md$/i, ''); return { key, label: legacyTitles[key] || p.slice(dir.length), path: p } })
  }
  const docCache = new Map()
  const docsFor = i => {
    if (docCache.has(i.code)) return docCache.get(i.code)
    let rows = null
    try { rows = typeof docs.docList === 'function' ? docs.docList(s, i) : null } catch { rows = null }
    if (!Array.isArray(rows)) rows = [
      ...kinds.map(k => ({ path: kindPath(i, k.key), key: k.key, title: k.title, desc: k.desc || '', exists: exists(kindPath(i, k.key)), core: true, legacy: false })),
      ...otherDocs(i).map(d => ({ path: d.path, key: d.key, title: d.label, desc: '', exists: true, core: false, legacy: Object.hasOwn(legacyTitles, d.key) }))
    ]
    docCache.set(i.code, rows)
    return rows
  }
  const docFill = (i, d) => !exists(d.path) ? 'none' : filled(F()[d.path], d.core ? hintsOf(i, d.key) : null) ? 'full' : 'empty'
  const fillLabel = { none: '未创建', empty: '未填写', full: '已填写' }

  // ---- 筛选 / 排序 ----
  const time = (i, key) => Date.parse(i[key]) || 0
  const comparator = () => ({
    'updated-desc': (a, b) => time(b, 'updatedAt') - time(a, 'updatedAt'),
    'updated-asc': (a, b) => time(a, 'updatedAt') - time(b, 'updatedAt'),
    'created-desc': (a, b) => time(b, 'createdAt') - time(a, 'createdAt'),
    'created-asc': (a, b) => time(a, 'createdAt') - time(b, 'createdAt'),
    'status': (a, b) => (statusOrder.get(a.status) ?? 99) - (statusOrder.get(b.status) ?? 99) || time(b, 'updatedAt') - time(a, 'updatedAt'),
    'code': byCodeName
  }[state.sort] || ((a, b) => time(b, 'updatedAt') - time(a, 'updatedAt')))
  const hits = new Map() // code -> Set(命中正文的文档路径)
  const hay = i => [i.code, i.title, i.status, statusName.get(i.status), ...list(i.projectIds), ...list(i.reqIds),
    ...[...list(i.projectIds), ...list(i.reqIds)].map(c => byCode.get(c)?.title)].join(' ').toLowerCase()
  const matches = i => {
    if (state.status && i.status !== state.status) return false
    if (!linkOk(i)) return false
    if (state.incomplete && progress(i) >= kinds.length) return false
    const q = state.query.trim().toLowerCase()
    if (!q || hay(i).includes(q)) return true
    const found = docsFor(i).filter(d => exists(d.path) && ((!d.core && d.title.toLowerCase().includes(q)) ||
      content(F()[d.path], d.core ? hintsOf(i, d.key) : null).toLowerCase().includes(q))).map(d => d.path)
    if (found.length) hits.set(i.code, new Set(found))
    return found.length > 0
  }

  // ---- 列表 ----
  const statusSel = i => `<select class="is-st" data-inline="status" data-code="${h(i.code)}" data-st="${h(i.status || 'draft')}" ${readonly ? 'disabled' : ''} aria-label="${h(i.code)} 状态" title="${readonly ? '当前分支只读' : '切换状态'}">${statusList.map(([v, l]) => option(v, l, i.status || 'draft')).join('')}</select>`
  const ops = i => `<button type="button" class="is-ib" data-action="edit" data-code="${h(i.code)}" title="${readonly ? '当前分支只读' : '编辑问题单'}" aria-label="编辑 ${h(i.code)}" ${readonly ? 'disabled' : ''}>${icon('edit')}</button>` +
    `<button type="button" class="is-ib" data-action="copy" data-code="${h(i.code)}" title="复制目录路径" aria-label="复制 ${h(i.code)} 目录路径" ${s.root ? '' : 'disabled'}>${icon('folder')}</button>` +
    `<button type="button" class="is-ib" data-action="newdoc" data-code="${h(i.code)}" title="${readonly ? '当前分支只读' : '新建文档'}" aria-label="为 ${h(i.code)} 新建文档" ${readonly ? 'disabled' : ''}>${icon('newdoc')}</button>` +
    `<button type="button" class="is-ib" data-action="flow" data-code="${h(i.code)}" title="技能工作流" aria-label="${h(i.code)} 的技能工作流">${icon('flow')}</button>`
  const docRowsHtml = i => {
    const hit = hits.get(i.code), dir = `issues/${i.code}/`
    return docsFor(i).map(d => {
      const fill = docFill(i, d)
      const name = d.path.startsWith(dir) ? d.path.slice(dir.length) : d.path
      const note = d.core ? fillLabel[fill] : `${name}${d.legacy ? ' · 历史' : ''}`
      return `<button type="button" class="is-doc${hit?.has(d.path) ? ' is-hit' : ''}" data-action="doc" data-code="${h(i.code)}" data-path="${h(d.path)}" data-fill="${fill}" ${d.path === docPath ? 'aria-current="true"' : ''} title="${h(d.path)}${d.desc ? ` · ${h(d.desc)}` : ''}${d.core ? ` · ${fillLabel[fill]}` : ''}"><i class="is-dot" aria-hidden="true"></i><span class="is-dname">${mark(d.title)}</span><small>${h(note)}</small>${exists(d.path) ? copyIcon(absolute(d.path), '路径') : ''}</button>`
    }).join('') + (readonly ? '' : `<button type="button" class="is-doc is-docadd" data-action="newdoc" data-code="${h(i.code)}">${icon('add')}<span>新建文档</span></button>`)
  }
  const itemHtml = i => {
    const open = expanded.has(i.code) || hits.has(i.code)
    const current = i === selected
    const links = linkSummary(i)
    return `<div class="is-item" data-item="${h(i.code)}"><div class="is-row sf-row${current ? ' is-cur' : ''}">
      <button type="button" class="is-exp" data-action="expand" data-code="${h(i.code)}" aria-expanded="${open}" aria-label="${open ? '收起' : '展开'} ${h(i.code)} 的文档" title="${open ? '收起文档' : '展开文档'}">${icon('arrow')}</button>
      <button type="button" class="is-node" data-action="open" data-code="${h(i.code)}" ${current && !docPath ? 'aria-current="true"' : ''} title="${h(links ? `关联：${links}` : '未关联项目或需求')}">${codeTitle(i.code, i.title, { mark })}${dots(i)}</button>
      <span class="is-ops">${statusSel(i)}${ops(i)}</span></div>
      <div class="is-docs" role="group" aria-label="${h(i.code)} 的文档" ${open ? '' : 'hidden'}>${open ? docRowsHtml(i) : ''}</div></div>`
  }
  let shown = 0
  function listHtml() {
    hits.clear()
    const rows = issues.filter(matches).sort(comparator())
    shown = rows.length
    if (!rows.length) return empty(state.query || state.status || state.link || state.incomplete ? '没有匹配的问题单' : '暂无问题单')
    return rows.map(itemHtml).join('')
  }

  // ---- 详情 ----
  const chip = (action, code, item, pre = '') => item
    ? `<button type="button" class="is-chip" data-action="${action}" data-target="${h(code)}" title="打开 ${h(code)}">${codeTitle(code, item.title, { pre })}</button>`
    : `<span class="is-chip is-missing" title="引用的对象不存在">${h(code)}<small>不存在</small></span>`
  const projectChips = i => list(i.projectIds).map(c => chip('goproject', c, byCode.get(c)?.type === 'project' ? byCode.get(c) : null)).join('')
  const reqChips = i => list(i.reqIds).map(c => { const r = byCode.get(c); return chip('goneed', c, reqTypes.includes(r?.type) ? r : null, r ? rtag(r.type) : '') }).join('')
  const docRows = i => otherDocs(i).map(d => `<div class="is-line"><span>${icon('doc')} ${h(d.label)} <small>${h(d.path.slice(`issues/${i.code}/`.length))}</small></span>
        <span class="is-tools"><button type="button" data-action="doc" data-path="${h(d.path)}" data-code="${h(i.code)}">打开</button></span></div>`).join('') || empty('暂无其他文档')
  const hasSide = typeof docs.mountSide === 'function'
  function head(i) {
    return `<section class="is-card is-head"><div class="is-hrow"><h2 class="is-h">${codeTitle(i.code, i.title)}</h2><div class="is-tools">
        <button type="button" data-action="edit" data-code="${h(i.code)}" ${lock}>${icon('edit')}编辑</button>
        <button type="button" data-action="copy" data-code="${h(i.code)}" ${s.root ? '' : 'disabled'} title="复制问题单目录的绝对路径">${icon('folder')}复制路径</button>
        <button type="button" data-action="newdoc" data-code="${h(i.code)}" ${lock}>${icon('newdoc')}新建文档</button>
        <button type="button" data-action="flow" data-code="${h(i.code)}">${icon('flow')}工作流</button></div></div>
      <div class="is-meta"><span>状态 ${statusSel(i)}</span><span>六段进度 <b data-prog-text>${progress(i)}/${kinds.length}</b></span><span>创建 ${h(stamp(i.createdAt))}</span><span>更新 ${h(stamp(i.updatedAt))}</span></div>
      <div class="is-links"><span class="is-lk">关联项目</span>${projectChips(i) || '<small>未关联</small>'}</div>
      <div class="is-links"><span class="is-lk">关联需求</span>${reqChips(i) || '<small>未关联</small>'}</div></section>`
  }
  const secShell = k => `<section class="is-card is-sec" data-key="${h(k.key)}"></section>`
  function detail(i) {
    if (!i) return panel('问题单详情', empty(issues.length ? '从左侧选择一个问题单' : '点击右上角「新建问题单」开始'))
    const docsCard = `<div class="is-secs">${kinds.map(secShell).join('')}</div>
      <details class="is-card is-other"><summary>其他文档 · <span data-other-count>${otherDocs(i).length}</span></summary>
      <div class="is-bar"><small>历史文档（实施方案、交付结果等）与自定义文档</small><div class="is-tools">
      <button type="button" data-action="newdoc" data-code="${h(i.code)}" ${lock}>${icon('add')}新建文档</button></div></div>
      <div class="is-rows" data-other-rows>${docRows(i)}</div></details>`
    // 右侧栏可用时静态资源在侧栏「静态资源」页签管理；否则保留详情内的资源卡片
    const assetsCard = hasSide ? '' : panel('资源 · assets', `<div class="is-assets" data-assets="${h(i.code)}"><div class="is-empty">正在读取…</div></div>`,
      `<button type="button" data-action="mkdir" data-code="${h(i.code)}" ${lock}>${icon('folder')}新建目录</button>
       <button type="button" data-action="upload" data-code="${h(i.code)}" ${lock}>${icon('upload')}上传文件</button>
       <input type="file" multiple hidden data-upload="${h(i.code)}">`)
    return head(i) + docsCard + assetsCard
  }
  // 文档视图：路径属于选中问题单且文件存在 → docs.mountDoc；核心文档未创建 → 详情并定位到该段
  const docKey = docPath && kinds.find(k => kindPath(selected, k.key) === docPath)?.key
  const mountable = docPath && exists(docPath)
  const docTitle = docPath && (docsFor(selected).find(d => d.path === docPath)?.title || docPath.slice(docPath.lastIndexOf('/') + 1))
  // docs.mountDoc 自带「返回 <编号> 详情」与编辑能力；缺失时只读兜底并给出返回链接
  const docMode = !!(selected && mountable)
  function docView(i) {
    if (typeof docs.mountDoc === 'function') return '<div class="is-dochost" data-dochost></div>'
    const crumb = `<nav class="is-crumb" aria-label="位置"><button type="button" data-action="open" data-code="${h(i.code)}" title="返回问题单详情">${icon('back')}<span>${h(i.code)}</span><span class="is-crumb-t">${h(i.title)}</span></button><small>/</small><b>${h(docTitle)}</b></nav>`
    return crumb + `<section class="is-card"><div class="is-bar"><h3>${h(docTitle)}</h3><div class="is-tools">${copyIcon(absolute(docPath), '路径')}</div></div><div class="is-sbody sf-docs"><article class="sd-md" data-fallback-doc></article></div></section>`
  }
  const main = docMode ? docView(selected) : detail(selected)

  root.innerHTML = `<header class="is-bar is-top"><h2>问题单 · ${issues.length}</h2><div class="is-tools">
      ${readonly ? '<button type="button" data-action="git">切换可写分支</button>' : ''}
      <button type="button" data-action="new" class="primary" ${lock}>${icon('add')}新建问题单</button></div></header>
    <div class="is-layout"><aside class="is-card is-list" aria-label="问题单列表">
      <div class="is-search"><input type="search" aria-label="搜索问题单" placeholder="搜索编号、标题、状态、关联对象、文档正文" value="${h(state.query)}">
      <button type="button" data-action="fold" title="收起全部文档" aria-label="收起全部文档">${icon('fold')}</button></div>
      <div class="is-filters"><label>状态<select data-filter="status">${option('', '全部', state.status)}${statusList.map(([v, l]) => option(v, l, state.status)).join('')}</select></label>
      <label>关联<select data-filter="link">${linkOptions()}</select></label>
      <label>排序<select data-filter="sort">${sorts.map(([v, l]) => option(v, l, state.sort)).join('')}</select></label></div>
      <div class="is-subbar"><label class="is-chk"><input type="checkbox" data-filter="incomplete" ${state.incomplete ? 'checked' : ''}>只看六段未填完的</label><small class="is-count" aria-live="polite"></small></div>
      <nav aria-label="问题单">${listHtml()}</nav></aside>
    <div class="is-stack${docMode ? ' is-docmode' : ''}">${main}</div>
    ${hasSide ? '<div class="is-side"></div>' : ''}</div>`

  const nav = root.querySelector('nav')
  const countBox = root.querySelector('.is-count')
  const paintCount = () => { countBox.textContent = shown === issues.length ? '' : `${shown} / ${issues.length}` }
  paintCount()
  function repaint() {
    memory = { ...memory, query: state.query, status: state.status, link: state.link, sort: state.sort, incomplete: state.incomplete }
    nav.innerHTML = listHtml()
    paintCount()
  }
  root.querySelector('input[type=search]').addEventListener('input', e => { state.query = e.target.value; repaint() })
  root.querySelectorAll('[data-filter]').forEach(sel => sel.onchange = () => {
    state[sel.dataset.filter] = sel.type === 'checkbox' ? sel.checked : sel.value
    repaint()
  })
  nav.addEventListener('scroll', () => { memory.scroll = nav.scrollTop }, { passive: true })
  nav.scrollTop = memory.scroll
  nav.querySelector('.is-row.is-cur')?.scrollIntoView({ block: 'nearest' })

  // ---- 文档 / 侧栏挂载 ----
  let doc, sideApi
  if (selected && mountable) {
    const host = root.querySelector('[data-dochost]')
    if (host) {
      try { doc = docs.mountDoc(host, ctx, docPath, { onSaved: docSaved, onAssetSaved: reloadPastedAssets }) } catch (err) { host.innerHTML = `<div class="is-empty">文档打开失败：${h(err.message || err)}</div>` }
    } else {
      const art = root.querySelector('[data-fallback-doc]')
      if (art) ed.markdown(art, bodyOf(F()[docPath]), esc, false, { docPath, api: ctx.api, onPreviewImage })
    }
  }
  // 右侧栏（工作流 / 静态资源）：收起状态由 docs.mountSide 自行记忆，与需求、项目页共用
  const sideBox = root.querySelector('.is-side')
  if (sideBox) {
    try { sideApi = docs.mountSide(sideBox, ctx, selected, docPath || '', { beforeStatusChange: stopEdit }) } catch (err) { sideBox.innerHTML = `<div class="is-empty">侧栏加载失败：${h(err.message || err)}</div>` }
  }
  function toggleDocs(code, open) {
    const box = nav.querySelector(`.is-item[data-item="${CSS.escape(code)}"]`)
    const issue = issues.find(i => i.code === code)
    if (!box || !issue) return
    const docsBox = box.querySelector('.is-docs'), btn = box.querySelector('.is-exp')
    open ??= docsBox.hidden
    if (open) { expanded.add(code); docsBox.innerHTML = docRowsHtml(issue) } else expanded.delete(code)
    docsBox.hidden = !open
    btn.setAttribute('aria-expanded', String(open))
    btn.setAttribute('aria-label', `${open ? '收起' : '展开'} ${code} 的文档`)
    btn.title = open ? '收起文档' : '展开文档'
  }
  function paintDocs(code) {
    docCache.delete(code)
    const issue = issues.find(i => i.code === code)
    const box = nav.querySelector(`.is-item[data-item="${CSS.escape(code)}"] .is-docs`)
    if (issue && box && !box.hidden) box.innerHTML = docRowsHtml(issue)
  }

  // ---- dialogs ----
  const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${h(value)}" ${attrs}></label>`
  const select = (label, name, options, value) => `<label>${label}<select name="${name}">${options.map(([id, text]) => option(id, text, value)).join('')}</select></label>`
  const projectPicker = ids => `<div class="is-pick"><div class="is-pick-head"><span>关联项目</span><small data-pick-count="projectIds"></small></div>
    <div class="is-picks" role="group" aria-label="关联项目">${projects.map(p => `<label class="is-pk"><input type="checkbox" name="projectIds" value="${h(p.code)}" ${ids.includes(p.code) ? 'checked' : ''}>${codeTitle(p.code, p.title, { pre: rtag('project') })}</label>`).join('') || '<small class="is-pick-none">暂无项目</small>'}</div></div>`
  const reqPicker = ids => {
    const missing = ids.filter(c => !reqTypes.includes(byCode.get(c)?.type))
    return `<div class="is-pick"><div class="is-pick-head"><span>关联需求</span><small data-pick-count="reqIds"></small></div>
    <input type="search" data-pick-filter aria-label="过滤需求" placeholder="过滤编号或标题（IR / SR / AR）">
    <div class="is-picks is-reqs" role="group" aria-label="关联需求">${reqOrder.map(({ item, depth }) => `<label class="is-pk" data-depth="${Math.min(depth, 2)}" data-text="${h(`${item.code} ${item.title}`.toLowerCase())}"><input type="checkbox" name="reqIds" value="${h(item.code)}" ${ids.includes(item.code) ? 'checked' : ''}>${codeTitle(item.code, item.title, { pre: rtag(item.type) })}</label>`).join('') || '<small class="is-pick-none">暂无需求</small>'}
    <small class="is-pick-none" data-pick-empty hidden>没有匹配的需求</small></div>
    ${missing.length ? `<small class="is-warn">以下关联需求已不存在，保存时将移除：${h(missing.join('、'))}</small>` : ''}</div>`
  }
  function modal(name, fields, payload, onsaved, setup) {
    if (readonly) return
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby', 'is-dialog-title')
    dialog.innerHTML = `<form class="is-form"><h2 id="is-dialog-title">${h(name)}</h2>${fields}<div role="alert" class="is-warn"></div><div class="is-tools"><button type="button" data-action="cancel">取消</button><button type="submit" class="primary">保存</button></div></form>`
    root.append(dialog)
    const form = dialog.querySelector('form')
    form.querySelector('[data-action=cancel]').onclick = () => dialog.close()
    dialog.onclose = () => dialog.remove()
    setup?.(form)
    form.onsubmit = async event => {
      event.preventDefault()
      const submit = form.querySelector('[type=submit]')
      if (submit.disabled) return
      submit.disabled = true
      try {
        const data = new FormData(form)
        const get = key => String(data.get(key) ?? '').trim()
        const change = payload(get, data, form)
        if (change) await ctx.save(change)
        dialog.close()
        if (onsaved) onsaved(change)
        ctx.toast('已保存')
      } catch (error) {
        form.querySelector('[role=alert]').textContent = error.message || String(error)
        submit.disabled = false
      }
    }
    dialog.showModal()
  }
  function pickerSetup(form) {
    const counts = () => {
      for (const box of form.querySelectorAll('[data-pick-count]')) {
        const n = form.querySelectorAll(`input[name="${box.dataset.pickCount}"]:checked`).length
        box.textContent = n ? `已选 ${n} 项` : '未选择'
      }
    }
    form.addEventListener('change', e => { if (e.target.matches('input[type=checkbox]')) counts() })
    counts()
    const filter = form.querySelector('[data-pick-filter]')
    if (!filter) return
    filter.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault() })
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase()
      let n = 0
      for (const row of form.querySelectorAll('.is-reqs .is-pk')) {
        const hide = !!q && !row.dataset.text.includes(q)
        row.hidden = hide
        if (!hide) n++
      }
      form.querySelector('[data-pick-empty]').hidden = n > 0
    })
  }
  function issueEditor(item) {
    const current = item || {}
    const fields = `<div class="is-cols">${field('编号', 'code', current.code, item ? 'readonly' : 'required')}${field('标题', 'title', current.title, 'required')}</div>` +
      select('状态', 'status', statusList, current.status || 'draft') +
      projectPicker(list(current.projectIds)) + reqPicker(list(current.reqIds))
    modal(`${item ? '编辑' : '新建'}问题单`, fields, (get, data) => {
      // 保留条目原有字段（含历史 group），只覆盖界面可编辑的字段
      const value = { ...current, type: 'issue', code: get('code'), title: get('title'), status: get('status'),
        projectIds: data.getAll('projectIds').map(String), reqIds: data.getAll('reqIds').map(String).filter(c => reqTypes.includes(byCode.get(c)?.type)) }
      if (!value.code || !value.title) throw Error('编号和标题不能为空')
      if (!item && issues.some(i => i.code === value.code)) throw Error('编号已存在')
      return { op: 'upsert', item: value }
    }, change => ctx.go('issues', change?.item?.code), pickerSetup)
  }
  function newDoc(i, opener) {
    if (typeof docs.newDocDialog === 'function') return docs.newDocDialog(ctx, i, opener)
    modal(`新建文档 · ${i.code}`, field('文件名', 'name', '', 'required placeholder="如 notes，自动补 .md"'), get => {
      const name = get('name').replace(/\.md$/i, '')
      if (!/^[\w][\w.-]*$/.test(name)) throw Error('文件名仅支持字母、数字、下划线、中划线、点，且需以字母数字或下划线开头')
      const path = `issues/${i.code}/${name}.md`
      if (Object.hasOwn(F(), path)) throw Error('同名文档已存在')
      return { op: 'doc', path, text: `# ${name}\n` }
    }, change => change && ctx.go('issues', i.code, change.path))
  }

  // ---- 六段式文档：就地阅读 / 编辑 ----
  const secBox = root.querySelector('.is-secs')
  const secs = new Map([...root.querySelectorAll('.is-sec')].map(n => [n.dataset.key, n]))
  const kindOf = key => kinds.find(k => k.key === key)
  let act = null // 当前唯一处于编辑的卡片：{key,path,draft,timer,dirty,saving,lastText,discard}
  let starting = false
  const managedDoc = path => !exists(path) || (F()[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1') ?? false)
  const canEdit = path => s.writable && managedDoc(path)
  const stampNow = () => new Date().toTimeString().slice(0, 8)
  const assetBase = code => `issues/${code}/assets`

  const assetList = async () => {
    const project = list(selected.projectIds)[0]
    try {
      const r = await ctx.api('assetsAll', project ? { project } : {})
      return list(r?.groups).flatMap(g => list(g.assets).map(a => ({ ...a, path: a.path || `${g.base || ''}${a.rel}`, owner: g.owner })))
    } catch { /* assetsAll 不可用则降级 */ }
    try {
      const r = await ctx.api('assetsList', { code: selected.code })
      const owner = { code: selected.code, type: 'issue', title: selected.title }
      return list(r?.assets || r?.items || r).filter(a => !(a.kind === 'dir' || a.dir)).map(a => {
        const path = a.path || `${assetBase(selected.code)}/${a.name}`
        return { ...a, path, rel: a.rel || path.slice(assetBase(selected.code).length + 1), name: a.name || path.split('/').pop(), owner }
      })
    } catch { return [] }
  }
  const tplText = (i, k) => {
    const pr = byCode.get(list(i.projectIds)[0])
    const dir = pr?.path ? dirOf(pr.path) : ''
    for (const p of [dir && `${dir}templates/${k.key}.md`, `.specflow/templates/${k.key}.md`]) {
      if (p && exists(p)) { const t = bodyOf(F()[p]); if (t.trim()) return t }
    }
    return `# ${k.title}\n`
  }

  function paintSec(key) {
    const sec = secs.get(key), k = kindOf(key)
    if (!sec || !k) return
    const path = kindPath(selected, key), has = exists(path)
    const ok = has && isFilled(selected, key)
    const editing = act?.key === key
    const can = canEdit(path)
    sec.dataset.fill = !has ? 'none' : ok ? 'full' : 'empty'
    sec.classList.toggle('is-editing', editing)
    const label = !has ? '未创建' : ok ? '已填写' : '未填写'
    const tools = editing
      ? `<span class="is-sst" role="status" aria-live="polite"></span><button type="button" class="primary" data-sec="done">完成</button>`
      : `<button type="button" data-sec="copy" title="复制文档路径" aria-label="复制 ${h(k.title)} 路径">${icon('copy')}</button>` +
        (has ? `<button type="button" data-sec="open" title="在中间区域单独打开此文档">${icon('doc')}打开</button>` : '') +
        (docs.canDeleteDoc(s, path) ? `<button type="button" data-sec="delete" title="删除文档" aria-label="删除 ${h(k.title)}">${ed.icon('trash')}删除</button>` : '') +
        (can ? `<button type="button" data-sec="edit">${icon(has ? 'edit' : 'add')}${has ? '编辑' : '创建'}</button>` : `<small>${s.writable ? '非受管文档 · 只读' : '只读'}</small>`)
    sec.innerHTML = `<div class="is-bar"><h3><i class="is-dot" title="${label}"></i>${h(k.title)}<small>${h(label)}${k.desc ? ` · ${h(k.desc)}` : ''}</small></h3><div class="is-tools">${tools}</div></div><div class="is-sbody sf-docs"></div>`
    const box = sec.lastElementChild
    if (editing) return
    if (!has) box.innerHTML = `<div class="is-empty">${can ? `尚未创建，点击「创建」开始填写（${h(path)}）` : '尚未创建'}</div>`
    else if (!ok) box.innerHTML = `<div class="is-empty">${can ? '尚未填写，双击此处或点击「编辑」开始填写' : '尚未填写'}</div>`
    else {
      const article = document.createElement('article')
      article.className = 'sd-md'
      box.append(article)
      ed.markdown(article, bodyOf(F()[path]), esc, false, { docPath: path, api: ctx.api, onPreviewImage })
    }
  }
  const paintOthers = () => {
    const rows = root.querySelector('[data-other-rows]')
    if (!rows) return
    rows.innerHTML = docRows(selected)
    root.querySelector('[data-other-count]').textContent = otherDocs(selected).length
  }
  function updateProgress() {
    if (!selected) return
    sideApi?.refreshFlows?.() // 问题单推荐依赖六段填写情况，随进度一起刷新
    const text = root.querySelector('[data-prog-text]')
    if (text) text.textContent = `${progress(selected)}/${kinds.length}`
    for (const node of root.querySelectorAll(`[data-prog="${CSS.escape(selected.code)}"]`)) {
      const tmp = document.createElement('div')
      tmp.innerHTML = dots(selected)
      node.replaceWith(tmp.firstElementChild)
    }
    paintDocs(selected.code)
  }
  // 中间区 docs.mountDoc 保存成功后回调：只局部刷新左侧该问题单的六段进度点、文档子行状态与右侧推荐，不重绘页面、不打断编辑
  function docSaved(path) {
    if (root.isConnected && selected && String(path).startsWith(`issues/${selected.code}/`)) updateProgress()
  }

  function setSt(kind, msg = '') {
    const box = secs.get(act?.key)?.querySelector('.is-sst')
    if (!box) return
    box.dataset.state = kind
    if (kind === 'error') {
      box.innerHTML = `<button type="button" data-sec="retry" title="${h(msg)}">保存失败（点击重试）</button>`
      return
    }
    box.textContent = kind === 'dirty' ? '未保存…' : kind === 'saving' ? '保存中…' : kind === 'saved' ? `已保存 ${stampNow()}` : '编辑中'
  }
  function schedule() {
    clearTimeout(act.timer)
    act.timer = setTimeout(() => flush().catch(() => {}), 1200)
  }
  function flush(force = false) {
    const a = act
    if (!a) return Promise.resolve(true)
    clearTimeout(a.timer)
    if (!a.draft) return Promise.resolve(true)
    if (a.saving) return a.saving.then(() => flush(force))
    if (!a.dirty && !force) return Promise.resolve(true)
    let text
    try { text = a.draft.read() } catch (err) { setSt('error', err.message); ctx.toast(err.message); return Promise.resolve(false) }
    if (!force && text === a.lastText) { a.dirty = false; setSt('saved'); return Promise.resolve(true) }
    setSt('saving')
    return a.saving = (async () => {
      try {
        await ctx.save({ op: 'doc', path: a.path, text }, { render: false })
        a.lastText = text
        if (act === a && root.isConnected) {
          try { a.dirty = a.draft.read() !== text } catch { a.dirty = true }
          setSt(a.dirty ? 'dirty' : 'saved')
          if (a.dirty) schedule()
        } else a.dirty = false
        updateProgress()
        return true
      } catch (err) {
        a.dirty = true
        if (root.isConnected) { setSt('error', err.message); ctx.toast(`保存失败：${err.message}`) }
        return false
      } finally { a.saving = null }
    })()
  }
  function settleEdit(a, message) {
    return a.settling ||= (async () => {
      while (act === a && !a.discard && (a.saving || a.dirty)) {
        if (await flush()) continue
        if (act !== a) return true
        a.discarding ||= confirmDialog({ title:'放弃未保存的文档修改？', message, confirmLabel:'放弃修改', cancelLabel:'继续编辑', danger:true })
          .then(ok => (a.discard = ok))
          .finally(() => { a.discarding = null })
        if (!(await a.discarding)) return false
      }
      return true
    })().finally(() => { a.settling = null })
  }
  function leave({unloading = false} = {}) {
    const a = act
    if (a?.draft?.imagePending) {
      if (!unloading) ctx.toast(docs.IMAGE_PENDING)
      return false
    }
    if (!a || a.discard || (!a.saving && !a.dirty)) return true
    if (unloading) return false
    return settleEdit(a, '自动保存失败。放弃后将离开当前页面。')
  }
  // 结束当前编辑（先 flush）；返回 false 表示用户拒绝放弃，保持编辑
  async function stopEdit() {
    const a = act
    if (!a) return true
    if (a.draft?.imagePending) { ctx.toast(docs.IMAGE_PENDING); return false }
    if (!(await settleEdit(a, '保存失败。放弃后将退出编辑。'))) return false
    clearTimeout(a.timer)
    if (act !== a) return true
    act = null
    ctx.setGuard(null)
    if (root.isConnected) { paintSec(a.key); updateProgress(); paintOthers() }
    return true
  }
  const finishOpenEditor = () => doc ? doc.done() : stopEdit()
  async function startEdit(key) {
    const k = kindOf(key)
    if (!k || starting || act?.key === key) return
    const path = kindPath(selected, key)
    if (!canEdit(path)) return
    starting = true
    try {
      if (!(await stopEdit())) return
      if (!exists(path)) await ctx.save({ op: 'doc', path, text: tplText(selected, k) }, { render: false })
      if (!root.isConnected) return
      const a = act = { key, path, draft: null, timer: 0, dirty: false, saving: null, lastText: bodyOf(F()[path]), discard: false }
      paintSec(key)
      paintDocs(selected.code)
      const host = secs.get(key).lastElementChild
      const onPasteImage = docs.pasteImageFor(ctx, selected, {
        beforeWrite() {
          if (act !== a || a.settling || a.discard) throw Error('请先完成当前文档操作，再粘贴图片。')
        },
        onSaved: reloadPastedAssets
      })
      a.draft = ed.editor(host, a.lastText, ctx, () => {
        if (act !== a) return
        a.discard = false
        a.dirty = true
        setSt('dirty')
        schedule()
      }, { assets: assetList, docPath: path, onPasteImage, onPreviewImage })
      setSt('idle')
      ctx.setGuard(leave)
      host.scrollIntoView({ block: 'nearest' })
    } catch (err) {
      act = null
      ctx.toast(err.message || String(err))
      paintSec(key)
    } finally { starting = false }
  }
  function previewAsset(href, label, opener) {
    const where = kindPath(selected, opener.closest('.is-sec')?.dataset.key || 'phenomenon')
    let full = href
    try { full = decodeURIComponent(href) } catch { /* 保留原样 */ }
    const path = (ed.resolveAsset || fallbackResolve)(full, where) ?? fallbackResolve(full, where)
    if (!path) return ctx.toast('无法解析资源路径')
    if (typeof docs.assetDialog === 'function') docs.assetDialog(ctx, path, label || path.split('/').pop(), opener)
    else ctx.toast(`资源：${path}`)
  }
  if (selected && secBox) {
    for (const k of kinds) paintSec(k.key)
    // 点了未创建的核心文档：定位到对应段落
    if (docKey && !mountable) {
      const sec = secs.get(docKey)
      if (sec) {
        sec.classList.add('is-focus')
        requestAnimationFrame(() => sec.scrollIntoView({ block: 'start' }))
        setTimeout(() => sec.classList.remove('is-focus'), 1600)
      }
    }
    secBox.addEventListener('mousedown', e => {
      if (act?.draft?.imagePending && e.target.closest('[data-sec=done],[data-sec=edit],[data-sec=open]')) e.preventDefault()
    })
    secBox.addEventListener('click', async e => {
      const chipEl = e.target.closest('a.sd-chip')
      if (chipEl) {
        e.preventDefault()
        if (!act || !chipEl.closest('[contenteditable=true]')) previewAsset(chipEl.getAttribute('href') || '', chipEl.textContent.trim(), chipEl)
        return
      }
      const btn = e.target.closest('button[data-sec]')
      const sec = e.target.closest('.is-sec')
      if (!btn || !sec) return
      try {
        switch (btn.dataset.sec) {
          case 'edit': return await startEdit(sec.dataset.key)
          case 'done': return await stopEdit()
          case 'retry': return void await flush(true)
          case 'copy': return await ctx.copy(absolute(kindPath(selected, sec.dataset.key)))
          case 'open': return ctx.go('issues', selected.code, kindPath(selected, sec.dataset.key))
          case 'delete': {
            const key = sec.dataset.key
            btn.disabled = true
            try {
              if (!(await docs.deleteDoc(ctx, kindPath(selected, key), { name: kindOf(key).title, source: sec })) || !sec.isConnected) return
              paintSec(key)
              updateProgress()
              sec.querySelector('[data-sec=edit]')?.focus({ preventScroll:true })
            } finally {
              btn.disabled = false
              if (btn.isConnected && document.activeElement === document.body) btn.focus({ preventScroll:true })
            }
            return
          }
        }
      } catch (err) { ctx.toast(err.message) }
    })
    secBox.addEventListener('dblclick', e => {
      if (e.target.closest('a,button,.sd-img')) return
      const sec = e.target.closest('.is-sec')
      if (sec && act?.key !== sec.dataset.key && e.target.closest('.is-sbody')) startEdit(sec.dataset.key)
    })
    secBox.addEventListener('keydown', e => {
      if (act && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && e.target.closest('.is-sec.is-editing')) {
        e.preventDefault()
        flush(true).then(ok => ok && ctx.toast('已保存')).catch(err => ctx.toast(err.message))
      }
    })
    secBox.addEventListener('focusout', e => {
      const host = act && secs.get(act.key)
      if (host && host.contains(e.target) && !host.contains(e.relatedTarget) && host.querySelector('.is-sst')?.dataset.state !== 'error') flush().catch(() => {})
    })
    document.addEventListener('visibilitychange', function hide() {
      if (!root.isConnected) return document.removeEventListener('visibilitychange', hide)
      if (document.hidden && act?.dirty) flush().catch(() => {})
    })
    // 新建问题单后，后端会自动生成 6 篇文档，s.files 稍后才同步；等待并就地补齐
    const missing = () => kinds.some(k => !exists(kindPath(selected, k.key)))
    if (missing() && Date.now() - (Date.parse(selected.createdAt) || 0) < 120000) {
      ;(async () => {
        for (const wait of [500, 1200, 2500, 4000]) {
          await new Promise(r => setTimeout(r, wait))
          if (!root.isConnected) break
          if (missing()) {
            try {
              const n = await ctx.api('state')
              const dir = `issues/${selected.code}/`
              for (const p of Object.keys(n?.files || {})) if (p.startsWith(dir) && !exists(p)) (s.files ||= {})[p] = n.files[p]
            } catch { /* 下次重试 */ }
          }
          if (!root.isConnected) break
          hintCache.clear()
          for (const k of kinds) if (act?.key !== k.key && secs.get(k.key)?.dataset.fill === 'none') paintSec(k.key)
          updateProgress()
          paintOthers()
          if (!missing()) break
        }
      })()
    }
  }

  // ---- assets（仅在没有右侧栏时显示于详情） ----
  async function loadAssets(box) {
    const code = box.dataset.assets
    try {
      const result = await ctx.api('assetsList', { code })
      if (!box.isConnected) return
      const entries = list(result?.assets || result?.items || result)
      if (!entries.length) {
        box.innerHTML = empty('暂无资源文件，可上传或新建目录')
        return
      }
      box.innerHTML = entries.map(f => {
        const path = f.path || f.name
        return `<div class="is-line"><span>${icon(f.kind === 'dir' || f.dir ? 'folder' : 'doc')} ${h(f.name || path)}</span>
          <span class="is-tools"><small>${f.kind === 'dir' || f.dir ? '目录' : size(f.size || 0)}</small>
          <button type="button" data-action="arename" data-code="${h(code)}" data-path="${h(path)}" ${lock}>重命名</button>
          <button type="button" data-action="adelete" data-code="${h(code)}" data-path="${h(path)}" ${lock}>删除</button></span></div>`
      }).join('')
    } catch (error) {
      if (box.isConnected) box.innerHTML = `<div class="is-empty">资源服务暂不可用：${h(error.message)}</div>`
    }
  }
  for (const box of root.querySelectorAll('[data-assets]')) loadAssets(box)
  const reloadAssets = code => {
    const box = root.querySelector(`[data-assets="${CSS.escape(code)}"]`)
    if (box) { box.innerHTML = '<div class="is-empty">正在读取…</div>'; loadAssets(box) }
  }
  function reloadPastedAssets() {
    if (!root.isConnected) return
    if (sideApi) sideApi.reloadAssets()
    else if (selected) reloadAssets(selected.code)
  }
  async function uploadFiles(code, fileList) {
    if (!fileList?.length) return
    try {
      for (const file of [...fileList].slice(0, 16)) {
        const { base64 } = await encode(file)
        await ctx.save({ op: 'asset', action: 'write', path: `${assetBase(code)}/${file.name}`, base64 }, { render: false })
      }
      ctx.toast('上传完成')
    } catch (error) { ctx.toast(error.message) }
    if (root.isConnected) reloadAssets(code)
  }

  // ---- events ----
  root.addEventListener('change', async e => {
    const inline = e.target.closest('[data-inline]')
    if (!inline) return
    const issue = issues.find(i => i.code === inline.dataset.code)
    if (!issue || readonly) return
    inline.dataset.st = inline.value
    inline.disabled = true
    const revert = () => {
      inline.disabled = false
      inline.value = issue.status || 'draft'
      inline.dataset.st = inline.value
    }
    try {
      if (!(await finishOpenEditor())) return revert()
      await ctx.save({ op: 'upsert', item: { ...issue, status: inline.value } })
      ctx.toast(`${issue.code} 状态已改为「${statusName.get(inline.value) || inline.value}」`)
    } catch (error) {
      ctx.toast(error.message)
      revert()
    }
  })
  root.addEventListener('click', async e => {
    const btn = e.target.closest('button[data-action]')
    if (!btn || btn.disabled || !root.contains(btn) || btn.closest('dialog')) return
    const { action, code } = btn.dataset
    const issue = issues.find(i => i.code === code)
    try {
      if (['edit', 'new', 'newdoc'].includes(action) && !(await finishOpenEditor())) return
      switch (action) {
        case 'open': return ctx.go('issues', code)
        case 'expand': return toggleDocs(code)
        case 'doc': return ctx.go('issues', code, btn.dataset.path)
        case 'new': return issueEditor(null)
        case 'edit': return issue && issueEditor(issue)
        case 'newdoc': return issue && newDoc(issue, btn)
        case 'flow': return ctx.go('skills', code)
        case 'goproject': return ctx.go('projects', btn.dataset.target)
        case 'goneed': return ctx.go('needs', btn.dataset.target)
        case 'git': return ctx.go('git')
        case 'fold':
          for (const c of [...expanded]) toggleDocs(c, false)
          expanded.clear()
          return
        case 'copy': return await ctx.copy(absolute(`issues/${code}/`))
        case 'mkdir': {
          const name = await promptDialog({ title:'新建资源目录', message:'可含相对路径，如 images/2024。', label:'目录名称', confirmLabel:'创建目录' })
          if (!name?.trim() || !root.isConnected) return
          if (/[\\]|\.\./.test(name)) return ctx.toast('目录名称不能包含反斜杠或 ..')
          try {
            await ctx.save({ op: 'asset', action: 'mkdir', path: `${assetBase(code)}/${name.trim().replace(/^\/+|\/+$/g, '')}` }, { render: false })
            ctx.toast('目录已创建')
          } catch (error) { ctx.toast(error.message) }
          return reloadAssets(code)
        }
        case 'upload': {
          const input = root.querySelector(`input[data-upload="${CSS.escape(code)}"]`)
          input.onchange = () => { uploadFiles(code, input.files); input.value = '' }
          return input.click()
        }
        case 'arename': {
          const from = btn.dataset.path
          const name = await promptDialog({ title:'重命名资源', label:'新的名称或相对路径', value:from.split('/').pop(), confirmLabel:'重命名' })
          if (!name?.trim() || name.trim() === from.split('/').pop() || !root.isConnected) return
          if (/[\\]|\.\./.test(name)) return ctx.toast('名称不能包含反斜杠或 ..')
          const baseDir = from.slice(0, from.lastIndexOf('/') + 1)
          try {
            await ctx.save({ op: 'asset', action: 'rename', path: from, to: baseDir + name.trim() }, { render: false })
            ctx.toast('已重命名')
          } catch (error) { ctx.toast(error.message) }
          return reloadAssets(code)
        }
        case 'adelete': {
          const path = btn.dataset.path
          if (!(await confirmDialog({ title:'删除资源？', message:`${path}\n该操作不可撤销。`, confirmLabel:'删除资源', danger:true })) || !root.isConnected) return
          try {
            await ctx.save({ op: 'asset', action: 'delete', path }, { render: false })
            ctx.toast('已删除')
          } catch (error) { ctx.toast(error.message) }
          return reloadAssets(code)
        }
      }
    } catch (error) { ctx.toast(error.message) }
  })
  // 资源卡片拖拽上传
  root.addEventListener('dragover', e => {
    const box = e.target.closest('[data-assets]')
    if (box && !readonly && e.dataTransfer.types?.includes('Files')) { e.preventDefault(); box.classList.add('is-over') }
  })
  root.addEventListener('dragleave', e => {
    const box = e.target.closest('[data-assets]')
    if (box && !box.contains(e.relatedTarget)) box.classList.remove('is-over')
  })
  root.addEventListener('drop', e => {
    const box = e.target.closest('[data-assets]')
    if (!box || readonly) return
    if (e.dataTransfer.files?.length) {
      e.preventDefault()
      box.classList.remove('is-over')
      uploadFiles(box.dataset.assets, e.dataTransfer.files)
    }
  })
}
