// SpecFlow 桥（可选的后台会话方式）：轮询 SpecFlow 桌面端 target=miniapp 的任务 → 启动 OpenBitFun 助手 Agent 会话 → 回报状态。
// 默认的“主会话领取”不经过本应用（见 sf-desktop 技能的 tasks claim）。
// 小应用的 app.net.fetch 会拦截 127.0.0.1/内网地址（宿主 SSRF 过滤），因此默认经 app.shell.exec 调用 curl；net.fetch 可用时自动优先。
// 会话：OpenBitFun 2.0 走 app.chat.open + app.chat.sendMessage（助手普通会话）；1.0.13 用 app.agent.run 直接新建并启动会话，再用 app.chat.focusSession 在气泡中打开。
(() => {
  // 由 SpecFlow「安装小应用」写入的预置配置；手动导入时为空，在界面填写即可。
  const PRESET = /*SF_PRESET*/{"base":"","token":""}/*END*/;
  const DEFAULT_BASE = 'http://127.0.0.1:42731';
  // 1.0.13 的 appDataWorkspace 必须是单段相对路径，创建与后续复用保持一致；不要传 workspacePath（独立窗口模式下宿主会注入 \\?\ 前缀）。
  const APP_DATA_WORKSPACE = 'assistant';
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const msg = (e) => String(e && e.message || e);
  let cfg = { base: PRESET.base || DEFAULT_BASE, token: PRESET.token || '', mode: 'assistant', autoFocus: true, paused: false };
  let tasks = [];
  let transport = '';
  let online = false;
  let focused = '';
  let claimed = false;
  let claimError = '';
  let errKind = '';
  const live = new Set();
  const norm = (s) => String(s || '').replace(/\/+$/, '');
  const short = (s, n) => (String(s || '').length > n ? String(s).slice(0, n) + '…' : String(s || ''));
  const fmt = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const STATE = { pending: ['等待', ''], running: ['执行中', 'warn'], done: ['已完成', 'ok'], failed: ['失败', 'bad'] };

  async function load() {
    try { const c = await app.storage.get('cfg'); if (c && typeof c === 'object') cfg = { ...cfg, ...c }; } catch {}
    if (PRESET.token && !cfg.token) cfg.token = PRESET.token;
    if (PRESET.base && (!cfg.base || cfg.base === DEFAULT_BASE)) cfg.base = PRESET.base;
    try { const t = await app.storage.get('tasks'); if (Array.isArray(t)) tasks = t; } catch {}
    for (const t of tasks) if (t.state === 'running' && !live.has(t.id)) t.interrupted = true;
  }
  const saveCfg = () => app.storage.set('cfg', cfg).catch(() => {});
  const saveTasks = () => {
    const write = () => app.storage.set('tasks', tasks.slice(0, 40));
    return write().catch(() => setTimeout(() => write().catch(() => {}), 400));
  };

  // ── 传输层：优先 app.net.fetch，被宿主拦截回环地址时回退 curl ──
  async function viaNet(method, path, wait) {
    const r = await app.net.fetch(norm(cfg.base) + path, { method, headers: { 'X-SpecFlow-Token': cfg.token } });
    return { status: r.status, text: String(r.body || '') };
  }
  async function viaCurl(method, path, wait) {
    const args = ['curl', '-s', '--noproxy', '*', '-m', String((wait || 0) + 10), '-X', method, '-H', 'X-SpecFlow-Token: ' + cfg.token, '-w', '\n%{http_code}', norm(cfg.base) + path];
    let out;
    try { out = await app.shell.exec(args, { timeout: ((wait || 0) + 15) * 1000 }); } catch (e) {
      const m = msg(e);
      throw new Error(/exit 7\b|Failed to connect|refused/i.test(m) ? '无法连接 SpecFlow（请确认桌面端已启动，地址正确）' : /exit 28\b|timed out/i.test(m) ? '请求超时' : /Command not in allowlist/i.test(m) ? '缺少 curl 权限：请在应用权限中允许 curl' : m);
    }
    const s = String(out && out.stdout || '');
    const i = s.lastIndexOf('\n');
    return { status: Number(s.slice(i + 1)) || 0, text: s.slice(0, i) };
  }
  async function http(method, path, wait) {
    if (!cfg.token) throw new Error('未配置令牌');
    if (!transport) await detect();
    const r = transport === 'net' ? await viaNet(method, path, wait) : await viaCurl(method, path, wait);
    let data = {};
    try { data = JSON.parse(r.text || '{}'); } catch {}
    if (r.status === 401) throw new Error('令牌无效，请从 SpecFlow「OpenBitFun 集成」页重新复制');
    if (r.status >= 400 || r.status === 0) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function detect() {
    const u = '/bridge/ping';
    try { const r = await viaNet('GET', u); if (r.status === 200 && /specflow-bridge/.test(r.text)) { transport = 'net'; return; } } catch {}
    transport = 'curl';
  }
  const report = (id, body) => {
    const q = new URLSearchParams({ id, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== '')) }).toString();
    return http('GET', '/bridge/report?' + q).catch((e) => setErr('回报失败：' + e.message));
  };

  // ── 会话桥接：2.0 用普通助手会话，1.0.13 用 app.agent.run 新建并启动 ──
  const isV2Chat = () => typeof app.chat?.open === 'function' && typeof app.chat?.sendMessage === 'function';
  // 幂等领取气泡输入框；失败必须显式提示（focusSession 依赖它）
  async function claim() {
    if (claimed) return true;
    try {
      if (!app.chat || typeof app.chat.claimComposer !== 'function') throw new Error('宿主未提供 app.chat.claimComposer');
      await app.chat.claimComposer({
        title: 'SpecFlow 任务会话',
        composer: { placeholder: '向当前 SpecFlow 任务会话补充指令…' },
        welcome: { title: 'SpecFlow 任务会话', description: '在“任务”列表点“打开会话”，即可在此观察 Agent 执行并随时输入补充指令。', suggestions: [] },
      });
      claimed = true; claimError = '';
      return true;
    } catch (e) { claimError = msg(e); setErr('领取会话输入框失败：' + claimError); return false; }
  }
  function buildPrompt(t, project) {
    const head = [`【SpecFlow 任务】${t.title || ''}`.trim()];
    if (t.code) head.push(`编号：${t.code}${t.project ? `（项目 ${t.project}）` : ''}`);
    if (t.workflow) head.push(`工作流：${t.workflow}`);
    head.push(`桌面端任务ID：${t.id}`);
    if (t.cwd) head.push(project ? `工作目录：${t.cwd}` : `项目目录：${t.cwd}（本会话工作区不是该目录，读写项目文件请一律使用该目录下的绝对路径）`);
    head.push('完成后如已安装 sf-desktop 技能，请按其说明更新需求状态、追加进度并回报任务结果。');
    return head.join('\n') + '\n\n' + t.prompt;
  }
  // 直接启动一个新会话并开始一轮：2.0 = 助手普通会话；1.0.13 = app.agent.run（不传 sessionId/workspacePath）
  async function startSession(prompt, displayText, sessionName) {
    await claim();
    if (isV2Chat()) {
      try { await app.chat.open({}); } catch { /* 打不开普通会话不阻塞发送 */ }
      const r = await app.chat.sendMessage({ text: prompt, displayText });
      if (!r || !r.sessionId) throw new Error('app.chat.sendMessage 未返回 sessionId');
      return { sessionId: r.sessionId, turnId: r.turnId, kind: '助手会话' };
    }
    const errs = [];
    try {
      if (typeof app.agent?.run !== 'function') throw new Error('宿主未提供 app.agent.run');
      const r = await app.agent.run(prompt, { sessionName, displayText, appDataWorkspace: APP_DATA_WORKSPACE });
      if (!r || !r.sessionId) throw new Error('run 未返回 sessionId');
      return { sessionId: r.sessionId, turnId: r.turnId, kind: '助手会话' };
    } catch (e) { errs.push('直接 run：' + msg(e)); }
    // 兼容其他宿主版本：ensureSession 新建后再 run
    try {
      if (typeof app.agent?.ensureSession !== 'function') throw new Error('宿主未提供 app.agent.ensureSession');
      const s = await app.agent.ensureSession({ sessionName, appDataWorkspace: APP_DATA_WORKSPACE });
      if (!s || !s.sessionId) throw new Error('ensureSession 未返回 sessionId');
      const r = await app.agent.run(prompt, { sessionId: s.sessionId, sessionName, displayText, appDataWorkspace: APP_DATA_WORKSPACE });
      if (!r || !r.sessionId) throw new Error('run 未返回 sessionId');
      return { sessionId: r.sessionId, turnId: r.turnId, kind: '助手会话' };
    } catch (e) { errs.push('ensureSession + run：' + msg(e)); }
    throw new Error(errs.join('；') + '（若仍失败请改用 SpecFlow 的“主会话领取”）');
  }
  async function handle(t) {
    let rec = tasks.find((x) => x.id === t.id);
    if (rec && rec.sessionId) { await report(t.id, { state: rec.state === 'running' ? 'running' : rec.state, sessionId: rec.sessionId }); return; }
    rec = { id: t.id, title: t.title || t.workflow || '任务', code: t.code, workflow: t.workflow, cwd: t.cwd, state: 'running', at: Date.now(), message: '' };
    tasks.unshift(rec); live.add(t.id); render();
    const name = `[SpecFlow] ${[t.code, t.workflow].filter(Boolean).join(' ') || short(t.title, 30)}`;
    const display = short(t.title || name, 60);
    try {
      const r = await startSession(buildPrompt(t, false), display, name);
      rec.sessionId = r.sessionId; rec.turnId = r.turnId; rec.kind = r.kind; rec.sessionName = name;
      if (!isV2Chat()) rec.appDataWorkspace = APP_DATA_WORKSPACE;
      await report(t.id, { state: 'running', sessionId: rec.sessionId, message: rec.kind + (rec.message ? '；' + rec.message : '') });
      if (cfg.autoFocus) await focus(rec);
    } catch (e) {
      rec.state = 'failed'; rec.message = '创建会话失败：' + msg(e); live.delete(t.id);
      await report(t.id, { state: 'failed', message: rec.message });
    }
    saveTasks(); render();
  }
  // 在右下角悬浮助手气泡中打开会话；错误始终显式提示
  async function focus(rec, quiet) {
    if (!rec.sessionId) return;
    try {
      if (!(await claim())) throw new Error(claimError || '领取会话输入框失败');
      // 1.0.13：重开小应用后 live 为空，先恢复会话绑定再聚焦
      if (!isV2Chat() && !live.has(rec.id)) {
        try {
          if (typeof app.agent?.ensureSession !== 'function') throw new Error('宿主未提供 app.agent.ensureSession');
          await app.agent.ensureSession({ sessionId: rec.sessionId, sessionName: rec.sessionName || rec.title, appDataWorkspace: rec.appDataWorkspace || APP_DATA_WORKSPACE });
          live.add(rec.id);
        } catch (e) { setErr('无法打开会话：' + msg(e)); return; }
      }
      if (focused && focused !== rec.sessionId) { try { await app.chat.clearSession(); } catch {} }
      await app.chat.focusSession(rec.sessionId);
      focused = rec.sessionId;
    } catch (e) {
      const m = msg(e);
      setErr('无法打开会话：' + m);
      if (!quiet) { rec.message = (rec.message ? rec.message + '；' : '') + '打开会话失败：' + m; saveTasks(); render(); }
    }
  }
  // 手动启动一个助手会话（顶部“新建会话”按钮）
  async function startAssistant() {
    setErr('');
    const prompt = '【SpecFlow】新会话已启动。请读取 SpecFlow 技能（如已安装 sf / sf-desktop），等待我在 SpecFlow 桌面端下发任务，或直接告诉我你要处理的项目、需求或问题单编号。';
    const display = '启动 SpecFlow 助手会话';
    const name = 'SpecFlow 助手';
    try {
      const r = await startSession(prompt, display, name);
      const rec = { id: 'local-' + Date.now(), title: '手动启动的助手会话', local: true, kind: r.kind, state: 'running', at: Date.now(), message: '', sessionId: r.sessionId, turnId: r.turnId, sessionName: name };
      if (!isV2Chat()) rec.appDataWorkspace = APP_DATA_WORKSPACE;
      tasks.unshift(rec); live.add(rec.id); saveTasks(); render();
      await focus(rec);
    } catch (e) { setErr('创建会话失败：' + msg(e)); }
  }

  // ── Agent 事件：回报完成/失败（2.0 的 sourceEvent 为 dialog-turn-completed 等） ──
  function onAgentEvent(ev) {
    if (!ev || !ev.sessionId) return;
    const rec = tasks.find((t) => t.sessionId === ev.sessionId);
    if (!rec || (ev.turnId && rec.turnId && ev.turnId !== rec.turnId)) return;
    const src = String(ev.sourceEvent || '');
    if (src.endsWith('dialog-turn-completed')) {
      const ok = ev.success !== false;
      rec.state = ok ? 'done' : 'failed'; rec.message = ok ? '本轮执行完成' : '本轮执行未成功';
    } else if (src.endsWith('dialog-turn-failed')) {
      rec.state = 'failed'; rec.message = String(ev.error || ev.message || '执行失败').slice(0, 300);
    } else if (src.endsWith('dialog-turn-cancelled')) {
      rec.state = 'failed'; rec.message = '已取消';
    } else if (src.endsWith('dialog-turn-interrupted')) {
      rec.state = 'failed'; rec.message = '已中断';
    } else return;
    if (!rec.local) report(rec.id, { state: rec.state, message: rec.message });
    saveTasks(); render();
  }
  // 用户在气泡里输入的补充指令：转为同一会话的新一轮
  async function onUserMessage(payload) {
    const text = String(payload && payload.text || '').trim();
    if (!text) return;
    const displayText = String(payload && payload.displayText || text);
    const pick = () => tasks.find((t) => t.sessionId === ((payload && payload.sessionId) || focused)) || tasks.find((t) => t.sessionId);
    if (isV2Chat()) {
      const r = await app.chat.sendMessage({ text, displayText });
      const rec = pick();
      if (rec) {
        rec.turnId = (r && r.turnId) || rec.turnId; rec.state = 'running'; rec.message = '用户已介入';
        if (!rec.local) await report(rec.id, { state: 'running', message: rec.message });
        saveTasks(); render();
      }
      return r;
    }
    const rec = pick();
    if (!rec) throw new Error('未找到对应任务会话，请先在“任务”列表中打开会话');
    const sessionName = rec.sessionName || rec.title;
    const appDataWorkspace = rec.appDataWorkspace || APP_DATA_WORKSPACE;
    const opts = { sessionName, displayText, appDataWorkspace };
    if (payload && payload.imageContexts) opts.imageContexts = payload.imageContexts;
    let r;
    try {
      r = await app.agent.run(text, { sessionId: rec.sessionId, ...opts });
    } catch (e) {
      if (!/workspace does not match/i.test(msg(e))) throw e;
      // 宿主会话工作区与本次参数不一致（如独立窗口模式的 \\?\ 路径规范化差异）：降级为新建会话
      const r2 = await app.agent.run(text, opts);
      if (!r2 || !r2.sessionId) throw new Error('新建会话未返回 sessionId');
      rec.sessionId = r2.sessionId; rec.turnId = r2.turnId; rec.sessionName = sessionName; rec.appDataWorkspace = appDataWorkspace;
      rec.state = 'running'; rec.message = '用户已介入（原会话无法复用，已新建会话）';
      if (!rec.local) await report(rec.id, { state: 'running', sessionId: rec.sessionId, message: rec.message });
      saveTasks(); render();
      await focus(rec);
      return r2;
    }
    rec.turnId = r.turnId; rec.state = 'running'; rec.message = '用户已介入';
    if (!rec.local) await report(rec.id, { state: 'running', message: rec.message });
    saveTasks(); render();
    return r;
  }

  // ── 轮询 ──
  let polling = false;
  async function pollOnce(wait) {
    const r = await http('GET', `/bridge/poll?wait=${wait}&max=1`, wait);
    setOnline(true);
    for (const t of r.tasks || []) await handle(t);
    return (r.tasks || []).length;
  }
  async function loop() {
    if (polling) return; polling = true;
    for (;;) {
      if (cfg.paused || !cfg.token) { setOnline(false); await sleep(1500); continue; }
      const t0 = Date.now();
      try {
        const n = await pollOnce(15);
        if (!n && Date.now() - t0 < 800) await sleep(2500);
      } catch (e) { setOnline(false, e.message); await sleep(3000); }
    }
  }
  function setOnline(v, msg) { online = v; if (v) { if (errKind === 'conn') setErr(''); } else if (msg) setErr(msg, 'conn'); renderHead(); }

  // ── 界面 ──
  function setErr(m, kind) { const e = $('err'); e.textContent = m || ''; e.hidden = !m; errKind = m ? (kind || 'ui') : ''; }
  function renderHead() {
    const c = $('conn');
    c.textContent = cfg.paused ? '已暂停' : !cfg.token ? '未配置' : online ? '已连接' : '未连接';
    c.className = 'sf-pill ' + (cfg.paused ? 'warn' : online ? 'ok' : 'bad');
    $('transport').textContent = transport === 'net' ? 'net.fetch' : transport ? 'curl' : '';
    $('pause').textContent = cfg.paused ? '恢复接收' : '暂停接收';
  }
  function render() {
    renderHead();
    const ul = $('list'); ul.textContent = '';
    $('empty').hidden = tasks.length > 0;
    for (const t of tasks.slice(0, 30)) {
      const li = document.createElement('li'); li.className = 'sf-item';
      const [label, cls] = STATE[t.state] || [t.state, ''];
      const head = document.createElement('div');
      const b = document.createElement('b'); b.textContent = t.title;
      const pill = document.createElement('span'); pill.className = 'sf-pill ' + cls; pill.textContent = t.interrupted && t.state === 'running' ? '已中断' : label; pill.style.marginLeft = '8px';
      head.append(b, pill);
      const meta = document.createElement('div'); meta.className = 'sf-meta';
      meta.textContent = [fmt(t.at), t.kind, t.code, t.sessionId ? '会话 ' + short(t.sessionId, 12) : ''].filter(Boolean).join(' · ');
      const btns = document.createElement('div'); btns.className = 'sf-btns';
      const open = document.createElement('button'); open.textContent = '打开会话'; open.disabled = !t.sessionId;
      open.onclick = () => { setErr(''); focus(t); };
      btns.append(open);
      li.append(head, btns, meta);
      if (t.message) { const m = document.createElement('div'); m.className = 'sf-msg'; m.textContent = t.message; li.append(m); }
      ul.append(li);
    }
  }
  function bind() {
    $('newSession').onclick = async (e) => { const b = e.currentTarget; if (b.disabled) return; b.disabled = true; try { await startAssistant(); } finally { b.disabled = false; } };
    $('cfgBtn').onclick = () => { const c = $('cfg'); c.hidden = !c.hidden; };
    $('pause').onclick = () => { cfg.paused = !cfg.paused; saveCfg(); render(); };
    $('pull').onclick = async () => { setErr(''); try { const n = await pollOnce(0); if (!n) setErr('暂无新任务'); } catch (e) { setOnline(false, e.message); } };
    $('save').onclick = async () => {
      cfg.base = norm($('base').value.trim()) || DEFAULT_BASE; cfg.token = $('token').value.trim();
      cfg.autoFocus = $('autoFocus').checked; transport = '';
      await saveCfg(); $('cfgMsg').textContent = '已保存'; render();
    };
    $('ping').onclick = async () => {
      cfg.base = norm($('base').value.trim()) || DEFAULT_BASE; cfg.token = $('token').value.trim(); transport = '';
      $('cfgMsg').textContent = '测试中…';
      try { await http('GET', '/bridge/ping'); $('cfgMsg').textContent = '连接成功（' + (transport === 'net' ? 'net.fetch' : 'curl') + '）'; setOnline(true); } catch (e) { $('cfgMsg').textContent = '失败：' + e.message; }
    };
  }
  async function init() {
    await load(); bind(); render();
    $('base').value = cfg.base; $('token').value = cfg.token; $('autoFocus').checked = cfg.autoFocus;
    if (!cfg.token) $('cfg').hidden = false;
    try { app.agent.onEvent(onAgentEvent); } catch {}
    try { app.chat.onUserMessage(onUserMessage); } catch {}
    claim(); // 幂等领取气泡输入框；失败已在界面提示，不阻塞轮询
    loop();
  }
  init();
})();
