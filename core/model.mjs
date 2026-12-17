import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitState, readAttachment, readFiles, saveFiles, gitList, readAsset, inAssetsPath } from './git.mjs'
import { dataDir } from './config.mjs'
import { docKinds } from './doctypes.mjs'

const parents = { project: '', ir: '', sr: 'ir', ar: 'sr', group: 'ar', case: 'ar', run: 'case', issue: '', igroup: '' }
const sections = (title, lines) => `# ${title}\n\n` + lines.map(([h, hint]) => `## ${h}\n\n${hint}\n`).join('\n')
const defaults = {
  index: sections('项目总览', [['概述', '项目是什么、服务谁、解决什么问题。'], ['规范索引', '列出本项目 spec 文档与关键外部资料的入口。'], ['项目规则', '工程约束、命名与验证方式；注明来源与适用范围。'], ['术语', '领域术语与缩写。']]),
  architecture: sections('架构与数据库', [['架构概述', '组件、数据流、外部依赖与模块边界。'], ['模块说明', '各模块职责与对外接口。']]) + `
## 数据库设计

### 数据库概述

- 类型：待填写
- 版本：待填写
- 字符集：待填写

### 表清单

| 表名 | 说明 | 主要用途 |
| --- | --- | --- |
| user | 用户表（示例） | 保存用户账号和基本信息 |

请按实际表清单替换示例，每张表单独写一节。

### user（用户表，示例）

#### 表结构

| 字段名 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| id | BIGINT | 是 | 自增 | 用户编号 |
| username | VARCHAR(64) | 是 | 无 | 登录名 |
| nickname | VARCHAR(64) | 否 | NULL | 显示昵称 |

#### 主键

id

#### 索引

唯一索引 uk_user_username（username），防止登录名重复。

#### 外键

无。
`,
  features: sections('功能与业务规则', [['功能清单', '按模块列出功能及其状态。'], ['业务规则', '已批准的业务规则；注明来源、生效范围与确认人。'], ['示例', '典型输入、输出与边界场景。']]),
  evolution: sections('演进与技术债', [['演进记录', '重要变更、决策与时间。'], ['技术债清单', '来源、影响、优先级、负责人、期限、偿还方案与验证条件。']]),
  requirement: sections('需求说明', [['背景', '为什么做，来源与业务价值。'], ['范围', '本次做什么、不做什么。'], ['验收标准', '可验证的结果，与 AR 的 AC 对应。']]),
  design: sections('设计方案', [['方案', '整体思路与关键取舍。'], ['接口', '对外接口、数据结构与交互。'], ['数据', '库表、配置与迁移。'], ['风险', '风险、回滚与待确认项。']]),
  delivery: sections('交付说明', [['交付内容', '变更清单与涉及仓库、版本。'], ['验证结果', '逐条 AC 的实测结果与证据；失败与未测显式标注。'], ['规范变更', '需要同步到项目 spec 的规则、架构或数据库变更。']]),
  phenomenon: sections('问题现象', [['复现步骤', '环境、前置条件与操作步骤。'], ['实际结果', '实际出现的现象，附日志或截图。'], ['期望结果', '应当出现的行为。'], ['影响范围', '受影响的功能、用户与严重程度。']]),
  cause: sections('问题原因', [['根因', '问题产生的直接与根本原因。'], ['证据', '日志、代码位置、复现数据。'], ['触发条件', '什么情况下会出现。']]),
  solution: sections('处理方案', [['修复方案', '准备如何修复，备选方案与取舍。'], ['改动点', '涉及的模块、文件与配置。'], ['风险', '兼容性、回归范围与回滚。']]),
  'test-steps': sections('测试步骤', [['前置条件', '环境、账号与数据。'], ['验证步骤', '逐步操作。'], ['预期结果', '每步应观察到的结果。'], ['回归范围', '需要一并回归的功能。']]),
  'delivery-report': sections('交付实施报告', [['实施过程', '实际做了什么，涉及仓库与版本。'], ['发布', '发布顺序、配置变更与负责人。'], ['回滚', '回滚条件与步骤。'], ['验证结论', '线上或测试环境的验证结果。']]),
  'update-report': sections('项目文档与用例更新报告', [['项目文档更新', '需要或已经更新的项目 spec 及章节。'], ['用例更新', '新增、修改、删除的测试用例及编号。'], ['未同步项', '暂未同步的内容与原因。']])
}
const uploadLimit = 8 * 1024 * 1024
const templates = '.specflow/templates'
const fields = ['parent','group','externalId','status','module','steps','expected','example','result','evidence']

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
  if (type === 'igroup') return `issues/groups/${code}.json`
  if (type === 'issue') return `issues/${code}/issue.json`
  const owner = index.get(parent)
  check(owner?.type === parents[type], `${code} 父编号无效`)
  const base = directory(owner)
  if (type === 'group') return `${base}/cases/groups/${code}.json`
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
  if (type === 'group') check(input.parentCase === undefined && input.attachments === undefined, '分组不支持上级用例或附件')
  item.mode = input.mode || 'standard'
  check(['light','standard','strict'].includes(item.mode), '无效项目模式')
  if (type === 'ar' || type === 'issue') item.projectIds = list(input.projectIds ?? [])
  // 问题单关联的需求（IR/SR/AR 编号）；旧数据无该字段时为 []
  if (type === 'issue') item.reqIds = list(input.reqIds ?? [])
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
    check(parents[x.type] ? parent?.type === parents[x.type] : x.type === 'igroup' || !x.parent, `${x.code} 父编号无效`)
    if (x.type === 'ar') check(x.projectIds.every(p => index.get(p)?.type === 'project'), `${x.code} 引用了不存在的项目`)
    if (x.type === 'issue') {
      check(x.projectIds.every(p => index.get(p)?.type === 'project'), `${x.code} 引用了不存在的项目`)
      check(x.reqIds.every(r => ['ir','sr','ar'].includes(index.get(r)?.type)), `${x.code} 引用了不存在的需求`)
      check(!x.group || index.get(x.group)?.type === 'igroup', `${x.code} 引用了不存在的问题单分组`)
    }
    if (x.type === 'igroup' && x.parent) {
      const chain = new Set()
      let current = x
      while (current) {
        check(!chain.has(current.code), `${x.code} 上级分组不能成环`)
        chain.add(current.code)
        if (!current.parent) break
        current = index.get(current.parent)
        check(current?.type === 'igroup', `${x.code} 父编号无效`)
      }
    }
    if (x.type === 'group' && x.group) {
      const chain = new Set([x.code])
      let current = x
      while (current.group) {
        const up = index.get(current.group)
        check(up?.type === 'group' && up.parent === x.parent, `${x.code} 上级分组必须是同一 AR 下的分组`)
        check(!chain.has(up.code), `${x.code} 上级分组不能成环`)
        chain.add(up.code)
        current = up
      }
    }
    if (x.type !== 'case') continue
    if (x.group) {
      const group = index.get(x.group)
      check(group?.type === 'group' && group.parent === x.parent, `${x.code} 分组必须在同一 AR 下`)
    }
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

