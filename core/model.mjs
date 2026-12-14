import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { gitState, readFiles, saveFiles } from './git.mjs'

const parents = { project: '', ir: '', sr: 'ir', ar: 'sr', case: 'ar', run: 'case' }
const spec = ['index', 'rules', 'debt', 'evolution', 'architecture', 'features', 'examples', 'cases', 'business-rules']
const arDocs = ['requirement', 'design', 'delivery', 'spec-delta']
const templates = '.specflow/templates'
const fields = ['parent','externalId','status','module','steps','expected','example','result','evidence']

function check(ok, message) {
  if (!ok) throw Error(message)
}
function string(value, field, required = false) {
  check(typeof value === 'string' && !value.includes('\0') && (!required || value.trim()), `${field} 格式错误或为空`)
  return value
}
function key(value) {
  string(value, '编号', true)
  check(/^[\p{L}\p{N}_-][\p{L}\p{N}_.@-]{0,99}$/u.test(value) && !value.endsWith('.') &&
    !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(value), `不安全的名称: ${value}`)
  return value
}
function list(values, convert = key, identify = x => x) {
  check(Array.isArray(values), '需要数组')
  const result = values.map(x => convert(x))
  check(new Set(result.map(identify)).size === result.length, '编号重复')
  return result
}
function directory(item) {
  return item.path.slice(0, item.path.lastIndexOf('/'))
}
function itemPath({ type, code, parent }, index) {
  if (type === 'project') return `projects/${code}/project.json`
  if (type === 'ir') return `requirements/${code}/ir.json`
  const owner = index.get(parent)
  check(owner?.type === parents[type], `${code} 父编号无效`)
  const base = directory(owner)
  if (type === 'case') return `${base}/cases/${code}.json`
  if (type === 'run') return `${base.slice(0, base.lastIndexOf('/'))}/verification/${code}.json`
  return `${base}/${code}/${type}.json`
}
function normalize(input, index) {
  const { type, id } = input
  check(typeof type === 'string' && Object.hasOwn(parents, type), '无效类型')
  const item = { id: key(id), type, code: key(input.code), title: string(input.title, '标题', true).trim() }
  for (const field of fields) item[field] = string(input[field] ?? '', field)
  item.mode = input.mode || 'standard'
  check(['light','standard','strict'].includes(item.mode), '无效项目模式')
  if (type === 'ar') item.projectIds = list(input.projectIds ?? [])
  item.acIds = list(input.acIds ?? [])
  item.ac = list(input.ac ?? [], a => ({ code: key(a.code), title: string(a.title, '验收标准', true) }), a => a.code)
  item.repositories = list(input.repositories ?? [], r => {
    check(['code','config'].includes(r.kind), '仓库类型无效')
    return { id: key(r.id), url: string(r.url, '仓库地址', true), defaultBranch: string(r.defaultBranch, '默认分支', true), kind: r.kind }
  }, r => r.id)
  if (type === 'case') check(item.steps.trim() && item.expected.trim(), '用例需要步骤和预期结果')
  if (type === 'run') check(['passed','failed','blocked'].includes(item.result), '运行结果无效')
  item.path = itemPath(item, index)
  for (const field of ['createdBy','createdAt','updatedBy','updatedAt']) {
    if (input[field]) item[field] = string(input[field], field, true)
  }
  return item
}
function validate(items) {
  const index = new Map(items.map(x => [x.code, x]))
  check(new Set(items.map(x => x.code.normalize().toUpperCase())).size === items.length, '编号已存在')
  check(new Set(items.map(x => x.id)).size === items.length, 'ID 重复')
  for (const x of items) {
    const parent = index.get(x.parent)
    check(parents[x.type] ? parent?.type === parents[x.type] : !x.parent, `${x.code} 父编号无效`)
    if (x.type === 'ar') check(x.projectIds.every(p => index.get(p)?.type === 'project'), `${x.code} 引用了不存在的项目`)
    if (x.type === 'case') check(x.acIds.every(id => parent.ac.some(a => a.code === id)), `${x.code} 引用了不存在的验收标准`)
  }
}

export function snapshot() {
  const state = gitState()
  const files = {}, items = []
  const index = new Map()
  const layers = new Map(Object.keys(parents).map(type => [type, []]))
  if (state.root) for (const [path, text] of Object.entries(readFiles())) {
    if (/^users[\\/]/i.test(path)) continue
    files[path] = text
    if (!/^(projects|requirements)\/.+\.json$/.test(path)) continue
    try {
      const stored = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (stored.path === path) layers.get(stored.type)?.push(stored)
    } catch { /* Unrecognized files are not update targets. */ }
  }
  // Resolve parents before children, regardless of Git's filename order.
  for (const layer of layers.values()) for (const stored of layer) {
    try {
      const item = normalize(stored, index)
      if (item.path !== stored.path || (!parents[item.type] && item.parent)) continue
      items.push(item)
      index.set(item.code, item)
    } catch { /* Ignore invalid records and their unresolved descendants. */ }
  }
  return { ...state, files, items }
}

