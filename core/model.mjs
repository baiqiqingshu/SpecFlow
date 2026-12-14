import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { gitState, readAttachment, readFiles, saveFiles } from './git.mjs'

const parents = { project: '', ir: '', sr: 'ir', ar: 'sr', case: 'ar', run: 'case' }
const spec = {
  index: '规范索引', rules: '项目规则', debt: '技术债', evolution: '演进记录', architecture: '架构设计', database: '数据库设计',
  features: '功能清单', examples: '示例', cases: '测试用例', 'business-rules': '业务规则'
}
const defaults = {
  database: `# 数据库设计

## 数据库概述

- 类型：待填写
- 版本：待填写
- 字符集：待填写

## 表清单

| 表名 | 说明 | 主要用途 |
| --- | --- | --- |
| user | 用户表（示例） | 保存用户账号和基本信息 |

请按实际表清单替换示例，每张表单独写一节。

## user（用户表，示例）

### 表结构

| 字段名 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| id | BIGINT | 是 | 自增 | 用户编号 |
| username | VARCHAR(64) | 是 | 无 | 登录名 |
| nickname | VARCHAR(64) | 否 | NULL | 显示昵称 |

### 主键

id

### 索引

唯一索引 uk_user_username（username），防止登录名重复。

### 外键

无。
`
}
const arDocs = { requirement: '需求说明', design: '设计方案', delivery: '交付说明', 'spec-delta': '规范变更' }
const uploadLimit = 8 * 1024 * 1024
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
function attachmentMeta(item, { id, name, size, path }) {
  check(typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id), '附件 ID 无效')
  check(typeof name === 'string' && name && name === name.trim() && Buffer.byteLength(name) <= 255 &&
    !/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]|\.$/u.test(name) && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name), '附件文件名无效')
  check(Number.isInteger(size) && size >= 0 && size <= uploadLimit, '附件大小无效')
  const expected = `${directory(item)}/attachments/${item.code}/${id}.b64`
  check(path === undefined || path === expected, '附件路径无效')
  return { id, name, size, path: expected }
}
function decodedSize(base64) {
  check(typeof base64 === 'string' && base64.length <= 4 * Math.ceil(uploadLimit / 3), '附件格式错误或超过 8 MiB')
  const bytes = Buffer.from(base64, 'base64')
  check(bytes.toString('base64') === base64, '附件必须是标准 Base64')
  return bytes.length
}
function appendUploads(item, uploads, put) {
  check(Array.isArray(uploads) && uploads.length <= 32, '单次最多上传 32 个附件')
  let total = 0
  for (const upload of uploads) {
    const size = decodedSize(upload?.base64)
    total += size
    check(total <= uploadLimit, '单次附件总大小不能超过 8 MiB')
    const meta = attachmentMeta(item, { id: randomUUID(), name: upload.name, size })
    put(meta.path, upload.base64)
    item.attachments.push(meta)
  }
}
export function attachment({ code, id }) {
  const item = snapshot().items.find(x => x.type === 'case' && x.code === code)
  const meta = item?.attachments.find(a => a.id === id)
  check(meta, '用例或附件不存在')
  const base64 = readAttachment(meta.path, meta.size)
  check(decodedSize(base64) === meta.size, '附件大小不符')
  return { name: meta.name, base64 }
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
  if (type === 'case') {
    item.parentCase = input.parentCase === undefined ? '' : string(input.parentCase, '上级用例')
    item.attachments = list(input.attachments ?? [], a => attachmentMeta(item, a), a => a.id)
  }
  for (const field of ['createdBy','createdAt','updatedBy','updatedAt']) {
    if (input[field]) item[field] = string(input[field], field, true)
  }
  return item
}
function validate(items) {
  const index = new Map(items.map(x => [x.code, x]))
  check(new Set(items.map(x => x.code.normalize().toUpperCase())).size === items.length, '编号已存在')
  check(new Set(items.map(x => x.id)).size === items.length, 'ID 重复')
  const checked = new Set()
  for (const x of items) {
    const parent = index.get(x.parent)
    check(parents[x.type] ? parent?.type === parents[x.type] : !x.parent, `${x.code} 父编号无效`)
    if (x.type === 'ar') check(x.projectIds.every(p => index.get(p)?.type === 'project'), `${x.code} 引用了不存在的项目`)
    if (x.type !== 'case') continue
    check(x.acIds.every(id => parent.ac.some(a => a.code === id)), `${x.code} 引用了不存在的验收标准`)
    const chain = new Set()
    let current = x
    while (current.parentCase && !checked.has(current)) {
      check(!chain.has(current), `${x.code} 上级用例不能成环`)
      chain.add(current)
      current = index.get(current.parentCase)
      check(current?.type === 'case' && current.parent === x.parent, `${x.code} 上级用例必须在同一 AR 下`)
    }
    for (const item of chain) checked.add(item)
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
    for (const [name, title] of Object.entries(item.type === 'project' ? spec : arDocs)) {
      const path = `${directory(item)}/${item.type === 'project' ? 'spec/' : ''}${name}.md`
      const local = project && files[`projects/${project}/templates/${name}.md`]
      const body = (local ?? files[`${templates}/${name}.md`])?.replace(front, '') ?? defaults[name] ?? `# ${item.title} · ${title}\n`
      put(path, documentText(path, undefined, body, user, now))
    }
  }
  validate(items)
  if (data.uploads !== undefined) check(data.op === 'upsert', '只能在保存用例时上传附件')
  switch (data.op) {
    case 'upsert': {
      const input = data.item
      check(input && typeof input === 'object', '缺少条目')
      const old = input.id ? items.find(x => x.id === input.id) : undefined
      check(!input.id || old, '条目不存在')
      const id = old?.id ?? randomUUID()
      const draft = { ...old, ...input, id, attachments: old?.attachments }
      if (!old && !draft.code && ['case','run'].includes(draft.type)) draft.code = `${draft.type.toUpperCase()}-${id}`
      check(!old || draft.parent === old.parent, '不能修改父级')
      const item = normalize(draft, index)
      check(!old || old.path === item.path, '不能修改编号或类型')
      check(!input.path || input.path === item.path, '路径与编号不匹配')
      validate([...items.filter(x => x !== old), item])
      if (data.uploads !== undefined) {
        check(item.type === 'case', '只有用例支持附件')
        appendUploads(item, data.uploads, put)
      }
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
