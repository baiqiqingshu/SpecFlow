const stateName = {pending:'等待领取', running:'执行中', done:'已完成', failed:'失败'}
const skillState = {installed:'已安装', updated:'已更新（旧版已备份）', unchanged:'已是最新', failed:'失败'}
const fmt = t => t ? new Date(t).toLocaleString('zh-CN', {hour12:false}) : '—'

export function render(el, ctx) {
  const {s, esc, copy, toast, api} = ctx
  const saved = () => localStorage.getItem('specflow-ob-project') || ''
  let info = null, last = null
  const roots = (s?.roots || []).filter(r => typeof r === 'string')

  el.innerHTML = `<div class="stack ob-root">
    <div class="intro"><h2>OpenBitFun 集成</h2><div class="muted">在桌面端点击“在 OpenBitFun 执行”，任务经本机桥接送到 OpenBitFun 小应用，自动创建 Agent 会话；可在 OpenBitFun 中观察并随时介入。</div></div>
    <section class="card ob-card" data-part="status"><h2>连接状态</h2><div data-slot="status" class="muted">加载中…</div></section>
    <section class="card ob-card"><h2>安装</h2>
      <h3>1. 小应用“SpecFlow 桥”</h3>
      <div class="row"><button type="button" class="primary" data-act="miniapp">生成导入包并打开文件夹</button><button type="button" data-act="copy-path" disabled>复制包路径</button></div>
      <div class="muted" data-slot="miniapp">包内已预置本机地址与令牌。生成后在 OpenBitFun：首页 → 小应用 → <b>导入小应用</b> → 选择生成的文件夹（OpenBitFun 目前仅支持文件夹导入，不支持拖入或命令行）。导入后打开“SpecFlow 桥”并保持打开。重复导入会产生副本，请先删除旧的。</div>
      <h3>2. 内置 skill（sf、sf-desktop）</h3>
      <div class="ob-grid"><label>项目目录（项目级安装到其 .agents/skills/）<input data-field="project" list="ob-roots" placeholder="D:\\code\\my-project" value="${esc(saved())}"></label>
        <datalist id="ob-roots">${roots.map(r => `<option value="${esc(r)}">`).join('')}</datalist></div>
      <div class="row"><button type="button" class="primary" data-act="skills-project">安装到项目</button><button type="button" data-act="skills-global">安装到全局</button><button type="button" data-act="skills-refresh">刷新状态</button></div>
      <div data-slot="skills" class="muted">加载中…</div>
      <div data-slot="skillResult"></div>
    </section>
    <section class="card ob-card"><div class="toolbar"><h2>任务队列</h2><button type="button" data-act="clear">清理已完成</button></div><div data-slot="tasks" class="muted">加载中…</div></section>
    <section class="card ob-card"><h2>使用说明</h2><ol class="ob-steps">
      <li>先启动 SpecFlow，安装并打开“SpecFlow 桥”小应用（上方“连接状态”变为已连接）。</li>
      <li>在文档页或技能工作流页点击<b>在 OpenBitFun 执行</b>，任务进入下方队列，小应用几秒内领取并创建 <code>[SpecFlow] 编号 工作流</code> 会话。</li>
      <li>会话属于小应用自有会话（<b>不在 OpenBitFun 主会话列表</b>）：在“SpecFlow 桥”里点任务的<b>打开会话</b>，右下角气泡显示 Agent 执行过程；在气泡输入框直接输入即可补充指令、随时介入。</li>
      <li>会话工作区：默认“项目会话”按任务的工作目录创建，若 OpenBitFun 拒绝则自动降级为“助理会话”（工作区是小应用数据目录，提示词中会注明项目目录，Agent 须用绝对路径）。可在小应用“连接设置”切换。</li>
      <li>安装 <code>sf-desktop</code> 后，Agent 可用 <code>node cli.mjs status/items/note/report</code> 更新需求状态、追加进度并回报结果。</li>
      <li>限制：小应用不能监听端口，且宿主禁止 <code>net.fetch</code> 访问本机地址，因此通过 <code>curl</code> 轮询；小应用关闭或 OpenBitFun 退出后不再领取任务；重启 OpenBitFun 后项目会话无法再从列表恢复。</li>
    </ol></section>
  </div>`
  const slot = name => el.querySelector(`[data-slot="${name}"]`)
  const field = el.querySelector('[data-field="project"]')
  field.onchange = () => localStorage.setItem('specflow-ob-project', field.value.trim())
  const project = () => { const v = field.value.trim(); localStorage.setItem('specflow-ob-project', v); return v }

  const renderStatus = () => {
    if (!last || !info) return
    slot('status').className = ''
    slot('status').innerHTML = `<div class="ob-line"><span class="ob-dot" data-on="${last.connected}"></span><b>${last.connected ? '小应用已连接' : '小应用未连接'}</b>
      <span class="muted">最近轮询：${esc(fmt(last.lastPollAt))} · 待领取 ${last.pending} 个</span></div>
      <div class="ob-line"><span class="muted">桥接地址</span><code>${esc(info.url)}</code><button type="button" data-act="copy-url">复制地址</button>
      <span class="muted">令牌</span><code>${esc(info.token.slice(0, 4))}…${esc(info.token.slice(-4))}</code><button type="button" data-act="copy-token">复制令牌</button></div>
      ${last.connected ? '' : '<div class="muted">未连接：请确认已导入“SpecFlow 桥”小应用并保持打开，且其令牌与此处一致（用本页生成的导入包会自动预置）。</div>'}`
  }
  const renderTasks = () => {
    const list = last?.tasks || []
    slot('tasks').className = list.length ? '' : 'muted'
    slot('tasks').innerHTML = list.length ? `<table class="ob-table"><thead><tr><th>任务</th><th>状态</th><th>创建</th><th>会话</th><th>说明</th></tr></thead><tbody>${list.map(t =>
      `<tr><td>${esc(t.title)}${t.code ? ` <span class="muted">${esc(t.code)}</span>` : ''}</td><td><span class="ob-state" data-state="${esc(t.state)}">${esc(stateName[t.state] || t.state)}</span></td><td>${esc(fmt(t.createdAt))}</td><td>${t.sessionId ? `<code title="${esc(t.sessionId)}">${esc(t.sessionId.slice(0, 10))}</code>` : '—'}</td><td class="muted">${esc(t.message || '')}</td></tr>`).join('')}</tbody></table>`
      : '暂无任务。点击“在 OpenBitFun 执行”后会出现在这里。'
  }
  const poll = async () => {
    try {
      last = await api('bridgeStatus')
      renderStatus()
      renderTasks()
    } catch (e) { slot('status').textContent = `读取失败：${e.message}` }
  }
  const loadSkills = async () => {
    try {
      const r = await api('skillsStatus', {target: field.value.trim()})
      slot('skills').className = ''
      slot('skills').innerHTML = r.available.length ? `<table class="ob-table"><thead><tr><th>范围</th><th>目录</th>${r.available.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${r.scopes.map(sc =>
        `<tr><td>${sc.scope === 'global' ? '全局' : '项目'}</td><td class="muted">${esc(sc.dir)}</td>${sc.skills.map(k => `<td>${k.installed ? (k.upToDate ? '已安装' : '已安装（有差异，可更新）') : '未安装'}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '未找到内置 skill 源目录'
    } catch (e) { slot('skills').textContent = `读取失败：${e.message}` }
  }
  const installSkills = async scope => {
    const target = project()
    if (scope === 'project' && !target) return toast('请先填写项目目录')
    try {
      const r = await api('installSkills', {scope, target})
      slot('skillResult').innerHTML = `<ul class="ob-result">${r.map(x => `<li><b>${esc(x.name)}</b> ${esc(skillState[x.status] || x.status)}<span class="muted"> ${esc(x.error || x.path)}${x.backup ? ` · 备份：${esc(x.backup)}` : ''}</span></li>`).join('')}</ul>`
      toast(r.some(x => x.status === 'failed') ? '部分 skill 安装失败' : 'skill 安装完成，请在 OpenBitFun 新会话中确认已加载')
      loadSkills()
    } catch (e) { toast(e.message) }
  }
  let miniappPath = ''
  el.onclick = async e => {
    const btn = e.target.closest('button[data-act]')
    if (!btn) return
    const act = btn.dataset.act
    try {
      if (act === 'copy-url') await copy(info.url)
      else if (act === 'copy-token') await copy(info.token)
      else if (act === 'copy-path') await copy(miniappPath)
      else if (act === 'skills-project') await installSkills('project')
      else if (act === 'skills-global') await installSkills('global')
      else if (act === 'skills-refresh') await loadSkills()
      else if (act === 'clear') { const r = await api('bridgeClear'); toast(`已清理 ${r.removed} 条`); await poll() }
      else if (act === 'miniapp') {
        btn.disabled = true
        try {
          const r = await api('installMiniapp', {open: true})
          miniappPath = r.path
          slot('miniapp').innerHTML = `<div>${esc(r.text).replace(/\n/g, '<br>')}</div><div class="muted">单文件版（供 OpenBitFun Agent 的创建小应用能力使用）：<code>${esc(r.json)}</code></div>`
          slot('miniapp').className = ''
          el.querySelector('[data-act="copy-path"]').disabled = false
          await copy(r.path)
        } finally { btn.disabled = false }
      }
    } catch (err) { toast(err.message) }
  }

  api('bridgeInfo').then(r => { info = r; miniappPath = r.miniappBuilt ? r.miniappPath : ''; if (miniappPath) el.querySelector('[data-act="copy-path"]').disabled = false; renderStatus() }).catch(err => toast(err.message))
  poll()
  loadSkills()
  const timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); poll() }, 3000)
}
