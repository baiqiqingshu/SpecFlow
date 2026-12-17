const stateName = {pending:'待领取', claimed:'已领取', running:'执行中', done:'已完成', failed:'失败'}
const targetName = {session:'主会话领取', miniapp:'小应用', native:'原生会话'}
const skillState = {installed:'已安装', updated:'已更新（旧版已备份）', unchanged:'已是最新', failed:'失败'}
const fmt = t => t ? new Date(t).toLocaleString('zh-CN', {hour12:false}) : '—'

export function render(el, ctx) {
  const {s, esc, copy, toast, api} = ctx
  const saved = () => localStorage.getItem('specflow-ob-project') || ''
  let info = null, last = null
  const roots = (s?.roots || []).filter(r => typeof r === 'string')

  el.innerHTML = `<div class="stack ob-root">
    <div class="intro"><h2>OpenBitFun 集成</h2><div class="muted" data-slot="native">正在读取原生会话配置…</div></div>
    <section class="card ob-card" data-part="claim"><h2>主会话手动领取</h2>
      <ol class="ob-steps">
        <li>在 SpecFlow 点击“执行”，任务加入待领取队列（弹框会给出领取指令）。</li>
        <li>打开想执行的 OpenBitFun 会话（助手“小舟”或某个项目工作区下的会话），发送下面的领取指令，或只说“领取 SpecFlow 任务”。</li>
        <li>该会话的 Agent 借助 <code>sf-desktop</code> 技能运行 <code>node cli.mjs tasks claim</code> 取得任务，在当前会话执行，并用 <code>tasks report</code> 回报；进度在下方“任务队列”可见。</li>
      </ol>
      <div class="ob-line"><code data-slot="claim">加载中…</code><button type="button" class="primary" data-act="copy-claim" disabled>复制领取指令</button></div>
      <div class="muted">前提：已在下方安装 skill（sf-desktop）。CLI 命令：<code>tasks list</code> 查看待领取任务，<code>tasks claim [任务ID]</code> 领取，<code>tasks report &lt;任务ID&gt; --state running|done|failed --message "…"</code> 回报。</div>
    </section>
    <section class="card ob-card" data-part="status"><h2>连接状态</h2><div data-slot="status" class="muted">加载中…</div></section>
    <section class="card ob-card"><h2>安装</h2>
      <h3>小应用“SpecFlow 桥”（可选：后台会话方式）</h3>
      <div class="row"><button type="button" class="primary" data-act="host-install">安装/更新到 OpenBitFun</button><button type="button" data-act="host-check">重新检测</button></div>
      <div class="muted" data-slot="host">检测中…</div>
      <div class="muted">直接写入 OpenBitFun 的小应用目录（已预置本机地址与令牌）；SpecFlow 启动时也会自动安装/更新，config.json 中设 <code>openbitfun.autoSync: false</code> 可关闭。</div>
      <div class="row"><button type="button" data-act="miniapp">备选：生成导入包并打开文件夹</button><button type="button" data-act="copy-path" disabled>复制包路径</button></div>
      <div class="muted" data-slot="miniapp">自动安装不可用时，在 OpenBitFun：首页 → 小应用 → <b>导入小应用</b> → 选择生成的文件夹。手动导入会分配新的随机 ID，重复导入会产生副本，请先删除旧的。</div>
      <h3>内置 skill（sf、sf-desktop；主会话领取必需）</h3>
      <div class="ob-grid"><label>项目目录（项目级安装到其 .agents/skills/）<input data-field="project" list="ob-roots" placeholder="D:\\code\\my-project" value="${esc(saved())}"></label>
        <datalist id="ob-roots">${roots.map(r => `<option value="${esc(r)}">`).join('')}</datalist></div>
      <div class="row"><button type="button" class="primary" data-act="skills-project">安装到项目</button><button type="button" data-act="skills-global">安装到全局</button><button type="button" data-act="skills-refresh">刷新状态</button></div>
      <div data-slot="skills" class="muted">加载中…</div>
      <div data-slot="skillResult"></div>
    </section>
    <section class="card ob-card"><div class="toolbar"><h2>任务队列</h2><button type="button" data-act="clear">清理已完成</button></div><div data-slot="tasks" class="muted">加载中…</div></section>
    <section class="card ob-card"><h2>使用说明</h2><ol class="ob-steps">
      <li>未启用原生执行时，任务默认进入待领取队列，保留 24 小时。在目标 OpenBitFun 会话发送“领取 SpecFlow 任务”，即可在主对话区执行和查看历史。</li>
      <li>会话工作区若不是任务的项目目录，Agent 会用绝对路径读写项目文件；在项目会话中领取则可直接用相对路径。</li>
      <li>安装 <code>sf-desktop</code> 后，Agent 可用 <code>node cli.mjs status/items/note/report</code> 更新需求状态、追加进度，用 <code>tasks report</code> 回报结果。</li>
      <li><b>小应用后台会话（可选）</b>：导入并打开“SpecFlow 桥”后，“执行”弹框中可改用“小应用后台会话”；任务由小应用轮询领取，直接启动一个助手 Agent 会话并立即开始执行，会话显示在右下角悬浮助手气泡中（可随时输入补充指令介入）；OpenBitFun 2.0 走普通助手会话，1.0.13 为小应用自有会话（不在主会话列表，需在小应用里点“打开会话”）。小应用顶部“新建会话”可手动启动助手会话。</li>
      <li>小应用限制：不能监听端口，宿主禁止 <code>net.fetch</code> 访问本机地址，因此通过 <code>curl</code> 轮询；自动安装会写入 <code>compiled.html</code> 占位文件（宿主打开小应用时按 <code>source/</code> 重新编译），不会再因缺少它而打不开。1.0.13 独立窗口模式下复用旧会话可能报 workspace 不匹配，气泡补充指令会自动新建会话；仍失败请改用主会话领取。</li>
    </ol></section>
  </div>`
  const slot = name => el.querySelector(`[data-slot="${name}"]`)
  const field = el.querySelector('[data-field="project"]')
  field.onchange = () => localStorage.setItem('specflow-ob-project', field.value.trim())
  const project = () => { const v = field.value.trim(); localStorage.setItem('specflow-ob-project', v); return v }

  const renderStatus = () => {
    if (!last || !info) return
    slot('status').className = ''
    slot('status').innerHTML = `<div class="ob-line"><span class="ob-dot" data-on="${last.connected}"></span><b>${last.connected ? '小应用已连接（可选后台会话）' : '小应用未连接（不影响主会话领取）'}</b>
      <span class="muted">最近轮询：${esc(fmt(last.lastPollAt))} · 主会话待领取 ${last.pendingSession ?? 0} 个 · 小应用待领取 ${last.pendingMiniapp ?? 0} 个</span></div>
      <div class="ob-line"><span class="muted">桥接地址</span><code>${esc(info.url)}</code><button type="button" data-act="copy-url">复制地址</button>
      <span class="muted">令牌</span><code>${esc(info.token.slice(0, 4))}…${esc(info.token.slice(-4))}</code><button type="button" data-act="copy-token">复制令牌</button></div>
      ${last.connected ? '' : '<div class="muted">仅在使用小应用后台会话时需要连接：请确认已导入“SpecFlow 桥”并保持打开，且其令牌与此处一致（用本页生成的导入包会自动预置）。主会话领取无需小应用。</div>'}`
  }
  const renderTasks = () => {
    const list = last?.tasks || []
    slot('tasks').className = list.length ? '' : 'muted'
    slot('tasks').innerHTML = list.length ? `<table class="ob-table"><thead><tr><th>任务</th><th>方式</th><th>状态</th><th>创建</th><th>会话</th><th>说明</th></tr></thead><tbody>${list.map(t =>
      `<tr><td>${esc(t.title)}${t.code ? ` <span class="muted">${esc(t.code)}</span>` : ''}</td><td>${esc(targetName[t.target] || '—')}</td><td><span class="ob-state" data-state="${esc(t.state)}">${esc(t.target==='native'&&t.state==='pending'?'待宿主确认':stateName[t.state]||t.state)}</span></td><td>${esc(fmt(t.createdAt))}</td><td>${t.sessionId ? `<code title="${esc(t.sessionId)}">${esc(t.sessionId.slice(0, 10))}</code>` : '—'}</td><td class="muted">${esc(t.message || '')}</td></tr>`).join('')}</tbody></table>`
      : '暂无任务。点击“执行”后会出现在这里。'
  }
  const poll = async () => {
    try {
      last = await api('bridgeStatus')
      slot('native').textContent = last.nativeEnabled ? '已配置原生执行：点击“执行”会把任务直接派发到 OpenBitFun 主对话区，不需要小应用或复制指令。' : '未启用原生执行。可按《Agent 部署说明书》完成一次性授权，或使用下方的手动领取。'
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
  const hostLine = {
    check: {installed: '尚未安装到 OpenBitFun，点“安装/更新到 OpenBitFun”。', updated: '已安装旧版本（小应用源、地址或令牌有变化），点“安装/更新到 OpenBitFun”更新。', unchanged: '已安装最新版本。'},
    done: {installed: '已安装到 OpenBitFun。若 OpenBitFun 正在运行且小应用列表里没有“SpecFlow 桥”，请重启 OpenBitFun。', updated: '已更新，请在 OpenBitFun 中关闭并重新打开“SpecFlow 桥”。', unchanged: '已是最新，无需更新。'},
  }
  const renderHost = r => {
    const box = slot('host')
    box.className = r.status === 'skipped' ? 'muted' : ''
    if (r.status === 'skipped') return void (box.innerHTML = `${esc(r.reason || '未检测到 OpenBitFun')}：可先安装并启动一次 OpenBitFun 后点“重新检测”，或使用下方导入包方式。`)
    const others = r.others?.length ? `<div class="muted">另有 ${r.others.length} 个以前手动导入的“SpecFlow 桥”副本（随机 ID，不会自动删除）；确认新版可用后可在 OpenBitFun 小应用列表中删除：${r.others.map(o => `<code>${esc(o.id)}</code>`).join(' ')}</div>` : ''
    box.innerHTML = `<div class="ob-line"><span class="ob-dot" data-on="${r.status === 'unchanged' || !r.check}"></span><b>${esc((r.check ? hostLine.check : hostLine.done)[r.status] || r.status)}</b></div>
      <div class="ob-line"><span class="muted">目录</span><code>${esc(r.path)}</code></div>${others}`
  }
  const host = async check => {
    const r = await api('installMiniappHost', {check})
    renderHost(r)
    if (!check) toast(r.status === 'skipped' ? '未检测到 OpenBitFun' : hostLine.done[r.status] || r.status)
  }
  let miniappPath = ''
  el.onclick = async e => {
    const btn = e.target.closest('button[data-act]')
    if (!btn) return
    const act = btn.dataset.act
    try {
      if (act === 'copy-claim') await copy(info.claim)
      else if (act === 'copy-url') await copy(info.url)
      else if (act === 'copy-token') await copy(info.token)
      else if (act === 'copy-path') await copy(miniappPath)
      else if (act === 'host-check') await host(true)
      else if (act === 'host-install') { btn.disabled = true; try { await host(false) } finally { btn.disabled = false } }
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

  api('bridgeInfo').then(r => { info = r; slot('claim').textContent = r.claim; el.querySelector('[data-act="copy-claim"]').disabled = false; miniappPath = r.miniappBuilt ? r.miniappPath : ''; if (miniappPath) el.querySelector('[data-act="copy-path"]').disabled = false; renderStatus() }).catch(err => toast(err.message))
  poll()
  loadSkills()
  host(true).catch(err => { slot('host').textContent = `检测失败：${err.message}` })
  const timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); poll() }, 3000)
}