let cache
export function snapshot(mode = 'none') {
  const state = gitState(mode)
  // readFiles reads the working tree, so never cache uncommitted edits.
  const cacheKey = state.root && state.head && !state.dirty ? `${state.root}:${state.head}` : null
  if (cacheKey && cache?.key === cacheKey) return { ...state, files: cache.files, items: cache.items }
  const files = {}, items = []
  const index = new Map()
  const layers = new Map(Object.keys(parents).map(type => [type, []]))
  if (state.root) for (const [path, text] of Object.entries(readFiles())) {
    if (/^users[\\/]/i.test(path)) continue
    files[path] = text
    if (!/^(projects|requirements|issues)\/.+\.json$/.test(path)) continue
    try {
      const stored = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (stored.path === path) layers.get(stored.type)?.push(stored)
    } catch { /* Unrecognized files are not update targets. */ }
  }
  // Resolve parents before children, regardless of Git's filename order.
  for (const layer of layers.values()) for (const stored of layer) {
    try {
      const item = normalize(stored, index)
      if (item.path !== stored.path || (!parents[item.type] && item.type !== 'igroup' && item.parent)) continue
      items.push(item)
      index.set(item.code, item)
    } catch { /* Ignore invalid records and their unresolved descendants. */ }
  }
  cache = cacheKey ? { key: cacheKey, root: state.root, head: state.head, user: state.user, files, items } : undefined
  return { ...state, files, items }
}
// A clean cached HEAD fully determines the content; saveFiles still re-checks branch, ownership, cleanliness and HEAD.
function cachedState(head) {
  if (!cache || cache.head !== head) return null
  try {
    const cfg = JSON.parse(readFileSync(join(dataDir(), 'git.json'), 'utf8'))
    if (cfg.root !== cache.root || cfg.users?.[cfg.root] !== cache.user) return null
  } catch { return null }
  return { root: cache.root, head: cache.head, user: cache.user, files: cache.files, items: cache.items }
}
const rank = new Map(Object.keys(parents).map((type, i) => [type, i]))
const managedRoots = ['projects', 'requirements', 'issues', 'knowledge', '.specflow']
function advance(from, head, changes, updated, removed) {
  const base = cache
  if (!base || base.head !== from) { cache = undefined; return }
  let files = { ...base.files }
  for (const [path, content] of Object.entries(changes)) {
    if (path.endsWith('.b64') || path.startsWith('users/')) continue
    if (!managedRoots.includes(path.split('/')[0]) || !/\/.+\.(?:json|md|txt)$/i.test(path) || path.includes('/assets/') || (content !== null && typeof content !== 'string')) { cache = undefined; return }
    if (content === null) delete files[path]
    else files[path] = content
  }
  files = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  const map = new Map(base.items.map(x => [x.code, x]))
  for (const code of removed) map.delete(code)
  for (const x of updated) map.set(x.code, x)
  const items = [...map.values()].sort((a, b) => rank.get(a.type) - rank.get(b.type) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  cache = { key: `${base.root}:${head}`, root: base.root, head, user: base.user, files, items }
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
function ownerDir(item) {
  return item.type === 'project' ? `projects/${item.code}` : item.type === 'issue' ? `issues/${item.code}` : directory(item)
}
function assetsRootDir(item) {
  return item.type === 'project' ? `projects/${item.code}/spec` : item.type === 'issue' ? `issues/${item.code}` : directory(item)
}
function ownerOfAsset(items, path) {
  return items.find(x => ['project', 'ar', 'issue'].includes(x.type) && inAssetsPath(path) && path.startsWith(ownerDir(x) + '/'))
}
function assetTarget(items, path) {
  string(path, '资产路径', true)
  check(!path.endsWith('/') && inAssetsPath(path), '路径必须位于 assets 子树内')
  const owner = ownerOfAsset(items, path)
  check(owner, 'assets 目录的所有者不存在')
  return owner
}
export function assetsList({ code }) {
  const snap = snapshot()
  const item = snap.items.find(x => x.code === code && ['project', 'ar', 'issue'].includes(x.type))
  check(item, '项目、AR 或问题单不存在')
  const prefix = `${assetsRootDir(item)}/assets/`
  const result = []
  for (const path of gitList(prefix).filter(p => inAssetsPath(p))) {
    const stat = lstatSync(join(snap.root, path), { throwIfNoEntry: false })
    if (!stat?.isFile()) continue
    const rel = path.slice(prefix.length)
    result.push({ path, rel, name: rel.slice(rel.lastIndexOf('/') + 1), size: stat.size, binary: !/\.(?:json|md|txt|csv|sql|xml|svg)$/i.test(path) })
  }
  return { assets: result }
}
const assetOwnerTypes = ['project', 'ar', 'issue']
export function assetsAll({ project } = {}) {
  const snap = snapshot()
  check(project === undefined || project === '' || typeof project === 'string', 'project 格式错误')
  let owners = snap.items.filter(x => assetOwnerTypes.includes(x.type))
  if (project) {
    check(owners.some(x => x.type === 'project' && x.code === project), '项目不存在')
    owners = owners.filter(x => x.type === 'project' ? x.code === project : x.projectIds?.includes(project))
  }
  const order = { project: 0, ar: 1, issue: 2 }
  owners.sort((a, b) => order[a.type] - order[b.type])
  const groups = new Map(owners.map(o => [o.code, {
    owner: { code: o.code, type: o.type, title: o.title }, base: `${assetsRootDir(o)}/assets/`, assets: []
  }]))
  const byBase = new Map([...groups.values()].map(g => [g.base, g]))
  const baseOf = /^(projects\/[^/]+\/spec\/assets\/|requirements\/[^/]+\/[^/]+\/[^/]+\/assets\/|issues\/[^/]+\/assets\/)/
  for (const prefix of ['projects/', 'requirements/', 'issues/']) {
    for (const path of gitList(prefix)) {
      const group = inAssetsPath(path) && byBase.get(path.match(baseOf)?.[1])
      if (!group) continue
      const stat = lstatSync(join(snap.root, path), { throwIfNoEntry: false })
      if (!stat?.isFile()) continue
      const rel = path.slice(group.base.length)
      group.assets.push({ path, rel, name: rel.slice(rel.lastIndexOf('/') + 1), size: stat.size, binary: !/\.(?:json|md|txt|csv|sql|xml|svg)$/i.test(path) })
    }
  }
  return { groups: [...groups.values()] }
}
export function assetRead({ path }) {
  check(ownerOfAsset(snapshot().items, path), 'assets 目录的所有者不存在')
  return readAsset(path)
}
const assetLimit = 8 * 1024 * 1024
function allowedDocument(items, path) {
  string(path, '文档路径', true)
  const slash = path.lastIndexOf('/')
  if (slash < 0 || !path.endsWith('.md')) return false
  key(path.slice(slash + 1, -3))
  const dir = path.slice(0, slash)
  return dir === templates || items.some(x => {
    const base = directory(x)
    if (x.type === 'project') return dir === `${base}/spec` || dir === `${base}/templates`
    return (x.type === 'ar' || x.type === 'issue') && dir === base
  })
}

// Check the working tree as well as readFiles: ignored files must not be clobbered.
function guard(root, path, known) {
  let current = root
  const parts = path.split('/')
  for (const [i, part] of parts.entries()) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) return false
    check(!stat.isSymbolicLink(), '不允许符号链接')
    if (i < parts.length - 1) check(stat.isDirectory(), '目录冲突')
    else check(known && stat.isFile() && stat.nlink === 1, `文件已存在或不可写: ${path}`)
  }
  return true
}

