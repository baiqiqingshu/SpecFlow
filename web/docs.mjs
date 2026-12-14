import {editor, icon, markdown} from './editor.mjs'

const spec = {
  index:'规范索引', rules:'项目规则', 'business-rules':'业务规则', architecture:'架构设计', database:'数据库设计',
  features:'功能清单', examples:'示例', cases:'测试用例', debt:'技术债', evolution:'演进记录'
}
const names = {...spec, requirement:'需求说明', design:'设计方案', delivery:'交付说明', 'spec-delta':'规范变更'}
const groups = new Map(Object.entries({
  '.specflow':'全局配置', templates:'文档模板', projects:'项目', spec:'项目知识', requirements:'需求',
  cases:'测试用例', verification:'执行记录', attachments:'附件', rules:'规则'
}))
const types = {project:'项目', ir:'初始需求', sr:'系统需求', ar:'分配需求'}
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

export function render(el, ctx) {
  const {s,page,esc} = ctx
  const {files = {}, items = []} = s
  const templates = page === 'templates', knowledge = page === 'knowledge'
  const owners = new Map(items.filter(x => x.path && Object.hasOwn(types,x.type)).map(x => [dir(x.path),x]))
  const projects = items.filter(x => x.type === 'project')
  const selected = items.find(x => x.code === ctx.code)
  const project = selected?.type === 'project' ? selected : projects.find(x => x.code === selected?.projectIds?.[0]) || projects[0]
  const prefix = project ? dir(project.path) : ''
  const exists = p => Object.hasOwn(files,p)
  const paths = new Set(Object.keys(files).filter(p => /\.md$/i.test(p) && !/^users\//i.test(p) &&
    (knowledge ? project && p.startsWith(prefix+'spec/') : isTemplate(p) === templates)))
  const add = (folder,labels) => Object.keys(labels).forEach(k => paths.add(folder+k+'.md'))
  if (templates) {
    add(globalTemplates,names)
    for (const x of projects) add(dir(x.path)+'templates/',names)
  } else if (knowledge && project) add(prefix+'spec/',spec)

  const target = templates ? (selected && project ? prefix+'templates/' : globalTemplates) :
    !knowledge && selected?.path && selected.type !== 'project' ? dir(selected.path) : prefix+'spec/'
  const list = [...paths].sort()
  const path = [ctx.path, target+'index.md', target+'requirement.md', list.find(p => p.startsWith(target)), list[0]].find(p => paths.has(p))
  const root = document.createElement('section')
  root.className = 'sf-docs'
  el.replaceChildren(root)
  const title = templates ? '文档模板' : knowledge ? '项目知识' : '文档目录'
  const picker = knowledge && project ? `<select aria-label="选择项目">${projects.map(x => `<option value="${esc(x.code)}" ${x === project?'selected':''}>${esc(x.title)} · ${esc(x.code)}</option>`).join('')}</select>` : ''
  root.innerHTML = `<aside class="sd-tree" aria-label="${title}"><div class="sd-tree-head"><strong>${title}</strong><small>${paths.size} 项</small>${picker}</div><div class="sd-entries"></div></aside><section class="sd-panel"></section>`
  const tree = root.querySelector('.sd-entries'), panel = root.lastElementChild
  const sep = s.root?.includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/,'')+sep+p.replaceAll('/',sep)
  const copy = (p,label) => `<button type="button" data-copy="${esc(p)}" class="sd-icon" title="复制绝对路径：${esc(absolute(p))}" aria-label="复制${esc(label)}的绝对路径" ${s.root?'':'disabled'}>${icon('copy')}</button>`
  const folders = new Map([['',tree]])
  function row(p,folder) {
    const parent = folders.get(dir(p))
    const owner = owners.get(p+'/')
    const label = !folder ? filename(p) : owner ? owner.title : groups.get(base(p)) || base(p)
    const opened = folder && (path.startsWith(p+'/') || !dir(p))
    const action = folder ? `aria-expanded="${opened}"` : `data-file="${esc(p)}" ${path === p?'aria-current="page"':''}`
    const detail = owner ? `${types[owner.type]} · ${owner.code}` : !folder && !exists(p) ? '未创建' : ''
    const entry = document.createElement('div')
    entry.className = 'sd-entry'
    entry.innerHTML = `<div class="sd-row"><button type="button" class="sd-item" ${action} title="${esc(label)} · ${esc(p)}">${folder ? icon('arrow')+icon('folder') : icon('file')}<span>${esc(label)}${detail ? `<small>${esc(detail)}</small>` : ''}</span></button>${copy(p,label)}</div>`
    parent.append(entry)
    if (folder) {
      const children = document.createElement('div')
      children.className = 'sd-children'
      children.hidden = !opened
      entry.append(children)
      folders.set(p+'/',children)
    }
  }
  for (const p of list) {
    let folder = ''
    for (const key of p.split('/').slice(0,-1)) {
      if (!folders.has(folder+key+'/')) row(folder+key,true)
      folder += key+'/'
    }
    row(p,false)
  }
  if (!path) {
    tree.textContent = '暂无文件'
    panel.innerHTML = `<div class="sd-empty">${knowledge ? '请先创建项目，再维护项目知识。' : '创建项目或分配需求后，可在这里查看文档。'}</div>`
    return
  }
  const ownerOf = p => owners.get(dir(p)) || owners.get(dir(p).replace(/(?:spec|templates)\/$/,''))
  const owner = ownerOf(path)
  const local = owner?.type === 'project' ? owner : projects.find(x => x.code === owner?.projectIds?.[0])
  const tpl = [local && dir(local.path)+'templates/'+base(path), globalTemplates+base(path)].find(p => p && p !== path && exists(p))
  const created = exists(path)
  const initial = body(created ? files[path] : tpl ? files[tpl] : '')
  const managed = !created || files[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1')
  const writable = s.writable && managed && path.endsWith('.md') && (templates || owner?.type === 'ar' || (local && dir(path) === dir(local.path)+'spec/'))
  const caption = [owner?.title,filename(path)].filter(Boolean).join(' / ')
  const tool = (id,label,key = '',cls = '') => `<button type="button" data-action="${id}" class="${cls}">${key ? icon(key) : ''}${label}</button>`
  panel.innerHTML = `<div class="sd-head"><div class="sd-location"><h2>${esc(caption)}</h2><div class="sd-path">${esc(path)}</div></div>${copy(path,filename(path))}<div class="sd-actions"></div></div><div class="sd-content"></div>`
  const actions = panel.querySelector('.sd-actions'), content = panel.lastElementChild
  let draft, saving = false
  function view() {
    draft = null
    actions.innerHTML = (owner?.type === 'ar' ? tool('skills','技能') : '') + (writable ? tool('edit',created?'编辑':'创建','edit','sd-main') : `<small>${managed ? '只读' : '非受管文档 · 只读'}</small>`)
    const hint = !created && tpl ? `模板预览 · ${tpl}` : templates ? '项目模板优先于全局同名模板' : ''
    content.innerHTML = `${hint ? `<div class="sd-hint">${esc(hint)}</div>` : ''}<article class="sd-md"></article>`
    if (initial) markdown(content.lastElementChild,initial,esc)
    else content.lastElementChild.innerHTML = `<div class="sd-empty">${created ? '正文为空' : writable ? '尚未创建，点击「创建」开始编写。' : '尚未创建'}</div>`
  }
  function leave() {
    return !saving && (!draft?.dirty() || confirm('有未保存的修改，确定放弃并离开？'))
  }
  function edit() {
    actions.innerHTML = `<small role="status">${created?'编辑中':'新建中'}</small>` +
      (tpl ? tool('apply','套用模板','template') : '') + tool('cancel','取消') + tool('save','保存','save','sd-main')
    if (tpl) actions.querySelector('[data-action=apply]').title = tpl
    actions.lastElementChild.title = '保存 (Ctrl+S)'
    draft = editor(content,initial,ctx,() => { actions.firstElementChild.textContent = '未保存' })
    ctx.setGuard(leave)
  }
  function cancel() {
    if (!leave()) return
    ctx.setGuard(null)
    view()
    actions.lastElementChild.focus()
  }
  async function save() {
    if (saving || !draft || !writable) return
    const text = draft.read()
    if (created && text === initial) return cancel()
    saving = root.inert = true
    actions.firstElementChild.textContent = '保存中…'
    try {
      await ctx.save({op:'doc',path,text})
      ctx.setGuard(null)
      ctx.toast('已保存')
      if (root.isConnected) ctx.go(page,owner?.code || ctx.code,path)
    } finally {
      saving = root.inert = false
      actions.firstElementChild.textContent = '未保存'
    }
  }
  tree.onclick = e => {
    const btn = e.target.closest('button')
    if (btn?.hasAttribute('aria-expanded')) {
      const children = btn.parentElement.nextElementSibling
      children.hidden = !children.hidden
      btn.setAttribute('aria-expanded',!children.hidden)
    } else if (btn?.dataset.file && btn.dataset.file !== path) {
      const file = btn.dataset.file
      ctx.go(page,ownerOf(file)?.code || ctx.code,file)
    }
  }
  if (picker) root.querySelector('select').onchange = e => {
    const code = e.target.value
    if (ctx.go(page,code,`projects/${code}/spec/index.md`) === false) e.target.value = project.code
  }
  root.onclick = async e => {
    const btn = e.target.closest('button')
    if (!btn || saving) return
    try {
      if (btn.dataset.copy) return await ctx.copy(absolute(btn.dataset.copy))
      switch (btn.dataset.action) {
        case 'skills': return ctx.go('skills',owner.code)
        case 'edit': return edit()
        case 'cancel': return cancel()
        case 'save': return await save()
        case 'apply':
          if (confirm(`用 ${tpl} 替换当前正文？保存后生效。`)) draft.replace(body(files[tpl]))
      }
    } catch (err) { ctx.toast(err.message) }
  }
  root.onkeydown = e => {
    if (!draft || e.isComposing) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save().catch(err => ctx.toast(err.message))
    } else if (e.key === 'Escape') cancel()
  }
  view()
  const current = tree.querySelector('[aria-current]')
  if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
}
