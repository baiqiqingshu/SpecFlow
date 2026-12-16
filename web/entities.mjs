let filterStatus = ''
let sortMode = 'updated-desc'

export const states = new Map([['draft','草稿'], ['analyzing','分析中'], ['developing','开发中'], ['paused','挂起'], ['done','已完成'], ['archived','已归档']])
const labels = { project: '项目', ir: '初始需求', sr: '系统需求', ar: '分配需求' }
const next = { ir: 'sr', sr: 'ar' }
const parentType = { sr: 'ir', ar: 'sr' }
const list = value => value || []

export function render(el, ctx) {
  const { s, page } = ctx
  const h = value => ctx.esc(String(value ?? ''))
  const items = s.items || []
  const projects = items.filter(i => i.type === 'project')
  const needs = items.filter(i => ['ir', 'sr', 'ar'].includes(i.type))
  const cases = items.filter(i => i.type === 'case')
  const byCode = new Map(items.map(i => [i.code, i]))
  const children = item => needs.filter(i => i.parent === item.code && i.type === next[item.type])
  const ars = needs.filter(i => i.type === 'ar')
  const descendants = new Map(needs.map(i => [i.code, []]))
  for (const ar of ars) {
    const sr = byCode.get(ar.parent)
    descendants.get(ar.parent)?.push(ar)
    descendants.get(sr?.parent)?.push(ar)
  }
  const projectIds = i => i.type === 'ar' ? list(i.projectIds) :
    [...new Set(descendants.get(i.code).flatMap(ar => list(ar.projectIds)))]
  const linked = project => needs.filter(i => projectIds(i).includes(project.code))
  const isProject = page === 'projects'
  const rows = isProject ? projects : needs
  const selected = rows.find(i => i.code === ctx.code) || rows[0]
  const treeName = isProject ? '项目列表' : '需求树'
  const lock = s.writable ? '' : 'disabled title="当前分支只读"'
  const icon = d => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`
  const plus = icon('M5 12h14M12 5v14')
  const action = (key, text, code = '', primary = false, write = false) =>
    `<button type="button" data-action="${key}" data-code="${h(code)}" class="${primary ? 'primary' : ''}" ${write ? lock : ''}>${key.startsWith('new-') || key === 'append' ? plus : ''}${h(text)}</button>`
  const add = (type, parent = '', primary = true) => action(`new-${type}`, `新建${type === 'project' ? '项目' : type.toUpperCase()}`, parent, primary, true)
  const tag = (value, statusKey = '') => `<span class="en-tag"${statusKey ? ` data-status="${h(statusKey)}"` : ''}>${h(value)}</span>`
  const empty = text => `<div class="en-empty">${h(text)}</div>`
  const title = i => `<b>${h(i.code)}</b> ${h(i.title)}`
  const status = i => states.get(i.status) || i.status || labels[i.type]
  const statusTag = i => tag(status(i), i.status && states.has(i.status) ? i.status : '')
  const line = i => `<button type="button" class="en-line" data-action="open" data-code="${h(i.code)}"><span>${title(i)}</span>${statusTag(i)}</button>`
  const links = values => values.map(line).join('') || empty('暂无记录')
  const panel = (name, content, tools = '') => `<section class="en-card"><div class="en-bar"><h3>${h(name)}</h3>${tools}</div>${content}</section>`
  const coverage = ar => {
    const tests = cases.filter(c => c.parent === ar.code)
    const entries = list(ar.ac).map(ac => ({ ...ac, tests: tests.filter(c => list(c.acIds).includes(ac.code)) }))
    return { entries, count: entries.filter(a => a.tests.length).length, tests }
  }
  const stats = ars.map(coverage)
  const total = stats.reduce((n, v) => n + v.entries.length, 0)
  const covered = stats.reduce((n, v) => n + v.count, 0)
  const archive = action('prompt', '归档原始提示', '', false, true)
  const root = document.createElement('div')
  root.className = 'entities'
  el.replaceChildren(root)

  function home() {
    const symbols = ['M3 6V4h7l3 3h8v13H3z M3 10h18','M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1','M9 3h6v6H9zM2 15h6v6H2zM16 15h6v6h-6zM12 9v3M5 15v-3h14v3','M4 4h16v16H4z M8 12l3 3 6-7']
    const metrics = [['项目', projects.length, 'projects'], ['需求总数', needs.length, 'needs'], ['分配需求', ars.length, 'needs', ars[0]?.code], ['验收覆盖', total ? `${covered} / ${total}` : '—', 'cases']]
    const gaps = ars.filter((_, n) => !stats[n].entries.length || stats[n].count < stats[n].entries.length)
    return `<div class="en-metrics">${metrics.map(([name, value, key, code], n) => `<button data-action="${key}" data-code="${h(code)}"><small>${icon(symbols[n])}${name}</small><strong>${value}</strong></button>`).join('')}</div>
      <div class="en-cols">${panel('项目概览', projects.map(p => `<button class="en-line" data-action="open" data-code="${h(p.code)}"><span>${title(p)}</span>${tag(`${linked(p).length} 条需求`)}</button>`).join('') || empty('新建项目，开始管理需求'), action('projects', '全部项目'))}
      ${panel('待补齐验收标准或用例', gaps.length ? links(gaps) : empty('暂无待补齐的 AR'), action('needs', '查看需求树'))}</div>
      ${panel('未关联项目的需求', links(needs.filter(i => !projectIds(i).length)), add('ir'))}`
  }

  const sortBy = {
    'updated-desc': (a, b) => (+new Date(b.updatedAt || 0) || 0) - (+new Date(a.updatedAt || 0) || 0),
    'updated-asc': (a, b) => (+new Date(a.updatedAt || 0) || 0) - (+new Date(b.updatedAt || 0) || 0),
    'created-desc': (a, b) => (+new Date(b.createdAt || 0) || 0) - (+new Date(a.createdAt || 0) || 0),
    'created-asc': (a, b) => (+new Date(a.createdAt || 0) || 0) - (+new Date(b.createdAt || 0) || 0),
    'status': (a, b) => {
      const order = key => states.has(key) ? [...states.keys()].indexOf(key) : states.size
      return order(a.status) - order(b.status) || String(a.status || '').localeCompare(String(b.status || ''))
    }
  }
  const rank = list => !isProject && sortBy[sortMode] ? [...list].sort(sortBy[sortMode]) : list

  function tree(query = '') {
    const matches = i => {
      if (![i.code, i.title, i.externalId, i.status, status(i)].join(' ').toLowerCase().includes(query.trim().toLowerCase())) return false
      return isProject || !filterStatus || i.status === filterStatus
    }
    const node = i => {
      const sub = isProject ? '' : rank(children(i)).map(node).join('')
      if (!matches(i) && !sub) return ''
      const toggle = sub ? `<button type="button" class="en-toggle" data-action="toggle" aria-expanded="true" aria-label="${h(i.code)} 的下级需求">${icon('M9 5l7 7-7 7')}</button>` : ''
      const button = `<button class="en-node" data-action="open" data-code="${h(i.code)}" aria-current="${i === selected}"><span>${isProject ? '' : tag(i.type.toUpperCase())} ${h(i.code)}</span>${h(i.title)}</button>`
      return `<div class="en-branch">${toggle}${button}</div>${sub ? `<div class="en-sub">${sub}</div>` : ''}`
    }
    return rank(rows.filter(i => isProject || !parentType[i.type] || byCode.get(i.parent)?.type !== parentType[i.type])).map(node).join('') || empty(query || filterStatus ? '没有匹配项' : '暂无数据')
  }

  function detail(i) {
    if (!i) return panel(isProject ? '项目列表' : '需求树', empty(isProject ? '创建第一个项目' : '从 IR 开始，逐级拆分为 SR 和 AR'))
    const ar = i.type === 'ar'
    const tools = action('edit', '编辑', i.code, false, true) + (next[i.type] ? add(next[i.type], i.code) : '')
    const parent = byCode.get(i.parent)
    const info = `<div class="en-bar"><div>${tag(labels[i.type])} ${i.status ? statusTag(i) : tag('未设置状态')}</div><div class="en-tools">${tools}</div></div>
      <h2>${title(i)}</h2><div class="en-meta">外部编号：${h(i.externalId || '—')} ${parent ? action('open', `上级 · ${parent.code}`, parent.code) : ''}</div>`
    const jumps = (isProject || ar ? action('docs', '查看文档', i.code) : '') +
      (isProject || i.type === 'ir' ? action('cases', '用例树', i.code) : '') +
      (ar ? action('skills', '生成上下文', i.code, true) + action('cases', '测试用例', i.code) : '')
    let body = `<section class="en-card">${info}${jumps ? `<div class="en-tools">${jumps}</div>` : ''}</section>`
    if (isProject) {
      const modes = { light: '轻量', standard: '标准', strict: '严格' }
      body += panel(`仓库 · ${modes[i.mode] || '标准'}模式`, list(i.repositories).map(r => `<div class="en-line"><span>${tag(r.kind === 'config' ? '配置' : '代码')} ${h(r.id)} · ${h(r.url)}</span><small>${h(r.defaultBranch)}</small></div>`).join('') || empty('尚未配置仓库'))
      return body + panel('关联需求', links(linked(i)), action('needs', '查看需求树'))
    }
    const countAR = descendants.get(i.code).length
    const batch = !ar && countAR ? action('batch', '批量关联', i.code, false, true) : ''
    body += panel(ar ? '关联项目' : `关联项目 · 汇总自 ${countAR} 个下级 AR`, projectIds(i).map(code => byCode.has(code) ? line(byCode.get(code)) : tag(code)).join('') || empty('尚未关联项目'), batch)
    if (!ar) return body + panel(`下级需求 · ${next[i.type].toUpperCase()}`, links(children(i)))
    const { entries, count, tests } = coverage(i)
    return body + panel(`验收标准 · 已覆盖 ${count} / ${entries.length}`, `<small>按关联用例统计，共 ${tests.length} 个用例</small>` + (entries.map(a => `<div class="en-line"><span>${title(a)}</span>${a.tests.length ? tag(a.tests.map(t => t.code).join('、')) : '<span class="en-warn">未覆盖</span>'}</div>`).join('') || empty('编辑 AR 添加验收标准')))
  }

  const heading = page === 'home' ? '研发概览' : `${treeName} · ${rows.length}`
  root.innerHTML = `<header class="en-bar"><h2>${heading}</h2><div class="en-tools">${!s.writable ? action('git', '切换可写分支') : ''}${archive}${add(page === 'needs' ? 'ir' : 'project')}</div></header>` +
    (!s.root ? panel('连接项目仓库', empty('打开、初始化或克隆 Git 仓库后开始工作'), action('git', '仓库管理', '', true)) : page === 'home' ? home() :
      `<div class="en-layout"><aside class="en-card"><div class="en-search"><input type="search" aria-label="搜索${treeName}" placeholder="搜索编号、标题、外部编号">${isProject ? '' : '<button data-action="fold" title="全部折叠" aria-label="全部折叠">' + icon('M5 3l7 6 7-6M5 21l7-6 7 6') + '</button>'}</div>${isProject ? '' : `<div class="en-controls"><select aria-label="按状态筛选" data-control="filter"><option value="">全部状态</option>${[...states.entries()].map(([id, text]) => `<option value="${id}" ${id === filterStatus ? 'selected' : ''}>${text}</option>`).join('')}</select><select aria-label="排序方式" data-control="sort">${[['updated-desc', '更新时间↓'], ['updated-asc', '更新时间↑'], ['created-desc', '创建时间↓'], ['created-asc', '创建时间↑'], ['status', '状态']].map(([id, text]) => `<option value="${id}" ${id === sortMode ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`}<nav aria-label="${treeName}">${tree()}</nav></aside><div class="en-stack">${detail(selected)}</div></div>`)
  const repaintTree = () => {
    const nav = root.querySelector('nav')
    if (nav) nav.innerHTML = tree(root.querySelector('input[type=search]')?.value || '')
  }
  root.querySelector('input[type=search]')?.addEventListener('input', repaintTree)
  root.querySelector('[data-control=filter]')?.addEventListener('change', e => { filterStatus = e.target.value; repaintTree() })
  root.querySelector('[data-control=sort]')?.addEventListener('change', e => { sortMode = e.target.value; repaintTree() })

  const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${h(value)}" ${attrs}></label>`
  const select = (label, name, options, value, required = false) => `<label>${label}<select name="${name}" ${required ? 'required' : ''}>${options.map(([id, text]) => `<option value="${h(id)}" ${id === value ? 'selected' : ''}>${h(text)}</option>`).join('')}</select></label>`
  const checks = ids => `<div class="en-checks">${projects.map(p => `<label><input type="checkbox" name="projectIds" value="${h(p.code)}" ${ids.includes(p.code) ? 'checked' : ''}>${title(p)}</label>`).join('') || '<small>暂无项目</small>'}</div>`
  function modal(name, fields, payload) {
    if (!s.writable) return
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby', 'en-dialog-title')
    dialog.innerHTML = `<form class="en-stack"><h2 id="en-dialog-title">${h(name)}</h2>${fields}<div role="alert" class="en-warn"></div><div class="en-tools"><button type="button" data-action="cancel">取消</button><button type="submit" class="primary">保存</button></div></form>`
    root.append(dialog)
    const form = dialog.querySelector('form')
    const state = () => JSON.stringify([...new FormData(form)])
    const initial = state()
    const discard = () => !form.querySelector('[type=submit]').disabled && (state() === initial || confirm('放弃未保存的修改？'))
    ctx.setGuard(discard)
    dialog.oncancel = event => { if (!discard()) event.preventDefault() }
    dialog.onclose = () => { ctx.setGuard(null); dialog.remove() }
    form.querySelector('[data-action=cancel]').onclick = event => {
      event.stopPropagation()
      if (discard()) dialog.close()
    }
    form.onsubmit = async event => {
      event.preventDefault()
      const submit = form.querySelector('[type=submit]')
      if (submit.disabled) return
      submit.disabled = true
      try {
        const data = new FormData(form)
        const get = key => String(data.get(key) ?? '').trim()
        const change = payload(get, data, form)
        await ctx.save(change)
        dialog.close()
        if (change.item) ctx.go(change.item.type === 'project' ? 'projects' : 'needs', change.item.code)
        ctx.toast('已保存')
      } catch (error) {
        form.querySelector('[role=alert]').textContent = error.message || String(error)
        submit.disabled = false
      }
    }
    dialog.showModal()
  }
  function repeatRow(kind, value = {}) {
    const fields = kind === 'ac' ? field('AC 编号', 'acCode', value.code, 'required') + field('验收内容', 'acTitle', value.title, 'required') :
      field('仓库标识', 'repoId', value.id, 'required') + field('仓库地址', 'url', value.url, 'required') + field('默认分支', 'branch', value.defaultBranch ?? 'main', 'required') + select('类型', 'kind', [['code', '代码'], ['config', '配置']], value.kind)
    return `<div class="en-repeat" data-kind="${kind}">${fields}${action('remove', '移除')}</div>`
  }
  function editor(type, item, from) {
    const p = type === 'project'
    const current = item || {}
    const statusValue = current.status ?? 'draft'
    const statusOptions = [...states.entries()].map(([id, text]) => [id, `${text} · ${id}`])
    if (statusValue && !states.has(statusValue)) statusOptions.push([statusValue, `${statusValue}（历史值）`])
    let fields = `<div class="en-cols">${field('编号', 'code', current.code, item ? 'readonly' : 'required')}${field('标题', 'title', current.title, 'required')}${field('外部编号', 'externalId', current.externalId)}${select('状态', 'status', statusOptions, statusValue)}</div>`
    if (p) fields += select('管理模式', 'mode', [['light', '轻量'], ['standard', '标准'], ['strict', '严格']], current.mode || 'standard')
    else {
      if (parentType[type]) fields += item ? field('上级需求（已锁定）', 'parent', current.parent, 'readonly') :
        select('上级需求（保存后不可更改）', 'parent', needs.filter(n => n.type === parentType[type]).map(n => [n.code, `${n.code} ${n.title}`]), from?.code, true)
      if (type === 'ar') fields += `<div>关联项目${checks(list(current.projectIds))}</div>`
    }
    const kind = p ? 'repositories' : 'ac'
    if (p || type === 'ar') fields += `<div><div class="en-bar">${p ? '项目仓库' : '验收标准'}${action('append', '添加', kind)}</div><div class="en-rows">${list(current[kind]).map(v => repeatRow(kind, v)).join('')}</div></div>`
    modal(`${item ? '编辑' : '新建'}${labels[type]}${p ? '' : ` · ${type.toUpperCase()}`}`, fields, (get, data, form) => {
      const value = { ...current, type, code: get('code'), title: get('title'), externalId: get('externalId'), status: get('status') }
      if (!value.code || !value.title) throw Error('编号和标题不能为空')
      if (!item && byCode.has(value.code)) throw Error('编号已存在')
      if (p) value.mode = get('mode')
      if (!item && parentType[type]) value.parent = get('parent')
      if (type === 'ar') value.projectIds = data.getAll('projectIds')
      else delete value.projectIds
      if (p || type === 'ar') {
        const seen = new Set()
        value[kind] = Array.from(form.querySelectorAll('.en-repeat'), row => {
          const read = name => row.querySelector(`[name=${name}]`).value.trim()
          const id = read(p ? 'repoId' : 'acCode')
          if (!id || seen.has(id)) throw Error('仓库标识或 AC 编号为空或重复')
          seen.add(id)
          return p ? { id, url: read('url'), defaultBranch: read('branch'), kind: read('kind') } : { code: id, title: read('acTitle') }
        })
      }
      return { op: 'upsert', item: value }
    })
  }
  root.onclick = event => {
    const btn = event.target.closest('button[data-action]')
    if (!btn || btn.disabled) return
    const { action: key, code } = btn.dataset
    const i = byCode.get(code)
    if (key === 'fold') {
      for (const toggle of root.querySelectorAll('.en-toggle[aria-expanded=true]')) toggle.click()
      return
    }
    if (key === 'toggle') {
      const sub = btn.parentElement.nextElementSibling
      sub.hidden = !sub.hidden
      btn.setAttribute('aria-expanded', String(!sub.hidden))
      return
    }
    if (key === 'remove') {
      const row = btn.closest('.en-repeat')
      const target = row.nextElementSibling?.querySelector('input') || btn.form.querySelector('[data-action=append]')
      row.remove()
      return target.focus()
    }
    if (key === 'append') {
      const rows = btn.form.querySelector('.en-rows')
      rows.insertAdjacentHTML('beforeend', repeatRow(code))
      return rows.lastElementChild.querySelector('input').focus()
    }
    if (key === 'cases') return ctx.go('cases', code)
    if (key === 'open') return ctx.go(i.type === 'project' ? 'projects' : 'needs', code)
    if (key === 'edit') return editor(i.type, i)
    if (key.startsWith('new-')) return editor(key.slice(4), null, i)
    if (key === 'docs') {
      const path = i.type === 'project' ? `projects/${code}/spec/index.md` : i.path?.replace(/[^/]+$/, 'requirement.md')
      return ctx.go('docs', code, path && Object.hasOwn(s.files || {}, path) ? path : undefined)
    }
    if (key === 'batch' && descendants.get(code)?.length) return modal('批量关联项目', `<small>仅影响 ${h(code)} 下的 ${descendants.get(code).length} 个 AR。覆盖会替换每个 AR 的全部项目关联。</small>` + select('操作', 'mode', [['add', '追加关联'], ['remove', '移除关联'], ['replace', '覆盖全部关联']], 'add') + checks([]), (get, data) => {
      const projectIds = data.getAll('projectIds')
      if (!projectIds.length) throw Error('请至少选择一个项目')
      return { op: 'batch', code, mode: get('mode'), projectIds }
    })
    if (key === 'prompt') return modal('归档原始提示', field('归档名称', 'name', selected && page !== 'home' ? selected.code : '', 'required') + '<label>原始提示<textarea name="text" rows="10" required placeholder="粘贴原始内容，保留换行和空格"></textarea></label>', (get, data) => {
      if (!get('name') || !get('text')) throw Error('请填写名称和原始提示')
      return { op: 'prompt', name: get('name'), text: data.get('text') }
    })
    ctx.go(key, code || undefined)
  }
}