export function mutate(data) {
  const fast = typeof data.head === 'string' ? cachedState(data.head) : null
  const { root, writable, head, user, files, items } = fast || snapshot()
  if (!fast) check(root && writable, '未打开仓库或分支只读')
  check(typeof data.head === 'string' && data.head === head, '版本已变化，请刷新')
  const changes = {}, updated = [], removed = []
  let updatedRefs = 0
  const index = new Map(items.map(x => [x.code, x]))
  const now = new Date().toISOString()
  key(user)
  function putAsset(path, content, overwrite = false) {
    check(inAssetsPath(path), '资产路径无效')
    const known = Object.hasOwn(files, path)
    check(overwrite || (!known && !gitList(path).length), `拒绝覆盖已有文件: ${path}`)
    guard(root, path, overwrite ? true : known)
    changes[path] = content
  }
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
    for (const { key: name, title } of docKinds[item.type]) {
      const path = `${directory(item)}/${item.type === 'project' ? 'spec/' : ''}${name}.md`
      const local = project && files[`projects/${project}/templates/${name}.md`]
      const body = (local ?? files[`${templates}/${name}.md`])?.replace(front, '') ?? defaults[name] ?? `# ${item.title} · ${title}
`
      put(path, documentText(path, undefined, body, user, now))
    }
  }
  if (data.uploads !== undefined) check(data.op === 'upsert', '只能在保存用例时上传附件')
  switch (data.op) {
    case 'upsert': {
      const input = data.item
      check(input && typeof input === 'object', '缺少条目')
      const old = input.id ? items.find(x => x.id === input.id) : undefined
      check(!input.id || old, '条目不存在')
      const id = old?.id ?? randomUUID()
      const draft = { ...old, ...input, id }
      if (draft.type === 'case') draft.attachments = old?.attachments
      if (!old && !draft.code && ['case','run'].includes(draft.type)) draft.code = `${draft.type.toUpperCase()}-${id}`
      check(!old || draft.parent === old.parent || draft.type === 'igroup', '不能修改父级')
      const item = normalize(draft, index)
      check(!old || old.path === item.path, '不能修改编号或类型')
      check(!input.path || input.path === item.path, '路径与编号不匹配')
      validate([...items.filter(x => x !== old), item])
      if (data.uploads !== undefined) {
        check(item.type === 'case', '只有用例支持附件')
        appendUploads(item, data.uploads, put)
      }
      record(item, !!old)
      if (!old && ['project','ar','issue'].includes(item.type)) initialize(item)
      break
    }
    case 'delete': {
      const target = index.get(key(data.code))
      check(['case','group','run','igroup'].includes(target?.type), '只能删除已有的用例、分组或运行记录')
      const orphans = target.type === 'case' ? items.filter(x => x.type === 'run' && x.parent === target.code) : []
      const dropped = new Set([target, ...orphans])
      for (const x of dropped) removed.push(x.code)
      const remaining = items.filter(x => !dropped.has(x)).map(x => {
        if (target.type === 'group' && (x.type === 'case' || x.type === 'group') && x.parent === target.parent && x.group === target.code) {
          const ungrouped = { ...x, group: target.group || '' }
          record(ungrouped, true)
          return ungrouped
        }
        if (target.type === 'igroup' && x.type === 'issue' && x.group === target.code) {
          const ungrouped = { ...x, group: '' }
          record(ungrouped, true)
          return ungrouped
        }
        if (target.type === 'igroup' && x.type === 'igroup' && x.parent === target.code) {
          const reparented = { ...x, parent: target.parent || '' }
          record(reparented, true)
          return reparented
        }
        return x
      })
      validate(remaining)
      for (const item of dropped) put(item.path, null, true)
      for (const meta of target.attachments ?? []) changes[meta.path] = null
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
    case 'docDelete': {
      const { path } = data
      check(allowedDocument(items, path), '非受管文档路径')
      check(Object.hasOwn(files, path) && guard(root, path, true), '文档不存在或未跟踪')
      check(files[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1'), `拒绝删除非受管文档: ${path}`)
      changes[path] = null
      break
    }
    case 'prompt': {
      const path = `users/${user}/${key(data.name)}-${randomUUID()}.md`
      put(path, documentText(path, undefined, string(data.text, '提示词', true), user, now))
      break
    }
    case 'asset': {
      const act = data.action
      check(['write', 'mkdir', 'rename', 'delete'].includes(act), '资产操作无效')
      if (act === 'write') {
        assetTarget(items, data.path)
        let content
        if (data.base64 !== undefined) {
          check(typeof data.base64 === 'string' && data.base64.length <= 4 * Math.ceil(assetLimit / 3), '资产格式错误或超过 8 MiB')
          const bytes = Buffer.from(data.base64, 'base64')
          check(bytes.toString('base64') === data.base64 && bytes.length <= assetLimit, '资产必须是标准 Base64 且不超过 8 MiB')
          content = { base64: data.base64 }
        } else {
          check(typeof data.text === 'string' && !data.text.includes('\0'), '需要 text 或 base64')
          content = data.text
        }
        putAsset(data.path, content, true)
      } else if (act === 'mkdir') {
        const dir = data.path.replace(/\/+$/, '')
        assetTarget(items, dir)
        putAsset(`${dir}/.gitkeep`, '', true)
      } else if (act === 'rename' || act === 'delete') {
        const from = data.path ?? data.from
        const owner = assetTarget(items, from)
        const dirPrefix = `${assetsRootDir(owner)}/assets/`
        const tracked = gitList(dirPrefix).filter(p => inAssetsPath(p))
        const affected = tracked.filter(p => p === from || p.startsWith(from + '/'))
        check(affected.length, '资产不存在或未跟踪')
        const rename = act === 'rename' && affected.length > 0
        let to = null, toRel = null, fromRel = null
        if (rename) {
          to = data.to
          check(typeof to === 'string' && to !== from, '目标路径无效')
          assetTarget(items, to)
          check(!tracked.some(p => p === to || p.startsWith(to + '/')), '目标路径已存在')
          check(!to.startsWith(from + '/'), '不能将目录移入自身')
          fromRel = from.slice(dirPrefix.length)
          toRel = to.slice(dirPrefix.length)
        }
        for (const p of affected) {
          if (Object.hasOwn(changes, p)) continue
          const asset = readAsset(p)
          const content = asset.binary ? { base64: asset.base64 } : asset.text
          if (rename) {
            const q = p === from ? to : to + p.slice(from.length)
            putAsset(q, content, false)
          }
          changes[p] = null
        }
        if (rename) {
          const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          const tail = `(?=$|[\\s"'\\]\\)>},;]|/)`
          // 完整路径引用（任何文档，跨所有者）；同所有者的 assets/<rel> 相对引用只在所有者目录内改写。
          // 编辑器按百分号编码写入引用（空格、括号、% 等），因此原始与编码两种写法都要匹配，新路径统一按编码写回。
          const enc = x => x.replace(/[\s()%<>"]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
          const alt = x => [...new Set([x, enc(x)])].sort((a, b) => b.length - a.length).map(esc).join('|')
          const full = new RegExp(`(?<![\\w/-])(?:${alt(dirPrefix + fromRel)})${tail}`, 'g')
          const relative = new RegExp(`(?<![\\w/-])assets/(?:${alt(fromRel)})${tail}`, 'g')
          const scope = `${ownerDir(owner)}/`
          const moved = new Set(affected)
          for (const [mpath, text] of Object.entries(files)) {
            if (!mpath.endsWith('.md') || moved.has(mpath)) continue
            let count = 0
            let next = text.replace(full, () => { count++; return enc(dirPrefix + toRel) })
            if (mpath.startsWith(scope)) next = next.replace(relative, () => { count++; return `assets/${enc(toRel)}` })
            if (next !== text) {
              put(mpath, next, true)
              updatedRefs += count
            }
          }
        }
      }
      break
    }
    default: throw Error('不支持的操作')
  }
  const paths = Object.keys(changes)
  if (fast && !paths.length) check(gitState('none').writable, '未打开仓库或分支只读')
  const saved = paths.length && saveFiles(changes, head, `SpecFlow: ${data.op} ${updated[0]?.code ?? ''}`.trim())
  if (saved && saved.head !== head) advance(head, saved.head, changes, updated, removed)
  const item = updated.find(x => x.code === data.code) ?? updated[0] ?? null
  const path = data.op === 'doc' ? data.path : item?.path ?? paths[0] ?? null
  const { prevHead, commit, unpushed, unpushedAll, ahead } = saved || {}
  return { head: saved?.head ?? head, paths, items: updated, item, path, updatedRefs, removed, prevHead: prevHead ?? head, ...(saved ? { commit, unpushed, unpushedAll, ahead } : {}) }
}