const front = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
function documentText(path, old, text, user, now) {
  const header = old?.match(front)?.[0]
  const lines = header ? header.trimEnd().split(/\r?\n/).slice(1, -1) : ['specflow: 1', `path: ${JSON.stringify(path)}`]
  check(old === undefined || lines.includes('specflow: 1'), `拒绝覆盖非受管文档: ${path}`)
  const metadata = { id: randomUUID(), createdBy: user, createdAt: now, updatedBy: user, updatedAt: now }
  for (const [field, value] of Object.entries(metadata)) {
    const i = lines.findIndex(line => line.startsWith(`${field}:`))
    const entry = `${field}: ${JSON.stringify(value)}`
    if (i < 0) lines.push(entry)
    else if (field.startsWith('updated')) lines[i] = entry
  }
  const newline = header?.includes('\r\n') ? '\r\n' : '\n'
  return ['---', ...lines, '---', ''].join(newline) + string(text, '正文')
}
function allowedDocument(items, path) {
  string(path, '文档路径', true)
  const slash = path.lastIndexOf('/')
  if (slash < 0 || !path.endsWith('.md')) return false
  key(path.slice(slash + 1, -3))
  const dir = path.slice(0, slash)
  return dir === templates || items.some(x => {
    const base = directory(x)
    if (x.type === 'project') return dir === `${base}/spec` || dir === `${base}/templates`
    return x.type === 'ar' && dir === base
  })
}

// Check the working tree as well as readFiles: ignored files must not be clobbered.
function guard(root, path, known) {
  let current = root
  const parts = path.split('/')
  for (const [i, part] of parts.entries()) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) return
    check(!stat.isSymbolicLink(), '不允许符号链接')
    if (i < parts.length - 1) check(stat.isDirectory(), '目录冲突')
    else check(known && stat.isFile() && stat.nlink === 1, `文件已存在或不可写: ${path}`)
  }
}

export function mutate(data) {
  const { root, writable, head, user, files, items } = snapshot()
  check(root && writable, '未打开仓库或分支只读')
  check(typeof data.head === 'string' && data.head === head, '版本已变化，请刷新')
  const changes = {}, updated = []
  const index = new Map(items.map(x => [x.code, x]))
  const now = new Date().toISOString()
  key(user)
  function put(path, text, replace = false) {
    const known = Object.hasOwn(files, path)
    check(!known || replace, `拒绝覆盖已有文件: ${path}`)
    guard(root, path, known)
    if (files[path] !== text) changes[path] = text
  }
  function record(item, existing) {
    const old = existing ? index.get(item.code) : null
    item.createdBy = old?.createdBy ?? user
    item.createdAt = old?.createdAt ?? now
    item.updatedBy = user
    item.updatedAt = now
    put(item.path, JSON.stringify(item, null, 2) + '\n', existing)
    updated.push(item)
  }
  function initialize(item) {
    const project = item.type === 'project' ? item.code : item.projectIds[0]
    for (const name of item.type === 'project' ? spec : arDocs) {
      const path = `${directory(item)}/${item.type === 'project' ? 'spec/' : ''}${name}.md`
      const local = project && files[`projects/${project}/templates/${name}.md`]
      const body = (local ?? files[`${templates}/${name}.md`])?.replace(front, '') ?? `# ${item.title} · ${name}\n`
      put(path, documentText(path, undefined, body, user, now))
    }
  }
  validate(items)
  switch (data.op) {
    case 'upsert': {
      const input = data.item
      check(input && typeof input === 'object', '缺少条目')
      const old = input.id ? items.find(x => x.id === input.id) : undefined
      check(!input.id || old, '条目不存在')
      const id = old?.id ?? randomUUID()
      const draft = { ...old, ...input, id }
      if (!old && !draft.code && ['case','run'].includes(draft.type)) draft.code = `${draft.type.toUpperCase()}-${id}`
      check(!old || draft.parent === old.parent, '不能修改父级')
      const item = normalize(draft, index)
      check(!old || old.path === item.path, '不能修改编号或类型')
      check(!input.path || input.path === item.path, '路径与编号不匹配')
      validate([...items.filter(x => x !== old), item])
      record(item, !!old)
      if (!old && ['project','ar'].includes(item.type)) initialize(item)
      break
    }
    case 'batch': {
      const ids = list(data.projectIds)
      check(ids.every(id => items.some(x => x.type === 'project' && x.code === id)), '项目不存在')
      check(['add','remove','replace'].includes(data.mode), '批量模式无效')
      const target = index.get(data.code)
      check(['ir','sr','ar'].includes(target?.type), '批量目标必须是需求')
      for (const x of items) {
        if (x.type !== 'ar' || !x.path.startsWith(directory(target) + '/')) continue
        const projectIds = data.mode === 'replace' ? ids : data.mode === 'add'
          ? [...new Set([...x.projectIds, ...ids])] : x.projectIds.filter(id => !ids.includes(id))
        if (JSON.stringify(projectIds) !== JSON.stringify(x.projectIds)) record({ ...x, projectIds }, true)
      }
      break
    }
    case 'doc': {
      check(allowedDocument(items, data.path), '非受管文档路径')
      put(data.path, documentText(data.path, files[data.path], data.text, user, now), true)
      break
    }
    case 'prompt': {
      const path = `users/${user}/${key(data.name)}-${randomUUID()}.md`
      put(path, documentText(path, undefined, string(data.text, '提示词', true), user, now))
      break
    }
    default: throw Error('不支持的操作')
  }
  const paths = Object.keys(changes)
  const saved = paths.length && saveFiles(changes, head, `SpecFlow: ${data.op} ${updated[0]?.code ?? ''}`.trim())
  const item = updated.find(x => x.code === data.code) ?? updated[0] ?? null
  const path = data.op === 'doc' ? data.path : item?.path ?? paths[0] ?? null
  return { head: saved?.head ?? gitState().head, paths, items: updated, item, path }
}
