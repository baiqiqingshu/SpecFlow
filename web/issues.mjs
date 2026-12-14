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
  ['status', '状态']
]
const list = value => Array.isArray(value) ? value : []
const size = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`
const stamp = value => {
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toLocaleString() : (value || '—')
}
const docs = [
  ['plan', '实施方案'],
  ['delivery', '交付结果'],
  ['cases-delta', '测试用例变更']
]
const icons = {
  add: 'M5 12h14M12 5v14', fold: 'M5 3l7 6 7-6M5 21l7-6 7 6', edit: 'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6', folder: 'M3 5h6l2 2h10v12H3z',
  doc: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4', copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5', rename: 'M4 7V4h16v3M12 4v13m-3 3h6', arrow: 'M9 5l7 7-7 7'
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

// module-level memory for filters, survives refresh-driven re-render
let memory = { query: '', status: '', sort: 'updated-desc' }

export function render(el, ctx) {
  const { s, esc } = ctx
  const h = value => esc(String(value ?? ''))
  const root = document.createElement('div')
  root.className = 'issues'
  el.replaceChildren(root)
  const items = list(s.items)
  const issues = items.filter(i => i.type === 'issue')
  const groups = items.filter(i => i.type === 'igroup')
  const projects = items.filter(i => i.type === 'project')
  const byCode = new Map(items.map(i => [i.code, i]))
  const readonly = !s.writable
  const lock = readonly ? 'disabled title="当前分支只读"' : ''
  const files = s.files || {}
  const sep = (s.root || '').includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/, '') + sep + p.replaceAll('/', sep)
  const state = { query: memory.query, status: memory.status, sort: memory.sort }
  const selected = issues.find(i => i.code === ctx.code) || null

  const tag = st => `<span class="is-tag" data-st="${h(st)}">${h(statusName.get(st) || st || '未设置')}</span>`
  const empty = text => `<div class="is-empty">${h(text)}</div>`
  const panel = (name, content, tools = '') => `<section class="is-card"><div class="is-bar"><h3>${h(name)}</h3><div class="is-tools">${tools}</div></div>${content}</section>`
  const option = (value, label, current) => `<option value="${h(value)}" ${value === current ? 'selected' : ''}>${h(label)}</option>`

  // ---- filtering / sorting ----
  const time = (i, key) => Date.parse(i[key]) || 0
  const comparator = {
    'updated-desc': (a, b) => time(b, 'updatedAt') - time(a, 'updatedAt'),
    'updated-asc': (a, b) => time(a, 'updatedAt') - time(b, 'updatedAt'),
    'created-desc': (a, b) => time(b, 'createdAt') - time(a, 'createdAt'),
    'created-asc': (a, b) => time(a, 'createdAt') - time(b, 'createdAt'),
    'status': (a, b) => (statusOrder.get(a.status) ?? 99) - (statusOrder.get(b.status) ?? 99) || time(b, 'updatedAt') - time(a, 'updatedAt')
  }[state.sort]
  const matches = i => {
    if (state.status && i.status !== state.status) return false
    const q = state.query.trim().toLowerCase()
    if (!q) return true
    return [i.code, i.title, i.status, statusName.get(i.status)].join(' ').toLowerCase().includes(q)
  }
  const visible = issues.filter(matches).sort(comparator)

  // ---- tree ----
  const groupChildren = new Map() // parent code -> igroup[]
  const topGroups = []
  for (const g of groups) {
    const p = g.parent && byCode.get(g.parent)?.type === 'igroup' ? g.parent : ''
    if (!p) topGroups.push(g)
    else {
      if (!groupChildren.has(p)) groupChildren.set(p, [])
      groupChildren.get(p).push(g)
    }
  }
  const byGroup = new Map()
  const ungrouped = []
  for (const i of visible) {
    if (i.group && byCode.get(i.group)?.type === 'igroup') {
      if (!byGroup.has(i.group)) byGroup.set(i.group, [])
      byGroup.get(i.group).push(i)
    } else ungrouped.push(i)
  }
  const issueNode = i => `<div class="is-branch"><button type="button" class="is-node is-issue" data-action="open" data-code="${h(i.code)}" aria-current="${i === selected}" ${readonly ? '' : `draggable="true" data-drag="${h(i.code)}"`}><span class="is-icode">${h(i.code)}</span><span class="is-ititle">${h(i.title)}</span>${tag(i.status)}</button></div>`
  const groupOps = g => readonly ? '' : `<span class="is-gops">
    <button type="button" data-action="newsub" data-code="${h(g.code)}" title="新增子分组" aria-label="在 ${h(g.code)} 下新增子分组">${icon('add')}</button>
    <button type="button" data-action="rename" data-code="${h(g.code)}" title="改名" aria-label="重命名分组 ${h(g.code)}">${icon('edit')}</button>
    <button type="button" data-action="delgroup" data-code="${h(g.code)}" title="删除" aria-label="删除分组 ${h(g.code)}">${icon('trash')}</button></span>`
  function groupNode(g, depth, trail) {
    if (trail.has(g.code)) return ''
    const next = new Set(trail).add(g.code)
    const kids = (groupChildren.get(g.code) || []).map(k => groupNode(k, depth + 1, next)).join('')
    const members = (byGroup.get(g.code) || []).map(issueNode).join('')
    const body = kids + members
    const total = (byGroup.get(g.code) || []).length
    // when filtering, hide empty groups that don't match anything below
    if ((state.query || state.status) && !body) return ''
    const toggle = body ? `<button type="button" class="is-toggle" data-action="toggle" aria-expanded="true" aria-label="折叠 ${h(g.code)}">${icon('arrow')}</button>` : ''
    return `<div class="is-branch">${toggle}<div class="is-node is-gnode" data-drop="${h(g.code)}"><span class="is-glabel">${icon('folder')}<b>${h(g.code)}</b> ${h(g.title)}<small>${total} 项</small></span>${groupOps(g)}</div></div>${body ? `<div class="is-sub">${body}</div>` : ''}`
  }
  function tree() {
    const html = topGroups.map(g => groupNode(g, 0, new Set())).join('') + ungrouped.map(issueNode).join('')
    const zone = readonly ? '' : `<div class="is-unassign" data-drop="">拖到此处取消分组</div>`
    return (html || empty(state.query || state.status ? '没有匹配的问题单' : '暂无问题单')) + (issues.length ? zone : '')
  }

  // ---- detail ----
  const docRows = i => {
    const dir = `issues/${i.code}/`
    const fixed = docs.map(([key, label]) => ({ key, label, path: `${dir}${key}.md`, fixed: true }))
    const extra = Object.keys(files)
      .filter(p => p.startsWith(dir) && /\.md$/i.test(p) && !p.slice(dir.length).includes('/') && !fixed.some(f => f.path === p))
      .sort()
      .map(p => ({ key: p.slice(dir.length).replace(/\.md$/i, ''), label: p.slice(dir.length), path: p, fixed: false }))
    return [...fixed, ...extra].map(d => {
      const exists = Object.hasOwn(files, d.path)
      return `<div class="is-line"><span>${icon('doc')} ${h(d.label)}${d.fixed ? '' : ` <small>${h(d.key)}</small>`}</span>
        <span class="is-tools"><small class="${exists ? '' : 'is-warn'}">${exists ? '已创建' : '未创建'}</small>
        <button type="button" data-action="opendoc" data-path="${h(d.path)}" data-code="${h(i.code)}">打开编辑</button></span></div>`
    }).join('') || empty('暂无文档')
  }
  function detail(i) {
    if (!i) return panel('问题单详情', empty(issues.length ? '从左侧选择一个问题单' : '点击右上角「新建问题单」开始'))
    const group = byCode.get(i.group)
    const linked = list(i.projectIds).map(c => byCode.get(c)).filter(Boolean)
    const statusSelect = `<select data-inline="status" data-code="${h(i.code)}" ${lock} aria-label="修改状态">${statusList.map(([v, l]) => option(v, l, i.status || 'draft')).join('')}</select>`
    const head = `<section class="is-card"><div class="is-bar"><div>${tag(i.status)}</div><div class="is-tools">
        <button type="button" data-action="edit" data-code="${h(i.code)}" ${lock}>${icon('edit')}编辑</button>
        <button type="button" data-action="copy" data-code="${h(i.code)}" ${s.root ? '' : 'disabled'}>${icon('copy')}复制路径</button>
        <button type="button" data-action="docs" data-code="${h(i.code)}">文档中心</button></div></div>
      <h2><b>${h(i.code)}</b> ${h(i.title)}</h2>
      <div class="is-meta">状态 ${statusSelect}　所属分组：${h(group ? `${group.code} ${group.title}` : '未分组')}</div>
      <div class="is-meta">关联项目：${linked.map(p => `${h(p.code)} ${h(p.title)}`).join('、') || '—'}</div>
      <div class="is-meta">创建：${h(stamp(i.createdAt))}　更新：${h(stamp(i.updatedAt))}</div></section>`
    const docsCard = panel('文档', `<div class="is-rows">${docRows(i)}</div>`,
      `<button type="button" data-action="newdoc" data-code="${h(i.code)}" ${lock}>${icon('add')}新建文档</button>`)
    const assetsCard = panel('资源 · assets', `<div class="is-assets" data-assets="${h(i.code)}"><div class="is-empty">正在读取…</div></div>`,
      `<button type="button" data-action="mkdir" data-code="${h(i.code)}" ${lock}>${icon('folder')}新建目录</button>
       <button type="button" data-action="upload" data-code="${h(i.code)}" ${lock}>${icon('upload')}上传文件</button>
       <input type="file" multiple hidden data-upload="${h(i.code)}">`)
    return head + docsCard + assetsCard
  }

  root.innerHTML = `<header class="is-bar"><h2>问题单 · ${issues.length}</h2><div class="is-tools">
      ${readonly ? '<button type="button" data-action="git">切换可写分支</button>' : ''}
      <button type="button" data-action="newgroup" ${lock}>${icon('folder')}新增分组</button>
      <button type="button" data-action="new" class="primary" ${lock}>${icon('add')}新建问题单</button></div></header>
    <div class="is-layout"><aside class="is-card"><div class="is-search"><input type="search" aria-label="搜索问题单" placeholder="搜索编号、标题、状态" value="${h(state.query)}">
      <button type="button" data-action="fold" title="全部折叠" aria-label="全部折叠">${icon('fold')}</button></div>
      <div class="is-filters"><label>状态<select data-filter="status">${option('', '全部', state.status)}${statusList.map(([v, l]) => option(v, l, state.status)).join('')}</select></label>
      <label>排序<select data-filter="sort">${sorts.map(([v, l]) => option(v, l, state.sort)).join('')}</select></label></div>
      <nav aria-label="问题单树">${tree()}</nav></aside>
    <div class="is-stack">${detail(selected)}</div></div>`

  const nav = root.querySelector('nav')
  function repaint() {
    memory.query = state.query
    memory.status = state.status
    memory.sort = state.sort
    nav.innerHTML = tree()
  }
  root.querySelector('input[type=search]').addEventListener('input', e => { state.query = e.target.value; repaint() })
  root.querySelectorAll('[data-filter]').forEach(sel => sel.onchange = () => {
    state[sel.dataset.filter] = sel.value
    repaint()
  })

  // ---- dialogs ----
  const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${h(value)}" ${attrs}></label>`
  const select = (label, name, options, value) => `<label>${label}<select name="${name}">${options.map(([id, text]) => option(id, text, value)).join('')}</select></label>`
  const checks = ids => `<div>关联项目<div class="is-checks">${projects.map(p => `<label><input type="checkbox" name="projectIds" value="${h(p.code)}" ${ids.includes(p.code) ? 'checked' : ''}><b>${h(p.code)}</b> ${h(p.title)}</label>`).join('') || '<small>暂无项目</small>'}</div></div>`
  function groupOptions(value) {
    const rows = [['', '未分组']]
    const walk = (list, depth, trail) => {
      for (const g of list) {
        if (trail.has(g.code)) continue
        rows.push([g.code, `${'　'.repeat(depth)}${g.code} ${g.title}`])
        walk(groupChildren.get(g.code) || [], depth + 1, new Set(trail).add(g.code))
      }
    }
    walk(topGroups, 0, new Set())
    return select('所属分组', 'group', rows, value || '')
  }
  function modal(name, fields, payload, onsaved) {
    if (readonly) return
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby', 'is-dialog-title')
    dialog.innerHTML = `<form class="is-form"><h2 id="is-dialog-title">${h(name)}</h2>${fields}<div role="alert" class="is-warn"></div><div class="is-tools"><button type="button" data-action="cancel">取消</button><button type="submit" class="primary">保存</button></div></form>`
    root.append(dialog)
    const form = dialog.querySelector('form')
    form.querySelector('[data-action=cancel]').onclick = () => dialog.close()
    dialog.onclose = () => dialog.remove()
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
  function issueEditor(item) {
    const current = item || {}
    const fields = `<div class="is-cols">${field('编号', 'code', current.code, item ? 'readonly' : 'required')}${field('标题', 'title', current.title, 'required')}</div>` +
      select('状态', 'status', statusList, current.status || 'draft') +
      groupOptions(current.group) + checks(list(current.projectIds))
    modal(`${item ? '编辑' : '新建'}问题单`, fields, (get, data) => {
      const value = { ...current, type: 'issue', code: get('code'), title: get('title'), status: get('status'), group: get('group'), projectIds: data.getAll('projectIds') }
      if (!value.code || !value.title) throw Error('编号和标题不能为空')
      if (!item && issues.some(i => i.code === value.code)) throw Error('编号已存在')
      if (value.group && !groups.some(g => g.code === value.group)) throw Error('所选分组不存在')
      return { op: 'upsert', item: value }
    }, change => ctx.go('issues', change?.item?.code))
  }
  function groupEditor(g, parent) {
    modal(g ? `重命名分组 · ${g.code}` : '新增分组', field('分组名称', 'title', g?.title, 'required'), get => {
      const title = get('title')
      if (!title) throw Error('分组名称不能为空')
      if (g) return { op: 'upsert', item: { ...g, title } }
      let max = 0
      for (const x of groups) {
        const m = /^IG(\d+)$/i.exec(x.code)
        if (m) max = Math.max(max, +m[1])
      }
      let code = `IG${max + 1}`, n = max + 1
      while (byCode.has(code)) code = `IG${++n}`
      return { op: 'upsert', item: { type: 'igroup', code, title, parent: parent || '' } }
    })
  }
  function newDoc(i) {
    modal(`新建文档 · ${i.code}`, field('文件名', 'name', '', 'required placeholder="如 notes，自动补 .md"'), get => {
      let name = get('name').replace(/\.md$/i, '')
      if (!/^[\w][\w.-]*$/.test(name)) throw Error('文件名仅支持字母、数字、下划线、中划线、点，且需以字母数字或下划线开头')
      const path = `issues/${i.code}/${name}.md`
      if (Object.hasOwn(files, path)) throw Error('同名文档已存在')
      return { op: 'doc', path, text: `# ${name}\n` }
    }, change => change && ctx.go('docs', i.code, change.path))
  }

  // ---- inline mutations ----
  async function move(issue, group) {
    if ((issue.group || '') === group) return
    await ctx.save({ op: 'upsert', item: { ...issue, group } })
    ctx.toast(group ? `已移动到分组 ${group}` : '已取消分组')
  }
  async function removeGroup(g) {
    const members = issues.filter(i => i.group === g.code).length
    const subs = groups.filter(x => x.parent === g.code).length
    if (!window.confirm(`确定删除分组「${g.code} ${g.title}」？${members ? `\n组内 ${members} 个问题单将移回未分组。` : ''}${subs ? `\n包含 ${subs} 个子分组，请先移除子分组。` : ''}`)) return
    if (subs) return ctx.toast('请先删除或移动子分组')
    await ctx.save({ op: 'delete', code: g.code })
    ctx.toast('分组已删除')
  }

  // ---- assets ----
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
  const assetBase = code => `issues/${code}/assets`
  async function uploadFiles(code, fileList) {
    if (!fileList?.length) return
    try {
      for (const file of [...fileList].slice(0, 16)) {
        const { base64 } = await encode(file)
        await ctx.save({ op: 'asset', action: 'write', path: `${assetBase(code)}/${file.name}`, base64 })
      }
      ctx.toast('上传完成')
    } catch (error) { ctx.toast(error.message) }
    if (root.isConnected) reloadAssets(code)
  }

  // ---- drag & drop ----
  let dragCode = null
  root.addEventListener('dragstart', e => {
    const node = e.target.closest('[data-drag]')
    if (!node || readonly) { dragCode = null; return }
    dragCode = node.dataset.drag
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', dragCode)
  })
  root.addEventListener('dragend', () => {
    dragCode = null
    for (const n of root.querySelectorAll('.is-over')) n.classList.remove('is-over')
  })
  root.addEventListener('dragover', e => {
    if (!dragCode) return
    const zone = e.target.closest('[data-drop]')
    if (!zone || !nav.contains(zone)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    zone.classList.add('is-over')
  })
  root.addEventListener('dragleave', e => {
    const zone = e.target.closest('[data-drop]')
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('is-over')
  })
  root.addEventListener('drop', async e => {
    const zone = e.target.closest('[data-drop]')
    for (const n of root.querySelectorAll('.is-over')) n.classList.remove('is-over')
    if (!zone || !dragCode || readonly || !nav.contains(zone)) return
    e.preventDefault()
    const issue = issues.find(i => i.code === dragCode)
    dragCode = null
    if (!issue) return
    try { await move(issue, zone.dataset.drop || '') }
    catch (error) { ctx.toast(error.message) }
  })

  // ---- events ----
  root.addEventListener('change', async e => {
    const inline = e.target.closest('[data-inline]')
    if (!inline) return
    const issue = issues.find(i => i.code === inline.dataset.code)
    if (!issue || readonly) return
    inline.disabled = true
    try {
      await ctx.save({ op: 'upsert', item: { ...issue, status: inline.value } })
      ctx.toast('状态已更新')
    } catch (error) {
      ctx.toast(error.message)
      inline.disabled = false
      inline.value = issue.status || 'draft'
    }
  })
  root.addEventListener('click', async e => {
    const btn = e.target.closest('button[data-action]')
    if (!btn || btn.disabled) return
    const { action, code } = btn.dataset
    const issue = issues.find(i => i.code === code)
    const group = groups.find(g => g.code === code)
    try {
      switch (action) {
        case 'open': return ctx.go('issues', code)
        case 'new': return issueEditor(null)
        case 'edit': return issueEditor(issue)
        case 'newgroup': return groupEditor(null, '')
        case 'newsub': return groupEditor(null, code)
        case 'rename': return groupEditor(group)
        case 'delgroup': return await removeGroup(group)
        case 'newdoc': return newDoc(issue)
        case 'docs': return ctx.go('docs', code)
        case 'opendoc': return ctx.go('docs', code, btn.dataset.path)
        case 'git': return ctx.go('git')
        case 'fold':
          for (const toggle of nav.querySelectorAll('.is-toggle[aria-expanded=true]')) toggle.click()
          return
        case 'toggle': {
          const sub = btn.parentElement.nextElementSibling
          if (!sub?.classList.contains('is-sub')) return
          sub.hidden = !sub.hidden
          btn.setAttribute('aria-expanded', String(!sub.hidden))
          return
        }
        case 'copy': {
          const dir = `issues/${code}/`
          return await ctx.copy(absolute(dir))
        }
        case 'mkdir': {
          const name = window.prompt('目录名称（可含相对路径，如 images/2024）')
          if (!name?.trim()) return
          if (/[\\]|\.\./.test(name)) return ctx.toast('目录名称不能包含反斜杠或 ..')
          try {
            await ctx.save({ op: 'asset', action: 'mkdir', path: `${assetBase(code)}/${name.trim().replace(/^\/+|\/+$/g, '')}` })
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
          const name = window.prompt('新的名称或相对路径', from.split('/').pop())
          if (!name?.trim() || name.trim() === from.split('/').pop()) return
          if (/[\\]|\.\./.test(name)) return ctx.toast('名称不能包含反斜杠或 ..')
          const baseDir = from.slice(0, from.lastIndexOf('/') + 1)
          try {
            await ctx.save({ op: 'asset', action: 'rename', path: from, to: baseDir + name.trim() })
            ctx.toast('已重命名')
          } catch (error) { ctx.toast(error.message) }
          return reloadAssets(code)
        }
        case 'adelete': {
          const path = btn.dataset.path
          if (!window.confirm(`确定删除 ${path}？该操作不可撤销。`)) return
          try {
            await ctx.save({ op: 'asset', action: 'delete', path })
            ctx.toast('已删除')
          } catch (error) { ctx.toast(error.message) }
          return reloadAssets(code)
        }
      }
    } catch (error) { ctx.toast(error.message) }
  })
  // asset drag-drop upload onto the assets card
  root.addEventListener('dragover', e => {
    const box = e.target.closest('[data-assets]')
    if (box && !readonly && !dragCode) { e.preventDefault(); box.classList.add('is-over') }
  })
  root.addEventListener('dragleave', e => {
    const box = e.target.closest('[data-assets]')
    if (box && !box.contains(e.relatedTarget)) box.classList.remove('is-over')
  })
  root.addEventListener('drop', e => {
    const box = e.target.closest('[data-assets]')
    if (!box || readonly || dragCode) return
    if (e.dataTransfer.files?.length) {
      e.preventDefault()
      box.classList.remove('is-over')
      uploadFiles(box.dataset.assets, e.dataTransfer.files)
    }
  })
}
