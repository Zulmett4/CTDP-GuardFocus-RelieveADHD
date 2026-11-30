/* ============================================================
   CTDP · RSIP 作战台
   第一代：链式时延协议（神圣座位 / 下必为例 / 线性时延）
   第二代：递归稳态迭代协议（国策树 / 递归熄灭 / 内化进度）
   数据：localStorage + GitHub 私有仓库自动同步
   ============================================================ */
'use strict';

/* ───────── 工具 ───────── */
const $ = s => document.querySelector(s);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const nowISO = () => new Date().toISOString();

const LS_STATE = 'ctdp-state-v1';
const LS_SYNC = 'ctdp-sync-v1';
const APP_VERSION = 'v0.06';
const OAUTH_CLIENT_ID = 'Ov23liWxP7ZjjYUbDDwP'; // 公开的 OAuth App client_id（设备码登录用，不含密钥）
const DATA_REPO = { owner: 'Zulmett4', repo: 'ctdp-data', path: 'data.json' };
const repoOwner = () => syncCfg.owner || DATA_REPO.owner;
const repoName = () => syncCfg.repo || DATA_REPO.repo;
const HABIT_DAYS = 66; // 内化进度参考：习惯形成平均约66天

/* 结算日界线与加策刷新①统一：同一条时钟 */
/* 旧口径兼容：升级前（4:00 换日）产生的历史记录不重排，原样锁定；新记录才走统一时钟 */
const LEGACY_BOUNDARY_HOUR = 4;
function dayStrLegacy(d = new Date()) {
  const t = new Date(d.getTime() - LEGACY_BOUNDARY_HOUR * 3600e3);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
function dayStartMin() {
  const a = hmMin(state?.settings?.addWin1 ?? '07:30');
  if (a >= 0) return a;
  return (state?.settings?.dayStartHour ?? 4) * 60;
}
function dayStr(d = new Date()) {
  const t = new Date(d.getTime() - dayStartMin() * 60e3);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
function addDays(ds, n) {
  const [y, m, d] = ds.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}

/* ───────── 加策刷新窗口（每天可设 N 个刷新时刻） ───────── */
function hmMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return -1;
  const h = +m[1], mi = +m[2];
  if (h > 24 || mi > 59 || (h === 24 && mi > 0)) return -1;
  return h * 60 + mi;
}
function addWindows() {
  const a = hmMin(state.settings.addWin1 ?? '07:30');
  const b = hmMin(state.settings.addWin2 ?? '');
  return [...new Set([a, b].filter(x => x >= 0))].sort((x, y) => x - y);
}
function addCycle(now = new Date()) {
  const wins = addWindows();
  if (!wins.length) { // 未配置 → 退回按日界线整日
    return { id: 'D' + dayStr(now), start: null, next: null };
  }
  const cands = [];
  for (const off of [-2, -1, 0, 1]) {
    for (const t of wins) cands.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() + off, Math.floor(t / 60), t % 60, 0, 0));
  }
  const start = cands.filter(c => c <= now).sort((x, y) => y - x)[0] || now;
  const next = cands.filter(c => c > now).sort((x, y) => x - y)[0] || null;
  const id = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}#${pad(start.getHours())}${pad(start.getMinutes())}`;
  return { id, start, next };
}
function fmtHMD(d) {
  if (!d) return '—';
  const today = new Date();
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const tmr = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const isTmr = d.getFullYear() === tmr.getFullYear() && d.getMonth() === tmr.getMonth() && d.getDate() === tmr.getDate();
  return `${isTmr ? '次日 ' : same ? '' : (d.getMonth() + 1) + '月' + d.getDate() + '日 '}${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function addCycleLabel() {
  const c = addCycle();
  if (!c.next) return '';
  const left = Math.max(0, c.next - Date.now());
  const h = Math.floor(left / 3600e3), m = Math.floor((left % 3600e3) / 60e3);
  return `下次刷新 ${fmtHMD(c.next)}（${h > 0 ? h + '小时' : ''}${m}分后）`;
}
function fmtClock(ms) {
  if (ms < 0) ms = 0;
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}
function fmtDateCN(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  const wk = '日一二三四五六'[new Date(y, m - 1, d).getDay()];
  return `${m}月${d}日 周${wk}`;
}
function b64enc(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
function b64dec(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

/* ───────── 状态 ───────── */
function defaultState() {
  return {
    version: 1, updatedAt: nowISO(),
    settings: { focusMin: 60, reserveMin: 15, scoutMin: 5, dayStartHour: 4, addWin1: '07:30', addWin2: '23:00', theme: 'gold', shake: true, vibrate: false },
    ctdp: {
      chains: [], // {id,name,kind:'elite'|'normal',signal,task,minutes,nodes:[{n,date,minutes,kind}],precedents:[{id,text,date}],runs:[{nodes,minutes,endedAt}],best}
      aux: { nodes: [], precedents: [], best: 0 },
      session: null, // {chainId,startTs,minutes,kind:'focus'|'scout',task,doneNotified}
      reserve: null, // {startTs,deadlineTs,expired}
      stats: { scouts: 0 },
    },
    rsip: {
      policies: [], // {id,name,rule,type:'passive'|'semi'|'active',trigger,upgradeable,upgrades,lastUpgradeDate,totalDays,createdAt}
      tree: [],     // {id,kind:'policy'|'group',refId,parentId,addedDate,litDays,darkMembers:[]}
      groups: [],   // {id,name,tolerance,memberIds:[]}
      freeze: null, // {reason,createdDate,untilDate,policyIds:[]}
      days: {},     // date -> {settled,results,added,wins:[{text,size}],collapsed:[]}
      collapses: [],// {date,names:[],count}
      ach: {},      // 成就 id -> 解锁时间
      addLog: {},   // 加策窗口 id -> 已加入的 refId
      clock: null,  // {unifiedAt, legacyBoundary} 旧口径兼容标记
    },
  };
}
let state;
try {
  const raw = localStorage.getItem(LS_STATE);
  state = raw ? JSON.parse(raw) : defaultState();
  if (!state.ctdp || !state.rsip) state = defaultState();
} catch { state = defaultState(); }
/* 兼容旧数据：补齐新增字段 */
(function migrate() {
  const d = defaultState();
  state.settings = Object.assign({}, d.settings, state.settings || {});
  state.rsip = Object.assign({}, d.rsip, state.rsip || {});
  state.ctdp = Object.assign({}, d.ctdp, state.ctdp || {});
  state.ctdp.stats = Object.assign({ scouts: 0 }, state.ctdp.stats || {});
  state.rsip.ach = state.rsip.ach || {};
  state.rsip.addLog = state.rsip.addLog || {};
  // 旧版「当日已加策」迁移到加策窗口
  if (!Object.keys(state.rsip.addLog).length) {
    const legacy = state.rsip.days?.[dayStr()]?.added;
    if (legacy) state.rsip.addLog[addCycle().id] = legacy;
  }
  // 统一时钟上线：标记一次，历史日键按旧口径原样锁定（不重排、不合并）
  if (!state.rsip.clock) {
    state.rsip.clock = { unifiedAt: nowISO(), legacyBoundary: LEGACY_BOUNDARY_HOUR, boundary: state.settings.addWin1 || '07:30', dates: Object.keys(state.rsip.days || {}).slice() };
  }
})();

function saveLocal() { localStorage.setItem(LS_STATE, JSON.stringify(state)); }
function touch() {
  state.updatedAt = nowISO();
  const news = checkAchievements();
  saveLocal(); render(); queuePush();
  if (news.length) pushAch(news);
}

/* ───────── GitHub 同步 ───────── */
let syncCfg = { pat: '', sha: null, last: null };
try { syncCfg = Object.assign(syncCfg, JSON.parse(localStorage.getItem(LS_SYNC) || '{}')); } catch {}
let syncStatus = syncCfg.pat ? 'busy' : 'off';
let pushTimer = null, pushing = false, pendingPush = false, retryTimer = null;

function saveSyncCfg() { localStorage.setItem(LS_SYNC, JSON.stringify(syncCfg)); }
function setSyncStatus(s, text) {
  syncStatus = s;
  const dot = $('#sync-dot');
  dot.className = s;
  $('#sync-text').textContent = text ?? ({ ok: '已同步', busy: '同步中…', err: '同步失败', off: '未配置同步' }[s]);
  const pill = document.querySelector('.sync-pill');
  if (pill) {
    const label = { ok: '已同步', busy: '同步中…', err: '失败', off: '未连接' }[s] || '未连接';
    pill.className = 'sync-pill ' + s;
    pill.textContent = text && s === 'busy' ? text : label;
  }
}
async function gh(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    return await fetch('https://api.github.com' + path, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        'Authorization': 'Bearer ' + syncCfg.pat,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
  } finally { clearTimeout(timer); }
}
function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (navigator.onLine && syncCfg.pat) pullRemote(true); }, 8000);
}
async function pullRemote(silent = true) {
  if (!syncCfg.pat) return;
  setSyncStatus('busy');
  try {
    const r = await gh(`/repos/${repoOwner()}/${repoName()}/contents/${DATA_REPO.path}?t=${Date.now()}`);
    if (r.status === 404) { syncCfg.sha = null; saveSyncCfg(); await pushRemote(); return; }
    if (!r.ok) { const er = new Error('HTTP ' + r.status); er.status = r.status; throw er; }
    const j = await r.json();
    syncCfg.sha = j.sha;
    const remote = JSON.parse(b64dec(j.content));
    if (!remote.ctdp || !remote.rsip) throw new Error('数据格式异常');
    if ((remote.updatedAt || '') > (state.updatedAt || '')) {
      state = remote; saveLocal(); render();
      if (!silent) toast('已拉取云端最新数据');
    } else if ((state.updatedAt || '') > (remote.updatedAt || '')) {
      await pushRemote(); return;
    }
    syncCfg.last = nowISO(); saveSyncCfg();
    setSyncStatus('ok');
  } catch (e) {
    const auth = e.status === 401 || e.status === 403;
    setSyncStatus('err', auth ? '令牌失效' : '同步失败');
    if (auth) toast('同步失败：令牌已失效，请在设置页重新粘贴令牌（会自动重连）');
    else if (!silent) toast('拉取失败：' + e.message);
    if (!auth) scheduleRetry();
  }
}
async function pushRemote() {
  if (!syncCfg.pat) return;
  if (pushing) { pendingPush = true; return; }
  pushing = true; setSyncStatus('busy');
  try {
    const body = {
      message: 'sync ' + state.updatedAt,
      content: b64enc(JSON.stringify(state)),
      ...(syncCfg.sha ? { sha: syncCfg.sha } : {}),
    };
    let r = await gh(`/repos/${repoOwner()}/${repoName()}/contents/${DATA_REPO.path}`, { method: 'PUT', body: JSON.stringify(body) });
    if (r.status === 409 || r.status === 422) {
      // sha 冲突：先拉取合并（时间戳新者胜），再重试一次
      const g = await gh(`/repos/${repoOwner()}/${repoName()}/contents/${DATA_REPO.path}?t=${Date.now()}`);
      if (g.ok) {
        const j = await g.json(); syncCfg.sha = j.sha;
        const remote = JSON.parse(b64dec(j.content));
        if ((remote.updatedAt || '') > (state.updatedAt || '')) { state = remote; saveLocal(); render(); }
        body.sha = syncCfg.sha; body.content = b64enc(JSON.stringify(state)); body.message = 'sync ' + state.updatedAt;
        r = await gh(`/repos/${repoOwner()}/${repoName()}/contents/${DATA_REPO.path}`, { method: 'PUT', body: JSON.stringify(body) });
      }
    }
    if (!r.ok) { const er = new Error('HTTP ' + r.status); er.status = r.status; throw er; }
    const j = await r.json();
    syncCfg.sha = j.content.sha; syncCfg.last = nowISO(); saveSyncCfg();
    setSyncStatus('ok');
  } catch (e) {
    const auth = e.status === 401 || e.status === 403;
    setSyncStatus('err', auth ? '令牌失效' : '同步失败');
    if (!auth) scheduleRetry();
  } finally {
    pushing = false;
    if (pendingPush) { pendingPush = false; queuePush(); }
  }
}
function queuePush() {
  if (!syncCfg.pat) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushRemote, 2500);
}

/* ───────── 一键接入云同步 ───────── */
function patValid(p) { return /^(github_pat_|ghp_|gho_)/.test(p || ''); }
async function oneClickConnect(patArg) {
  const input = $('#set-pat1');
  const pat = (patArg || input?.value || '').trim();
  if (!pat) { toast('先粘贴访问令牌，或用上面的设备码登录'); input?.focus(); return; }
  if (!patValid(pat)) { toast('令牌格式不对：应以 github_pat_ 开头'); input?.focus(); return; }
  const btn = $('#sync-go');
  const reset = () => { if (btn) { btn.disabled = false; btn.textContent = '⚡ 一键连接并同步'; } };
  if (btn) { btn.disabled = true; btn.textContent = '连接中…'; }
  const prev = { pat: syncCfg.pat, owner: syncCfg.owner, repo: syncCfg.repo, sha: syncCfg.sha };
  syncCfg.pat = pat; // 仅内存中试用，验证通过才落盘
  setSyncStatus('busy', '连接中…');
  try {
    // 1. 识别账号：/user 仅在令牌具备该权限时可用，失败不致命，改由仓库探测兜底
    let login = null, permDenied = false;
    const u = await gh('/user');
    if (u.ok) {
      const me = await u.json();
      login = me.login || null;
    } else if (u.status === 401) {
      permDenied = true; // 令牌可能只授权了单仓，稍后由仓库探测判定
    }
    if (!login) {
      const manualOwner = ($('#set-owner')?.value || '').trim();
      login = manualOwner || syncCfg.owner || DATA_REPO.owner;
    }
    if (!login) throw new Error('无法识别账号，请在「高级」里填写你的 GitHub 用户名');
    syncCfg.owner = login;
    // 2. 定位数据仓（可手动覆盖）
    const wantRepo = ($('#set-repo1')?.value || '').trim();
    syncCfg.repo = wantRepo || syncCfg.repo || DATA_REPO.repo;
    const rr = await gh(`/repos/${syncCfg.owner}/${syncCfg.repo}`);
    if (rr.status === 404) {
      const cr = await gh('/user/repos', {
        method: 'POST',
        body: JSON.stringify({ name: syncCfg.repo, private: true, description: 'CTDP 作战台数据仓（自动创建）', auto_init: true }),
      });
      if (!cr.ok) throw new Error(`数据仓 ${syncCfg.repo} 不存在，且令牌无权自动创建。请手动新建同名私有仓库，或给令牌加 Administration 权限`);
    } else if (rr.status === 401 || rr.status === 403) {
      throw new Error(permDenied
        ? '令牌无效、已过期，或没有该数据仓的 Contents 权限'
        : '令牌无权限访问该数据仓（HTTP ' + rr.status + '），请检查 Contents: Read and write');
    } else if (!rr.ok) {
      throw new Error('读取数据仓失败 HTTP ' + rr.status);
    }
    // 3. 首次同步（云端有就拉，没有就推）
    saveSyncCfg(); // 验通过，落盘
    syncCfg.sha = null; saveSyncCfg();
    await pullRemote(true);
    if (syncStatus === 'err') throw new Error('数据读写失败，请确认令牌具备 Contents: Read and write');
    syncCfg.last = nowISO(); saveSyncCfg();
    setSyncStatus('ok');
    render();
    showSuccess('同步已连接', `${syncCfg.owner}/${syncCfg.repo} · 数据已就位`);
  } catch (e) {
    syncCfg.pat = prev.pat; syncCfg.owner = prev.owner; syncCfg.repo = prev.repo; syncCfg.sha = prev.sha;
    saveSyncCfg();
    setSyncStatus(syncCfg.pat ? 'err' : 'off', syncCfg.pat ? '同步失败' : '未配置同步');
    toast('连接失败：' + e.message);
    render();
  } finally { reset(); }
}
function syncDisconnect() {
  syncCfg = { pat: '', sha: null, last: null };
  saveSyncCfg();
  setSyncStatus('off');
  render();
  toast('已断开，本机令牌已清除');
}

/* ───────── 设备码登录（GitHub Device Flow：手机上不用生成/粘贴长令牌） ───────── */
let devicePollTimer = null;
async function ghAuth(path, body) {
  const r = await fetch('https://github.com' + path, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let j = {};
  try { j = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, j };
}
async function deviceLoginStart() {
  try {
    const { j } = await ghAuth('/login/device/code', { client_id: OAUTH_CLIENT_ID, scope: 'repo' });
    if (!j.device_code || !j.user_code) throw new Error(j.error_description || j.error || '接口无响应');
    openDeviceModal(j);
    devicePoll(j.device_code, j.interval || 5, j.expires_in || 900);
  } catch (e) {
    toast('获取设备码失败：' + e.message + '（可改用令牌方式）');
  }
}
function openDeviceModal(j) {
  openModal(`
    <div class="dev-wait">
      <div style="font-weight:700;font-size:16px">用 GitHub 授权一次，之后自动同步</div>
      <div class="muted small" style="margin:6px 0 12px;line-height:1.7">不需要再生成令牌。手机、平板、另一台电脑都走同一套流程，只需输入这 8 位码。</div>
      <div class="dev-step"><b>1</b> 打开授权页 <a href="https://github.com/login/device" target="_blank" rel="noopener" class="dev-link">github.com/login/device</a></div>
      <div class="dev-step"><b>2</b> 输入下面的码（点一下即复制）</div>
      <div class="dev-code" id="dev-code" data-action="dev-copy">${esc(j.user_code)}</div>
      <div class="dev-step"><b>3</b> 点 Continue → 确认授权（Authorize）</div>
      <div class="muted small" id="dev-status" style="margin:10px 0 4px">等待授权中…（${Math.round((j.expires_in || 900) / 60)} 分钟内有效）</div>
      <div class="btn-row"><button class="btn primary sm" data-action="dev-open">打开授权页</button><button class="btn ghost sm" data-action="dev-cancel">取消</button></div>
    </div>`, true);
}
function devCopyCode() {
  const t = $('#dev-code')?.textContent?.trim(); if (!t) return;
  const done = () => toast('已复制：' + t);
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).then(done).catch(() => toast('复制失败，手动记下：' + t));
  else toast('手动记下这串：' + t);
}
function devCancel() { clearTimeout(devicePollTimer); closeModal(); }
async function devicePoll(deviceCode, interval, expiresIn) {
  const t0 = Date.now();
  let iv = interval;
  const status = (msg) => { const el = $('#dev-status'); if (el) el.textContent = msg; };
  const fail = (msg) => { clearTimeout(devicePollTimer); status(msg + ' · 关闭后重试，或改用令牌方式'); };
  const tick = async () => {
    if (Date.now() - t0 > expiresIn * 1000) { fail('码已过期'); return; }
    try {
      const { j } = await ghAuth('/login/oauth/access_token', {
        client_id: OAUTH_CLIENT_ID, device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
      if (j.access_token) {
        clearTimeout(devicePollTimer);
        status('已授权，正在定位数据仓…');
        closeModal();
        await oneClickConnect(j.access_token);
        return;
      }
      if (j.error === 'slow_down') iv += 5;
      else if (j.error === 'access_denied') { fail('已取消授权'); return; }
      else if (j.error === 'expired_token') { fail('码已过期'); return; }
      else if (j.error && j.error !== 'authorization_pending') { fail(j.error_description || j.error); return; }
      status('等待授权中…（授权完成会自动继续）');
    } catch (e) { /* 网络抖动，继续等 */ }
    devicePollTimer = setTimeout(tick, (iv + 1) * 1000);
  };
  devicePollTimer = setTimeout(tick, (iv + 1) * 1000);
}

/* ───────── 提示音 / 通知 ───────── */
let audioCtx = null;
function beep(times = 3) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; o.type = 'sine';
      const t = audioCtx.currentTime + i * 0.45;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    }
  } catch {}
}
function notify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: 'icon-192.png' });
  } catch {}
}

/* ───────── CTDP 逻辑 ───────── */
const chainById = id => state.ctdp.chains.find(c => c.id === id);
function eliteChain() { return state.ctdp.chains.find(c => c.kind === 'elite'); }

function startSession(chainId, kind = 'focus') {
  const c = chainById(chainId);
  if (!c) return;
  if (state.ctdp.session) { toast('已有进行中的专注任务'); return; }
  const minutes = kind === 'scout' ? state.settings.scoutMin : (c.minutes || state.settings.focusMin);
  // 预约链履约：预约期间启动主任务 → 辅助链 +1
  if (state.ctdp.reserve && !state.ctdp.reserve.expired) {
    state.ctdp.aux.nodes.push({ n: state.ctdp.aux.nodes.length + 1, date: dayStr() });
    state.ctdp.reserve = null;
    toast('预约已履约，辅助链 +1');
  }
  state.ctdp.session = { chainId, startTs: Date.now(), minutes, kind, task: c.task || '', branch: kind === 'scout' ? '侦查' : '突击', doneNotified: false };
  closeModal(); switchTab('focus'); touch();
}
function completeSession() {
  const s = state.ctdp.session;
  if (!s) return;
  if (s.kind === 'scout') {
    state.ctdp.session = null;
    state.ctdp.stats = state.ctdp.stats || { scouts: 0 };
    state.ctdp.stats.scouts = (state.ctdp.stats.scouts || 0) + 1;
    toast('侦查结束，不影响链长'); touch(); return;
  }
  const c = chainById(s.chainId);
  const elapsed = Date.now() - s.startTs;
  if (elapsed < s.minutes * 60e3) { focusRuling(); return; }
  if (c) {
    c.nodes.push({ n: c.nodes.length + 1, date: dayStr(), minutes: s.minutes, kind: s.kind, branch: s.branch || '突击' });
    c.best = Math.max(c.best || 0, c.nodes.length);
  }
  state.ctdp.session = null;
  beep(2); notify('专注完成', `#${c ? c.nodes.length : '?'} 已铭刻入链`);
  toast(`✓ 节点 #${c ? c.nodes.length : '?'} 记录成功`);
  touch();
}
function extendScout() {
  const s = state.ctdp.session;
  if (!s || s.kind !== 'scout') return;
  const c = chainById(s.chainId);
  s.kind = 'focus'; s.minutes = c?.minutes || state.settings.focusMin;
  toast('侦查任务已延长为完整专注'); touch();
}
function abandonScout() {
  const s = state.ctdp.session;
  if (!s || s.kind !== 'scout') return;
  state.ctdp.session = null;
  toast('侦查任务放弃，不影响任务链'); touch();
}
function breakChain(c) {
  if (c.nodes.length) {
    c.runs = c.runs || [];
    c.runs.push({ nodes: c.nodes.length, minutes: c.nodes.reduce((a, n) => a + (n.minutes || 0), 0), endedAt: dayStr() });
  }
  c.best = Math.max(c.best || 0, c.nodes.length);
  c.nodes = [];
}
function focusRuling() {
  const s = state.ctdp.session;
  if (!s) return;
  const c = chainById(s.chainId);
  openModal(`
    <h2>下必为例 · 违规判定</h2>
    <div class="m-sub">链上已有 <b style="color:var(--gold)">#${c?.nodes.length || 0}</b> 个节点。程序已锁死：只能二选一，没有取消、没有跳过、没有"下不为例"。</div>
    <button class="choice danger" data-action="rule-break"><b>Ⅰ · 判定链断裂</b><span>清空全部 ${c?.nodes.length || 0} 个节点纪录，承认约束力归零，下次从 #1 重新开始。${c?.kind === 'elite' ? '（精锐链断裂后将自动触发储君继承）' : ''}</span></button>
    <button class="choice warn" data-action="rule-allow"><b>Ⅱ · 判定永久允许</b><span>本次行为放行，专注继续。但从此以后，该行为在这条链的整个生命周期中永久允许，不得再视作违规。</span></button>
  `, true);
}
function ruleBreak() {
  const s = state.ctdp.session;
  const c = s && chainById(s.chainId);
  state.ctdp.session = null;
  if (c) {
    const wasElite = c.kind === 'elite';
    breakChain(c);
    shakeScreen(); vibrate();
    touch();
    if (wasElite) { proposeHeir(c); return; }
  }
  closeModal(); toast('链已断裂，从 #1 重新开始'); touch();
}
function proposeHeir(brokenElite) {
  const heirs = state.ctdp.chains.filter(c => c.kind === 'normal' && c.nodes.length > 0)
    .sort((a, b) => b.nodes.length - a.nodes.length);
  if (!heirs.length) { closeModal(); toast('链已断裂。暂无可继承的普通链'); return; }
  const h = heirs[0];
  h.kind = 'elite'; brokenElite.kind = 'normal';
  touch();
  openModal(`
    <h2>储君继承制 · 已自动生效</h2>
    <div class="m-sub">精锐链「${esc(brokenElite.name)}」已崩塌。最长的普通链自动继承大位，规避破罐破摔。</div>
    <div class="notice">「${esc(h.name)}」（#${h.nodes.length}）已晋升为新精锐链，原精锐链降为普通链，链条纪录完整保留。</div>
    <button class="btn primary block" data-action="close-modal">接受继承</button>
  `, true);
}
function ruleAllowForm() {
  openModal(`
    <h2>立判例 · 永久允许</h2>
    <div class="m-sub">写下本次放行的行为。此后这条链上，该行为永久合法——未来的你必须援引此判例。</div>
    <div class="field"><label>判例内容（具体、可援引）</label><textarea id="prec-text" placeholder="例：中途接家人电话不超过2分钟"></textarea></div>
    <button class="btn primary block" data-action="rule-allow-confirm">立此为判例，继续专注</button>
    <button class="btn ghost block" data-action="focus-ruling" style="margin-top:8px">返回二选一</button>
  `, true);
}
function ruleAllowConfirm() {
  const text = $('#prec-text').value.trim();
  if (!text) { toast('判例内容不能为空'); return; }
  const s = state.ctdp.session;
  const c = s && chainById(s.chainId);
  if (c) c.precedents.push({ id: uid(), text, date: dayStr() });
  closeModal(); toast('判例已立：该行为永久允许'); touch();
}
function triggerReserve() {
  if (state.ctdp.reserve) { toast('预约已在进行中'); return; }
  if (state.ctdp.session) { toast('已在专注中，无需预约'); return; }
  const min = state.settings.reserveMin;
  state.ctdp.reserve = { startTs: Date.now(), deadlineTs: Date.now() + min * 60e3, expired: false };
  beep(1); toast(`预约信号已触发：${min} 分钟内必须坐上神圣座位`);
  switchTab('focus'); touch();
}
function reserveRuling() {
  const aux = state.ctdp.aux;
  openModal(`
    <h2>预约链违规 · 下必为例</h2>
    <div class="m-sub">${state.settings.reserveMin} 分钟已到，你尚未启动主任务。辅助链现有 <b style="color:var(--blue)">#${aux.nodes.length}</b>。二选一：</div>
    <button class="choice danger" data-action="reserve-break"><b>Ⅰ · 预约链断裂</b><span>清空全部 ${aux.nodes.length} 个预约纪录，下次从 #1 重新开始。</span></button>
    <button class="choice warn" data-action="reserve-allow"><b>Ⅱ · 判定永久允许</b><span>本次超时放行，但预约链从此对该情况永久失去约束力。</span></button>
  `, true);
}
function reserveBreak() {
  const aux = state.ctdp.aux;
  aux.best = Math.max(aux.best || 0, aux.nodes.length);
  aux.nodes = [];
  state.ctdp.reserve = null;
  shakeScreen(); vibrate();
  closeModal(); toast('预约链已断裂'); touch();
}
function reserveAllowForm() {
  openModal(`
    <h2>立判例 · 预约链</h2>
    <div class="m-sub">写下本次放行的情况，此后预约链对该情况永久失效。</div>
    <div class="field"><label>判例内容</label><textarea id="prec-text" placeholder="例：预约到期时正在室外，允许延后"></textarea></div>
    <button class="btn primary block" data-action="reserve-allow-confirm">立此为判例</button>
    <button class="btn ghost block" data-action="reserve-ruling" style="margin-top:8px">返回二选一</button>
  `, true);
}
function reserveAllowConfirm() {
  const text = $('#prec-text').value.trim();
  if (!text) { toast('判例内容不能为空'); return; }
  state.ctdp.aux.precedents.push({ id: uid(), text, date: dayStr() });
  state.ctdp.reserve = null;
  closeModal(); toast('判例已立'); touch();
}
function precedentLib() {
  const secs = [];
  const list = ps => `<div class="card"><ul class="precedent-list" style="border:none;padding:0;margin:0">${ps.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul></div>`;
  for (const c of state.ctdp.chains) {
    if (c.precedents.length) secs.push(`<div class="sec-title">${esc(c.name)} <span class="tag ${c.kind}">${c.kind === 'elite' ? '精锐' : '普通'}</span></div>${list(c.precedents)}`);
  }
  if (state.ctdp.aux.precedents.length) secs.push(`<div class="sec-title">预约链（辅助）</div>${list(state.ctdp.aux.precedents)}`);
  openModal(`
    <h2>判例库 · 永久法典</h2>
    <div class="m-sub">所有经「下必为例」立下的判例，按锚点归档。一经立下永久有效，不可撤销、不可反悔——未来的你必须援引此判例。</div>
    ${secs.join('') || '<div class="empty">尚无判例。每一次放行都会在此铭刻。</div>'}
    <button class="btn block" data-action="close-modal" style="margin-top:10px">关闭</button>
  `);
}
function chainForm(id) {
  const c = id ? chainById(id) : null;
  openModal(`
    <h2>${c ? '编辑专注链' : '新建专注链'}</h2>
    <div class="m-sub">神圣座位可以是任何标志：一顶帽子、一支笔、一条发给特定小号的消息。</div>
    <div class="field"><label>链名称</label><input id="cf-name" value="${esc(c?.name || '')}" placeholder="例：数学精锐链 / 碎片普通链"></div>
    <div class="field"><label>等级</label><select id="cf-kind">
      <option value="normal" ${c?.kind !== 'elite' ? 'selected' : ''}>普通链（任何状态可执行）</option>
      <option value="elite" ${c?.kind === 'elite' ? 'selected' : ''}>精锐链（仅状态最佳时启用，全局限一条）</option>
    </select></div>
    <div class="field"><label>神圣座位信号（触发动作）</label><input id="cf-signal" value="${esc(c?.signal || '')}" placeholder="例：深呼吸三次后戴上蓝色帽子"></div>
    <div class="field"><label>专注任务描述</label><input id="cf-task" value="${esc(c?.task || '')}" placeholder="例：数学圆锥曲线专题刷题"></div>
    <div class="field"><label>单次时长（分钟）</label><input id="cf-min" type="number" min="5" max="240" value="${c?.minutes || state.settings.focusMin}"></div>
    <button class="btn primary block" data-action="chain-save" data-id="${c?.id || ''}">${c ? '保存' : '创建'}</button>
    ${c ? `<button class="btn red block" data-action="chain-delete" data-id="${c.id}" style="margin-top:8px">删除此链（判例与纪录一并删除）</button>` : ''}
  `);
}
function chainSave(id) {
  const name = $('#cf-name').value.trim();
  if (!name) { toast('请填写链名称'); return; }
  const kind = $('#cf-kind').value;
  const data = {
    name, kind,
    signal: $('#cf-signal').value.trim(),
    task: $('#cf-task').value.trim(),
    minutes: Math.max(5, parseInt($('#cf-min').value) || 60),
  };
  if (kind === 'elite') {
    const other = state.ctdp.chains.find(c => c.kind === 'elite' && c.id !== id);
    if (other) other.kind = 'normal';
  }
  if (id) Object.assign(chainById(id), data);
  else state.ctdp.chains.push({ id: uid(), ...data, nodes: [], precedents: [], runs: [], best: 0, formation: null });
  closeModal(); touch();
}

/* ───────── 三三制编制 ───────── */
const LEVEL_NAME = { 2: '任务组', 3: '任务群', 4: '纵队', 5: '集群' };
const LEVEL_MARK = { 2: '##', 3: '###', 4: '####', 5: '#####' };
const BRANCHES = ['突击', '侦查', '指挥', '特勤', '工程', '炊事'];
function formationLeaves(n) { return n.level === 2 ? [n] : n.children.flatMap(formationLeaves); }
/* 进度纯由已完成专注单元数推导：从左到右依次填满 ## 组，逐级向上汇总；链断裂节点清零 → 编制进度自动归零 */
function calcFormation(root, unitCount) {
  const leaves = formationLeaves(root);
  const info = {}; let idx = 0;
  for (const leaf of leaves) {
    const done = Math.max(0, Math.min(leaf.need, unitCount - idx));
    idx += leaf.need;
    info[leaf.id] = { done, total: leaf.need, complete: done >= leaf.need };
  }
  (function roll(n) {
    if (n.level === 2) return info[n.id];
    const kids = n.children.map(roll);
    const done = kids.filter(k => k.complete).length;
    return info[n.id] = { done, total: n.children.length, complete: done >= n.children.length };
  })(root);
  const current = leaves.find(l => !info[l.id].complete) || null;
  return { info, current };
}
function buildFormation(level, name, topNeed) {
  const mk = (lv, idx) => {
    const need = lv === level ? topNeed : 3;
    const n = { id: uid(), level: lv, name: lv === level ? name : `${LEVEL_NAME[lv]} ${idx}`, need, children: [] };
    if (lv > 2) n.children = Array.from({ length: need }, (_, i) => mk(lv - 1, i + 1));
    return n;
  };
  return mk(level, 1);
}
function renderFormation(n, info, current) {
  const st = info[n.id];
  const isCur = current && n.id === current.id;
  const kids = n.level > 2 ? n.children.map(k => renderFormation(k, info, current)).join('') : '';
  return `<div class="fm ${st.complete ? 'done' : ''} ${isCur ? 'cur' : ''}">
    <div class="fm-head"><span class="fm-mark">${LEVEL_MARK[n.level]}</span><span class="fm-name">${esc(n.name)}</span><span class="fm-count num">${st.done}/${st.total}${st.complete ? ' ✓' : ''}</span></div>
    ${n.level === 2 ? `<div class="fm-bar"><i style="width:${st.done / st.total * 100}%"></i></div>` : ''}
    ${kids}
  </div>`;
}
function formationForm(chainId) {
  const c = chainById(chainId);
  if (!c) return;
  if (!c.formation) {
    openModal(`
      <h2>三三制 · 建立编制</h2>
      <div class="m-sub">像军事指挥序列一样组织任务链：3个#单元=1个##任务组，3个任务组=1个###任务群，3个任务群=1个####纵队，2-3个纵队=1个#####集群。每完成一次专注，自动从左到右填充编制。</div>
      <div class="field"><label>顶层编制</label><select id="fm-level">
        <option value="2">## 任务组（3小时级）</option>
        <option value="3" selected>### 任务群（日级）</option>
        <option value="4">#### 纵队（三日级）</option>
        <option value="5">##### 集群（周级）</option>
      </select></div>
      <div class="field"><label>编制名称</label><input id="fm-name" placeholder="例：深度工作战役"></div>
      <div class="field"><label>顶层辖数（2-3）</label><input id="fm-need" type="number" min="2" max="3" value="3"></div>
      <button class="btn primary block" data-action="formation-create" data-id="${c.id}">建立编制</button>
    `);
  } else {
    const rows = [];
    (function walk(n, depth) {
      rows.push(`<div class="fm-edit" style="padding-left:${depth * 14}px">
        <span class="fm-mark">${LEVEL_MARK[n.level]}</span>
        <input data-fname="${n.id}" value="${esc(n.name)}">
        <input data-fneed="${n.id}" type="number" min="2" max="6" value="${n.need}" title="${n.level === 2 ? '单元数' : '下辖数'}">
      </div>`);
      n.children.forEach(k => walk(k, depth + 1));
    })(c.formation, 0);
    openModal(`
      <h2>编辑编制</h2>
      <div class="m-sub">修改名称或辖数（##级=单元数，上级=下辖数）。进度由已完成专注数自动推导；链断裂则编制进度归零。</div>
      ${rows.join('')}
      <button class="btn primary block" data-action="formation-save" data-id="${c.id}" style="margin-top:10px">保存编制</button>
      <button class="btn red block" data-action="formation-delete" data-id="${c.id}" style="margin-top:8px">解散编制（不影响链纪录）</button>
    `);
  }
}
function formationCreate(chainId) {
  const c = chainById(chainId);
  if (!c) return;
  const name = $('#fm-name').value.trim() || '未命名战役';
  const level = parseInt($('#fm-level').value);
  const need = Math.min(3, Math.max(2, parseInt($('#fm-need').value) || 3));
  c.formation = buildFormation(level, name, need);
  closeModal(); toast('编制已建立'); touch();
}
function formationSave(chainId) {
  const c = chainById(chainId);
  if (!c?.formation) return;
  (function walk(n) {
    const nameEl = document.querySelector(`[data-fname="${n.id}"]`);
    const needEl = document.querySelector(`[data-fneed="${n.id}"]`);
    if (nameEl) n.name = nameEl.value.trim() || n.name;
    if (needEl) {
      const need = Math.min(6, Math.max(2, parseInt(needEl.value) || n.need));
      if (n.level > 2) {
        while (n.children.length < need) n.children.push(buildFormation(n.level - 1, `${LEVEL_NAME[n.level - 1]} ${n.children.length + 1}`, 3));
        n.children.length = need;
      }
      n.need = need;
    }
    n.children.forEach(walk);
  })(c.formation);
  closeModal(); toast('编制已保存'); touch();
}

/* ───────── RSIP 逻辑 ───────── */
const policyById = id => state.rsip.policies.find(p => p.id === id);
const groupById = id => state.rsip.groups.find(g => g.id === id);
const nodeById = id => state.rsip.tree.find(n => n.id === id);
const nodeOfPolicy = pid => state.rsip.tree.find(n => n.kind === 'policy' && n.refId === pid);
const inTree = pid => !!nodeOfPolicy(pid) || state.rsip.tree.some(n => n.kind === 'group' && groupById(n.refId)?.memberIds.includes(pid));
const childrenOf = nodeId => state.rsip.tree.filter(n => n.parentId === nodeId);

function subtreeIds(nodeId) {
  const out = [nodeId];
  for (const ch of childrenOf(nodeId)) out.push(...subtreeIds(ch.id));
  return out;
}
function nodeLabel(n) {
  return n.kind === 'group' ? (groupById(n.refId)?.name || '国策组') : (policyById(n.refId)?.name || '国策');
}
function extinguishNode(nodeId, date, logNames = []) {
  const ids = subtreeIds(nodeId);
  for (const id of ids) {
    const n = nodeById(id);
    if (n) logNames.push(nodeLabel(n));
  }
  state.rsip.tree = state.rsip.tree.filter(n => !ids.includes(n.id));
}
function isFrozen(pid, date) {
  const f = state.rsip.freeze;
  return !!(f && f.createdDate <= date && date < f.untilDate && f.policyIds.includes(pid));
}
function groupLitCount(n) {
  const g = groupById(n.refId);
  if (!g) return 0;
  return g.memberIds.length - (n.darkMembers || []).length;
}
function groupAlive(n) {
  const g = groupById(n.refId);
  if (!g) return false;
  return groupLitCount(n) >= Math.max(1, g.memberIds.length - g.tolerance);
}

/* 待结算日：从最早入树日到今天，所有未结算且有可结算单元的日期 */
function pendingDays() {
  const t = state.rsip.tree;
  if (!t.length) return [];
  let min = t.reduce((a, n) => n.addedDate < a ? n.addedDate : a, t[0].addedDate);
  const today = dayStr();
  const out = [];
  for (let d = min; d <= today && out.length < 60; d = addDays(d, 1)) {
    if (!state.rsip.days[d]?.settled && settleableUnits(d).length) out.push(d);
  }
  return out;
}
/* 某日可结算单元 */
function settleableUnits(date) {
  const units = [];
  for (const n of state.rsip.tree) {
    if (n.addedDate > date) continue;
    if (n.kind === 'policy') {
      const p = policyById(n.refId);
      if (p) units.push({ pid: p.id, nodeId: n.id, name: p.name, rule: p.rule, frozen: isFrozen(p.id, date), dark: false, groupId: null });
    } else {
      const g = groupById(n.refId);
      if (!g) continue;
      for (const pid of g.memberIds) {
        const p = policyById(pid);
        if (!p) continue;
        units.push({ pid, nodeId: n.id, name: p.name, rule: p.rule, frozen: isFrozen(pid, date), dark: (n.darkMembers || []).includes(pid), groupId: g.id, groupName: g.name });
      }
    }
  }
  return units;
}
function applySettlement(date, results) {
  const collapsedNames = [];
  const groupFail = new Map(); // nodeId -> failed pids
  // 1. 独立国策失败 → 递归熄灭
  for (const u of settleableUnits(date)) {
    if (u.frozen) continue;
    const r = results[u.pid];
    if (u.groupId) {
      if (r === 'fail') {
        if (!groupFail.has(u.nodeId)) groupFail.set(u.nodeId, []);
        groupFail.get(u.nodeId).push(u.pid);
      }
    } else if (r === 'fail') {
      extinguishNode(u.nodeId, date, collapsedNames);
    }
  }
  // 2. 国策组成员结算
  for (const [nodeId, fails] of groupFail) {
    const n = nodeById(nodeId);
    if (!n) continue;
    n.darkMembers = [...new Set([...(n.darkMembers || []), ...fails])];
  }
  // 组成员成功 → 复燃 + 内化
  for (const u of settleableUnits(date)) {
    if (u.frozen || !u.groupId) continue;
    const n = nodeById(u.nodeId);
    if (!n) continue;
    const r = results[u.pid];
    const p = policyById(u.pid);
    if (r === 'ok') {
      n.darkMembers = (n.darkMembers || []).filter(x => x !== u.pid);
      if (p) p.totalDays = (p.totalDays || 0) + 1;
    }
  }
  // 3. 国策组跌破容错线 → 整组递归熄灭
  for (const [nodeId] of groupFail) {
    const n = nodeById(nodeId);
    if (n && !groupAlive(n)) extinguishNode(nodeId, date, collapsedNames);
  }
  // 4. 成功国策 litDays / totalDays
  for (const u of settleableUnits(date)) {
    if (u.frozen || u.groupId) continue;
    if (results[u.pid] === 'ok') {
      const n = nodeById(u.nodeId), p = policyById(u.pid);
      if (n) n.litDays = (n.litDays || 0) + 1;
      if (p) p.totalDays = (p.totalDays || 0) + 1;
    }
  }
  for (const n of state.rsip.tree) {
    if (n.kind === 'group' && n.addedDate <= date && groupAlive(n)) n.litDays = (n.litDays || 0) + 1;
  }
  // 5. 记录
  const day = state.rsip.days[date] || (state.rsip.days[date] = {});
  day.settled = true; day.results = results; day.collapsed = collapsedNames;
  if (collapsedNames.length) {
    state.rsip.collapses.push({ date, names: collapsedNames, count: collapsedNames.length });
  }
  // 6. 水密隔舱到期结算完成 → 解冻
  if (state.rsip.freeze && date >= state.rsip.freeze.untilDate) state.rsip.freeze = null;
  touch();
  if (collapsedNames.length) {
    openModal(`
      <h2 style="color:var(--red)">递归崩塌 · 判决生效</h2>
      <div class="m-sub">本次崩塌共导致 <b style="color:var(--red)">${collapsedNames.length}</b> 个国策失效，已全部退回国策库。判决不可妥协、不可跳过。</div>
      <div class="notice red">${collapsedNames.map(esc).join(' → ')}</div>
      <div class="muted small" style="margin-bottom:12px">崩塌是最高效的调试器。内化进度（累计达标天数）永不丢失，未来可重新入树。</div>
      <button class="btn primary block" data-action="collapse-ack">确认判决</button>
    `, true);
  } else showSuccess('结算完成', '全员存活 · 判词已归档');
}

function todayAdded() {
  const log = state.rsip.addLog || {};
  const c = addCycle();
  return log[c.id] || null;
}
function addToTree(kind, refId, parentId) {
  if (todayAdded()) { toast('本窗口已用过加策额度，等下一次刷新'); return false; }
  const node = { id: uid(), kind, refId, parentId: parentId || null, addedDate: dayStr(), litDays: 0, darkMembers: [] };
  state.rsip.tree.push(node);
  const day = state.rsip.days[dayStr()] || (state.rsip.days[dayStr()] = {});
  day.added = refId;
  const c = addCycle();
  state.rsip.addLog = state.rsip.addLog || {};
  state.rsip.addLog[c.id] = refId;
  closeModal(); toast('已加入国策树 · ' + addCycleLabel()); touch();
  return true;
}
function policyForm(id) {
  const p = id ? policyById(id) : null;
  pfImgBuf = p?.iconImg || null;
  editingPid = id || null;
  openModal(`
    <h2>${p ? '编辑国策' : '设计新国策'}</h2>
    <div class="m-sub">好国策 = 具体动作 + 明确触发 + 低维护成本。优先"被动/半被动"，避免空泛指标。</div>
    <div class="field"><label>图标（点选，或自己粘贴任意 emoji）</label>
      <div class="emoji-grid">
        ${POLICY_EMOJIS.map(e => `<button class="emoji-b ${(p?.icon || policyIcon(p)) === e ? 'on' : ''}" data-action="pf-icon" data-id="${e}">${e}</button>`).join('')}
      </div>
      <input id="pf-icon" value="${esc(p?.icon || '')}" maxlength="4" placeholder="自定义：粘贴一个 emoji（可留空用自动图标）">
    </div>
    <div class="field"><label>自定义图片图标（可选）</label>
      <div class="imgpick">
        <div class="imgpick-prev" id="pf-img-prev">${p?.iconImg ? `<img src="${p.iconImg}" alt="">` : '<span>96px</span>'}</div>
        <div style="flex:1;min-width:0">
          <input type="file" id="pf-img" accept="image/*" style="font-size:.74rem">
          <div class="muted small" style="margin-top:4px">自动压缩成 96×96（约 3–8KB）存进同步数据；图片总量上限 200KB，当前已用 ${Math.round(iconBytesUsed(id || null) / 1024)}KB。日常用 emoji 就够。</div>
        </div>
      </div>
      <button class="btn ghost sm" data-action="pf-img-clear" type="button">清除图片，用 emoji</button>
    </div>
    <div class="field"><label>国策名（可中二）</label><input id="pf-name" value="${esc(p?.name || '')}" placeholder="例：先发制人 / 神清气爽 / 夜幕降临"></div>
    <div class="field"><label>规则原文（具体、可判定）</label><textarea id="pf-rule" placeholder="例：起床后30分钟内不得使用抖音、小红书">${esc(p?.rule || '')}</textarea></div>
    <div class="field"><label>类型</label><select id="pf-type">
      <option value="passive" ${p?.type === 'passive' ? 'selected' : ''}>被动 · 特定条件下不做某事 / 机制告示牌</option>
      <option value="semi" ${p?.type === 'semi' || !p ? 'selected' : ''}>半被动 · 挂靠在必然发生的触发点上</option>
      <option value="active" ${p?.type === 'active' ? 'selected' : ''}>主动 · 需要主动投入（慎用，决策负荷高）</option>
    </select></div>
    <div class="field"><label>触发条件（半被动必填）</label><input id="pf-trigger" value="${esc(p?.trigger || '')}" placeholder="例：回家进门时 / 在家吃完饭后"></div>
    <div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pf-up" style="width:auto" ${p?.upgradeable ? 'checked' : ''}> 可强化升级（如作息逐级提前15分钟，可释放回退）</label></div>
    <button class="btn primary block" data-action="policy-save" data-id="${p?.id || ''}">${p ? '保存' : '存入国策库'}</button>
    ${p && !inTree(p.id) ? `<button class="btn red block" data-action="policy-delete" data-id="${p.id}" style="margin-top:8px">删除该国策</button>` : ''}
  `);
}
function policySave(id) {
  const name = $('#pf-name').value.trim(), rule = $('#pf-rule').value.trim();
  if (!name || !rule) { toast('名称和规则原文必填'); return; }
  const data = { name, rule, type: $('#pf-type').value, trigger: $('#pf-trigger').value.trim(), upgradeable: $('#pf-up').checked, icon: ($('#pf-icon')?.value || '').trim(), iconImg: pfImgBuf || '' };
  if (data.iconImg && !canAcceptIcon(data.iconImg.length, id || null)) {
    toast('图片图标总量超过 200KB 上限，保存被拒绝'); return;
  }
  if (id) Object.assign(policyById(id), data);
  else state.rsip.policies.push({ id: uid(), ...data, upgrades: 0, totalDays: 0, createdAt: dayStr() });
  closeModal(); touch();
}
function addForm(preselectPid) {
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  const groups = state.rsip.groups.filter(g => !state.rsip.tree.some(n => n.kind === 'group' && n.refId === g.id) && g.memberIds.every(pid => !inTree(pid)));
  const parentOpts = ['<option value="">— 作为根节点 —</option>']
    .concat(state.rsip.tree.map(n => `<option value="${n.id}">${esc(nodeLabel(n))}${n.kind === 'group' ? '（组）' : ''}</option>`));
  openModal(`
    <h2>添加国策到树</h2>
    <div class="m-sub">每个加策窗口最多添加一个（默认 07:30 / 23:00 各刷新一次）。只有本窗口内已成功执行过的国策才有资格入树。</div>
    ${todayAdded() ? '<div class="notice red">本窗口加策额度已用完，等下一次刷新。</div>' : `<div class="muted small" style="margin-bottom:8px">${addCycleLabel()}</div>`}
    <div class="field"><label>选择国策（来自国策库）</label><select id="at-pid">
      ${lib.map(p => `<option value="${p.id}" ${p.id === preselectPid ? 'selected' : ''}>${policyIcon(p)} ${esc(p.name)}（内化 ${p.totalDays || 0} 天）</option>`).join('')}
      ${groups.map(g => `<option value="g:${g.id}">【组】${esc(g.name)}（${g.memberIds.length}策·容错${g.tolerance}）</option>`).join('')}
      ${!lib.length && !groups.length ? '<option value="">国策库为空，请先设计国策</option>' : ''}
    </select></div>
    <div class="field"><label>父节点（堆栈结构：父灭则子灭）</label><select id="at-parent">${parentOpts.join('')}</select></div>
    <div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="at-done" style="width:auto"> 我今天已成功执行了该国策的要求</label></div>
    <button class="btn primary block" data-action="add-confirm" ${todayAdded() ? 'disabled' : ''}>加入国策树</button>
    <button class="btn ghost block" data-action="policy-form" style="margin-top:8px">先去设计一个新国策</button>
  `);
}
function addConfirm() {
  if (!$('#at-done').checked) { toast('请先确认今天已成功执行'); return; }
  const v = $('#at-pid').value;
  if (!v) { toast('请选择国策'); return; }
  const parent = $('#at-parent').value || null;
  if (v.startsWith('g:')) addToTree('group', v.slice(2), parent);
  else addToTree('policy', v, parent);
}
function groupForm() {
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  openModal(`
    <h2>组建国策组</h2>
    <div class="m-sub">把相关国策打包：只要点亮数 ≥ 总数 − 容错名额，整组存活，子节点不受牵连。</div>
    <div class="field"><label>组名</label><input id="gf-name" placeholder="例：作息国策组 / 晨间国策组"></div>
    <div class="field"><label>容错名额（允许同时熄灭几策）</label><input id="gf-tol" type="number" min="0" max="5" value="1"></div>
    <div class="field"><label>选择成员（来自国策库，至少2个）</label>
      ${lib.map(p => `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:.84rem"><input type="checkbox" class="gf-m" value="${p.id}" style="width:auto">${esc(p.name)}</label>`).join('') || '<div class="muted">国策库暂无可用国策</div>'}
    </div>
    <button class="btn primary block" data-action="group-save">创建国策组</button>
  `);
}
function groupSave() {
  const name = $('#gf-name').value.trim();
  const members = [...document.querySelectorAll('.gf-m:checked')].map(i => i.value);
  if (!name || members.length < 2) { toast('组名必填，成员至少2个'); return; }
  state.rsip.groups.push({ id: uid(), name, tolerance: Math.max(0, parseInt($('#gf-tol').value) || 0), memberIds: members });
  closeModal(); toast('国策组已创建，可添加到树'); touch();
}
function freezeForm() {
  const units = [];
  for (const n of state.rsip.tree) {
    if (n.kind === 'policy') units.push({ pid: n.refId, name: nodeLabel(n) });
    else groupById(n.refId)?.memberIds.forEach(pid => units.push({ pid, name: policyById(pid)?.name || '?' }));
  }
  openModal(`
    <h2>水密隔舱 · 不可抗力冻结</h2>
    <div class="m-sub">生病、出差等黑天鹅事件时，冻结受影响国策的结算。期限结束当天必须一次性重新满足全部被冻结国策，未满足者严格按规则熄灭。（何种事件算不可抗力，遵循下必为例）</div>
    ${state.rsip.freeze ? '<div class="notice red">已有冻结进行中，到期结算后自动解除。</div>' : ''}
    <div class="field"><label>事件原因</label><input id="fz-reason" placeholder="例：感冒发烧三天"></div>
    <div class="field"><label>冻结至（当天需重新结算）</label><input id="fz-until" type="date" min="${dayStr()}" value="${addDays(dayStr(), 3)}"></div>
    <div class="field"><label>受影响国策</label>
      ${units.map(u => `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:.84rem"><input type="checkbox" class="fz-p" value="${u.pid}" style="width:auto">${esc(u.name)}</label>`).join('') || '<div class="muted">树上暂无国策</div>'}
    </div>
    <button class="btn primary block" data-action="freeze-confirm" ${state.rsip.freeze ? 'disabled' : ''}>启动冻结</button>
  `);
}
function freezeConfirm() {
  const reason = $('#fz-reason').value.trim();
  const until = $('#fz-until').value;
  const pids = [...document.querySelectorAll('.fz-p:checked')].map(i => i.value);
  if (!reason || !until || !pids.length) { toast('原因、期限、国策均必填'); return; }
  if (until < dayStr()) { toast('期限不能早于今天'); return; }
  state.rsip.freeze = { reason, createdDate: dayStr(), untilDate: until, policyIds: pids };
  closeModal(); toast(`水密隔舱已启动：${pids.length} 策冻结至 ${until}`); touch();
}
function manualExtinguish(nodeId) {
  const n = nodeById(nodeId);
  if (!n) return;
  const ids = subtreeIds(nodeId);
  const names = ids.map(id => nodeLabel(nodeById(id)));
  openModal(`
    <h2>主动熄灭 · 递归回滚</h2>
    <div class="m-sub">崩塌是最高效的调试器。熄灭后以下 ${names.length} 个节点全部退回国策库，<b style="color:var(--green)">内化进度保留</b>，未来可重新加入。</div>
    <div class="notice red">${names.map(esc).join(' → ')}</div>
    <button class="btn red block" data-action="extinguish-confirm" data-id="${nodeId}">确认熄灭整条子树</button>
    <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>
  `);
}
function upgradeNode(nodeId, delta) {
  const n = nodeById(nodeId);
  if (!n || n.kind !== 'policy') return;
  const p = policyById(n.refId);
  if (!p || !p.upgradeable) return;
  if (delta > 0) {
    if (p.lastUpgradeDate === dayStr()) { toast('今天已强化过该国策'); return; }
    p.upgrades = (p.upgrades || 0) + 1; p.lastUpgradeDate = dayStr();
    toast(`${p.name} 强化 +${p.upgrades}`);
  } else {
    if ((p.upgrades || 0) <= 0) return;
    p.upgrades--; toast(`已释放冗余，回退至 +${p.upgrades}`);
  }
  touch();
}
function winForm() {
  openModal(`
    <h2>赢麻了 · 记喜报</h2>
    <div class="m-sub">任何完成的任务、发生的好事都算。每晚复盘用最大喜报为今天命名。</div>
    <div class="field"><label>喜报内容</label><input id="win-text" placeholder="例：搞定圆锥曲线大题"></div>
    <div class="field"><label>定级</label><select id="win-size">
      <option value="1">小赢</option><option value="2" selected>中赢</option><option value="3">大赢</option>
    </select></div>
    <button class="btn primary block" data-action="win-confirm">记入今日喜报</button>
  `);
}
function winConfirm() {
  const text = $('#win-text').value.trim();
  if (!text) { toast('喜报内容必填'); return; }
  const d = dayStr();
  const day = state.rsip.days[d] || (state.rsip.days[d] = {});
  (day.wins = day.wins || []).push({ text, size: parseInt($('#win-size').value) });
  closeModal(); toast('喜报已记录'); touch();
}

/* ───────── 图标（Lucide · ISC 开源许可） ───────── */
const ICONS = {
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  crown: '<path d="M2 6l4 4 6-6 6 6 4-4v10H2z"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  dumbbell: '<path d="M6 5v14M18 5v14M2 8v8M22 8v8M6 12h12"/>',
  smartphone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  scroll: '<path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
};
const icon = (n, sz = '1em') => `<svg viewBox="0 0 24 24" style="width:${sz};height:${sz};stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:-2px;flex-shrink:0">${ICONS[n] || ''}</svg>`;

/* ───────── 概念批注 ───────── */
const CONCEPTS = {
  seat: ['神圣座位', '一个固定的触发动作或物件（戴帽子、倒杯水、特定坐姿），作为"进入专注"的开关。反复绑定后，一触发就自动进入状态。链上每次成功专注铭刻一个节点 #N，连胜越长越舍不得断。'],
  ruling: ['下必为例', '违规时只有两个选项：判链断裂清零，或立永久判例放行。没有"下不为例"——你的规则边界由判例动态定义，未来的你必须援引，不能耍赖。'],
  reserve: ['线性时延 · 预约', '启动困难时先"打响指"预约，规定时间内必须坐上神圣座位。把"立刻开始"的高压平移成"稍后必须开始"的低压，用撞针刺开启动阻力。履约则辅助链 +1。'],
  heir: ['储君继承制', '为不同状态建多条链。精锐链崩塌时，最长的普通链自动晋升为新精锐，避免"去他的效应"导致破罐破摔。'],
  scout: ['侦查任务', '只需专注 5 分钟的低阻力任务。完成后可升级为正式任务计入链长，或直接结束不受罚。状态差时的启动斜坡。'],
  formation: ['三三制编制', '军事化任务组织：3 个 #单元 = 1 个 ##任务组，3 组 = 1 个 ###任务群，3 群 = 1 个 ####纵队，2-3 纵队 = 1 个 #####集群。完成专注自动从左到右填充编制。'],
  branches: ['六兵种', '突击＝深度学习/做题/实验等主战任务；侦查＝信息搜集/查资料；指挥＝制定计划/复盘；特勤＝处理杂事/生活琐事；工程＝运动锻炼/身体维护；炊事＝备餐做饭/后勤。大任务群可像合成部队一样多兵种组合。'],
  tree: ['国策树', '把习惯当作"国策"堆栈成树：父节点违规，整棵子树递归熄灭。每天最多新增 1 策，且须当天已执行成功。'],
  internalize: ['内化进度', '累计达标天数（参考线 66 天）。崩塌只熄灭树上节点，内化进度永不丢失——这是习惯养成的真实积累。'],
  collapse: ['递归熄灭', '违规＝该节点及全部子节点退回国策库。崩塌是最高效的调试器，逼你把国策拆到"最摆烂的一天也能活"。'],
  group: ['国策组', '把相关国策打包并设容错名额。点亮数 ≥ 总数 − 容错则整组存活，子节点不受牵连；成员达标可复燃。'],
  freeze: ['水密隔舱', '不可抗力（生病/出差）时冻结受影响国策的结算。到期当天必须一次性重新满足，否则严格熄灭。'],
  win: ['赢麻了 · 喜报', '任何完成的任务或发生的好事都记喜报（小/中/大赢）。每晚用最大喜报为今天命名，积累正反馈、缓解焦虑。'],
  precedent: ['判例库', '所有经"下必为例"立下的永久判例，按锚点归档，一经立下不可撤销。'],
  passive: ['被动 / 半被动', '被动＝特定条件下不做某事（砍选项）；半被动＝挂靠必然发生的触发点（进门/饭后）。多被动半被动、少主动，决策负荷最低。'],
};
const hint = k => CONCEPTS[k] ? `<button class="hint" data-action="hint" data-id="${k}" aria-label="概念解释">?</button>` : '';
function showHint(k) {
  const c = CONCEPTS[k];
  if (!c) return;
  openModal(`<h2>${icon('help')} ${c[0]}</h2><div class="m-sub" style="line-height:1.9;font-size:.84rem">${c[1]}</div><button class="btn block" data-action="close-modal">明白了</button>`);
}

/* ───────── 首启引导 ───────── */
const LS_GUIDE = 'ctdp-guide-v1';
const GUIDE_PAGES = [
  ['这是什么', `${icon('link','1.1em')} <b>CTDP·RSIP 作战台</b>是一套"自制力工程"工具。它不靠意志力硬扛，而是用两条协议把自律变成可执行的规则系统：<b>CTDP</b> 管"如何开始并坚持专注"，<b>RSIP</b> 管"如何把习惯养成不崩塌的稳态"。`],
  ['为什么', '意志力是消耗品，靠"忍"必然失败。核心洞察：把模糊的"我要自律"拆成<b>具体、可判定、低维护</b>的小规则，用连胜纪录的正反馈和崩塌的调试作用，让系统自己运转，而不是天天和自己搏斗。'],
  ['怎么办', '<b>CTDP</b>：指定一个"神圣座位"触发动作，每次成功专注铭刻一个节点；违规只能二选一（清零或立永久判例）；启动困难就用 15 分钟预约或 5 分钟侦查。<br><b>RSIP</b>：把习惯当"国策"堆成树，每天结算，违规递归熄灭，但内化进度永不丢失。'],
  ['有什么用', '连胜节点给你沉没成本与正反馈，链越长越舍不得断；判例法让规则边界清晰、不可耍赖；国策树的崩塌逼你把目标拆到"最摆烂的一天也能活"，逐步内化成真正的习惯。'],
  ['如何用', '① 建一条专注链，指定神圣座位信号；② 状态好直接启动，状态差用侦查/预约；③ 设计 1-2 个被动小国策，当天执行成功后入树；④ 每晚结算 + 记喜报。<b>先从最鸡毛蒜皮的小规则开始。</b>'],
];
let guidePage = 0;
function showGuide() {
  guidePage = 0; renderGuide();
}
function renderGuide() {
  const p = GUIDE_PAGES[guidePage];
  const last = guidePage === GUIDE_PAGES.length - 1;
  openModal(`
    <div class="modal-head"><h2>${icon('link')} CTDP·RSIP · 认识这套方法</h2><button class="modal-x" data-action="guide-skip">跳过</button></div>
    <div class="guide-page"><h3>${p[0]}</h3><p>${p[1]}</p></div>
    <div class="guide-dots">${GUIDE_PAGES.map((_, i) => `<i class="${i === guidePage ? 'on' : ''}"></i>`).join('')}</div>
    <label class="guide-check"><input type="checkbox" id="guide-nomore" checked> 下次不再提醒</label>
    <div class="btn-row">
      ${guidePage > 0 ? '<button class="btn sm" data-action="guide-prev">上一页</button>' : '<button class="btn ghost sm" data-action="guide-skip">跳过</button>'}
      <button class="btn primary sm" style="flex:1" data-action="${last ? 'guide-done' : 'guide-next'}">${last ? '开始使用' : '下一页'}</button>
    </div>
  `);
}
function closeGuide() {
  if ($('#guide-nomore')?.checked) localStorage.setItem(LS_GUIDE, '1');
  closeModal();
}

/* ───────── 标准国策包 ───────── */
const PACKS = [
  { id: 'digital', name: '数字纪律', icon: 'smartphone', desc: '手机与娱乐App的边界', policies: [
    { name: '数字边界', rule: '娱乐App只在固定时段打开，其余时间不碰', type: 'passive', trigger: '' },
    { name: '先发制人', rule: '起床后30分钟内不刷短视频/社交/游戏', type: 'passive', trigger: '' },
    { name: '物理隔离', rule: '深度时段手机放在够不到的地方', type: 'semi', trigger: '进入深度时段时' },
    { name: '夜幕降临', rule: '睡前1小时不再看任何屏幕', type: 'semi', trigger: '准备睡觉时' }]},
  { id: 'morning', name: '晨间作息', icon: 'sun', desc: '起床与晨间定式', policies: [
    { name: '晨间定式', rule: '起床后按固定顺序启动一天，不临时决策', type: 'semi', trigger: '起床后' },
    { name: '光照唤醒', rule: '起床后10分钟内见到自然光', type: 'semi', trigger: '起床后' },
    { name: '零敲牛皮糖', rule: '早饭后回忆20个单词（只回忆，不新学）', type: 'semi', trigger: '早饭后' },
    { name: '哨位纪律', rule: '午休时段不打开娱乐App，午睡或散步', type: 'passive', trigger: '' }]},
  { id: 'health', name: '运动健康', icon: 'dumbbell', desc: '身体底座与睡眠', policies: [
    { name: '身体底座', rule: '每天在固定触发点活动身体', type: 'semi', trigger: '固定时段' },
    { name: '久坐打断', rule: '每坐90分钟起身活动3分钟', type: 'semi', trigger: '久坐满90分钟时' },
    { name: '微运动', rule: '晚饭后散步10分钟', type: 'semi', trigger: '晚饭后' },
    { name: '睡眠优先', rule: '固定熄灯时间，误差不超过30分钟', type: 'passive', trigger: '' }]},
  { id: 'focus', name: '专注学习', icon: 'target', desc: '深度工作与启动', policies: [
    { name: '深度工作', rule: '固定时段进入专注，只做一件事', type: 'semi', trigger: '进入专注时段时' },
    { name: '启动斜坡', rule: '状态差时先做5分钟侦查任务再决定', type: 'semi', trigger: '启动困难时' },
    { name: '单任务', rule: '专注时段不开第二个任务/标签页', type: 'passive', trigger: '' },
    { name: '收尾仪式', rule: '结束前2分钟写下下次的起点', type: 'semi', trigger: '专注结束前' }]},
];
function packForm() {
  openModal(`
    <h2>${icon('layers')} 标准国策包</h2>
    <div class="m-sub">预置的通用国策树，一键导入（根节点+子节点）。每天限导入 1 包；不想要时熄灭根节点即可整包删除，内化进度保留。</div>
    ${PACKS.map(p => `<div class="pack-card">
      <h4>${icon(p.icon)} ${p.name} <span class="muted small" style="font-weight:400">${p.desc}</span></h4>
      <div class="pk-list">${p.policies.map(x => x.name).join(' · ')}</div>
      <button class="btn sm" data-action="pack-import" data-id="${p.id}" ${todayAdded() ? 'disabled' : ''}>导入此包</button>
    </div>`).join('')}
    ${todayAdded() ? '<div class="notice red">本窗口加策额度已用完，等下一次刷新。</div>' : ''}
    <button class="btn ghost block" data-action="close-modal" style="margin-top:6px">关闭</button>
  `);
}
function packImport(id) {
  if (todayAdded()) { toast('本窗口加策额度已用完，等下一次刷新'); return; }
  const pack = PACKS.find(p => p.id === id);
  if (!pack) return;
  const root = { id: uid(), kind: 'policy', refId: null, parentId: null, addedDate: dayStr(), litDays: 0, darkMembers: [] };
  const mkPolicy = (t, parentId) => {
    let p = state.rsip.policies.find(x => x.name === t.name);
    if (!p) { p = { id: uid(), ...t, upgradeable: false, upgrades: 0, totalDays: 0, createdAt: dayStr() }; state.rsip.policies.push(p); }
    const n = { id: uid(), kind: 'policy', refId: p.id, parentId, addedDate: dayStr(), litDays: 0, darkMembers: [] };
    state.rsip.tree.push(n);
    return n;
  };
  const rootNode = mkPolicy(pack.policies[0], null);
  pack.policies.slice(1).forEach(t => mkPolicy(t, rootNode.id));
  const day = state.rsip.days[dayStr()] || (state.rsip.days[dayStr()] = {});
  day.added = 'pack:' + id;
  state.rsip.addLog = state.rsip.addLog || {};
  state.rsip.addLog[addCycle().id] = 'pack:' + id;
  closeModal(); toast(`「${pack.name}」已导入国策树 · ${addCycleLabel()}`); touch();
}

/* ───────── 链长增长曲线 ───────── */
let chartSel = null;
function chainSeries(c) {
  const pts = [{ x: 0, y: 0 }]; let idx = 0;
  for (const r of (c.runs || [])) {
    for (let i = 1; i <= r.nodes; i++) { idx++; pts.push({ x: idx, y: i }); }
    pts.push({ x: idx, y: 0, brk: true });
  }
  const cur = c.nodes.filter(n => n.kind !== 'scout');
  for (let i = 1; i <= cur.length; i++) { idx++; pts.push({ x: idx, y: i }); }
  return pts;
}
function chartSVG(pts) {
  const W = 560, H = 190, L = 34, R = 12, T = 14, B = 26;
  const maxX = Math.max(4, ...pts.map(p => p.x));
  const maxY = Math.max(4, ...pts.map(p => p.y));
  const sx = x => L + (x / maxX) * (W - L - R);
  const sy = y => T + (1 - y / maxY) * (H - T - B);
  let grid = '';
  for (let i = 0; i <= 3; i++) {
    const yv = Math.round(maxY * i / 3), yy = sy(yv);
    grid += `<line x1="${L}" y1="${yy}" x2="${W - R}" y2="${yy}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${yy + 3}" text-anchor="end" font-size="9" fill="var(--faint)">${yv}</text>`;
  }
  const line = pts.filter(p => !p.brk).map(p => `${sx(p.x)},${sy(p.y)}`).join(' ');
  const marks = pts.filter(p => !p.brk && p.x > 0).map(p => `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="2.6" fill="var(--gold)"/>`).join('');
  let drops = '';
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].brk) drops += `<line x1="${sx(pts[i - 1].x)}" y1="${sy(pts[i - 1].y)}" x2="${sx(pts[i].x)}" y2="${sy(0)}" stroke="var(--red)" stroke-width="1.5" stroke-dasharray="3 2"/><circle cx="${sx(pts[i].x)}" cy="${sy(0)}" r="3" fill="var(--red)"/>`;
  }
  const area = pts.filter(p => !p.brk).length ? `<polygon points="${L},${sy(0)} ${line} ${sx(pts.filter(p => !p.brk).slice(-1)[0].x)},${sy(0)}" fill="var(--gold)" opacity="0.07"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}">${grid}${area}<polyline points="${line}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round"/>${marks}${drops}<text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9" fill="var(--faint)">专注序号 →</text></svg>`;
}

/* ───────── 警示特效 ───────── */
function shakeScreen() {
  if (state.settings.shake === false) return;
  const app = $('#app');
  app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake');
  setTimeout(() => app.classList.remove('shake'), 550);
}
function vibrate() {
  if (state.settings.vibrate && navigator.vibrate) { try { navigator.vibrate([120, 60, 120]); } catch {} }
}

/* ───────── 快捷面板（FAB） ───────── */
function quickPanel() {
  const s = state.ctdp.session;
  if (s) {
    const c = chainById(s.chainId);
    openModal(`<h2>${icon('clock')} 专注进行中</h2><div class="m-sub">${esc(c?.name || '')} · ${s.kind === 'scout' ? '侦查任务' : '专注'}</div><button class="btn primary block" data-action="goto-focus">进入专注面板</button><button class="btn ghost block" data-action="close-modal" style="margin-top:8px">关闭</button>`);
    return;
  }
  const chains = state.ctdp.chains.slice().sort((a, b) => (a.kind === 'elite' ? -1 : 1) - (b.kind === 'elite' ? -1 : 1));
  openModal(`
    <div class="modal-head"><h2>${icon('zap')} 快速开始</h2><button class="modal-x" data-action="close-modal">✕</button></div>
    <div class="m-sub">选择你的启动方式。状态好直接专注，启动困难用预约或侦查。</div>
    <button class="btn primary block" data-action="trigger-reserve" style="margin-bottom:10px">${icon('zap')} 打响指 · 预约 ${state.settings.reserveMin} 分钟</button>
    ${chains.length ? chains.map(c => `<div class="qp-chain">
      <div class="qp-name">${c.kind === 'elite' ? icon('crown') : icon('link')} ${esc(c.name)}<small>#${c.nodes.length} · ${c.minutes}min</small></div>
      <button class="btn primary sm" data-action="start-focus" data-id="${c.id}">专注</button>
      <button class="btn sm" data-action="start-scout" data-id="${c.id}">侦查</button>
    </div>`).join('') : '<div class="empty">还没有专注链</div>'}
    <button class="btn block" data-action="chain-form" style="margin-top:10px">＋ 新建专注链</button>
  `);
}

/* ───────── 国策图标（emoji 轻量方案，可自填） ───────── */
const POLICY_EMOJIS = ['🌙','🌱','📵','🏃','📚','💧','🧘','☀️','🥗','💤','🎯','🧹','📝','🛏️','🚭','🎧','⏰','🧠','💪','🍎','📖','🚫','✅','🔥','🧊','🍚','🚶','🗣️'];
const POLICY_ICON_KEYS = [
  [/睡|床|作息|早睡|熬夜/, '🛏️'], [/手机|抖音|屏|视频|刷/, '📵'], [/运动|跑|健身|练|俯卧|拉伸/, '🏃'],
  [/学习|书|背|单词|复习|题|笔记/, '📚'], [/吃|饭|食|糖|零食|外卖/, '🥗'], [/水|喝|饮/, '💧'],
  [/烟|酒|烟酒|戒/, '🚭'], [/计划|复盘|记|日志|总结/, '📝'], [/冥想|静|呼吸|睡/, '🧘'],
  [/钱|花|消费|购|账/, '💰'], [/房|桌|收拾|整理|清洁/, '🧹'], [/音乐|歌|耳机/, '🎧'],
  [/猫|狗|宠物/, '🐾'], [/家|亲|朋友|聊天|陪/, '🧑‍🤝‍🧑'], [/游戏|娱乐/, '🎮'], [/时间|闹钟|早起|定/, '⏰'],
];
const DEFAULT_POLICY_ICON = { passive: '🚫', semi: '🔁', active: '🎯' };
function policyIcon(p) {
  if (!p) return '📌';
  if (p.icon) return p.icon;
  for (const [re, e] of POLICY_ICON_KEYS) if (re.test(p.name || '')) return e;
  return DEFAULT_POLICY_ICON[p.type] || '📌';
}
/* 自定义图片图标优先，emoji 作为默认与兜底 */
const ICON_BUDGET = 200 * 1024; // 全部图片图标总量上限 200KB（字符数近似字节）
function iconBytesUsed(excludeId) {
  return state.rsip.policies.reduce((a, p) => a + (p.id === excludeId ? 0 : (p.iconImg || '').length), 0);
}
function iconBudgetLeft(excludeId) { return ICON_BUDGET - iconBytesUsed(excludeId); }
function canAcceptIcon(len, excludeId) {
  return len + iconBytesUsed(excludeId) <= ICON_BUDGET;
}
function policyGlyph(p) {
  return (p && p.iconImg) ? `<img class="p-ico-img" src="${p.iconImg}" alt="">` : `<span class="p-ico">${policyIcon(p)}</span>`;
}
let pfImgBuf; // 当前编辑表单里的图片 dataURL（undefined=未改）
let editingPid = null; // 当前正在编辑的国策 id（用于容量核算时排除自身）
function shrinkImage(file, cb) {
  const fr = new FileReader();
  fr.onload = () => {
    const img = new Image();
    img.onload = () => {
      const S = 96, cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const ctx = cv.getContext('2d');
      const r = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - r) / 2, (img.height - r) / 2, r, r, 0, 0, S, S);
      let out = '';
      try { out = cv.toDataURL('image/webp', 0.72); } catch {}
      if (!out || !out.startsWith('data:image/webp')) out = cv.toDataURL('image/jpeg', 0.72);
      cb(out);
    };
    img.onerror = () => cb(null);
    img.src = fr.result;
  };
  fr.onerror = () => cb(null);
  fr.readAsDataURL(file);
}

/* ───────── 成就系统（Steam 风格 · 点数与稀有度） ───────── */
const RARITY = { common: { n: '普通', c: 'var(--dim)' }, rare: { n: '稀有', c: 'var(--blue)' }, epic: { n: '史诗', c: 'var(--purple)' }, legend: { n: '传说', c: 'var(--gold)' } };
const ACH = [
  { id: 'first', n: '初登王座', d: '完成第一个专注节点', ic: '👑', pt: 10, r: 'common', goal: 1, cur: () => allNodes().length },
  { id: 'chain10', n: '十连斩', d: '单条专注链达到 10 节点', ic: '🔗', pt: 25, r: 'rare', goal: 10, cur: () => bestEver() },
  { id: 'chain30', n: '三十而立', d: '单条专注链达到 30 节点', ic: '⚔️', pt: 50, r: 'epic', goal: 30, cur: () => bestEver() },
  { id: 'chain50', n: '五十连斩', d: '单条专注链达到 50 节点', ic: '🗡️', pt: 100, r: 'legend', goal: 50, cur: () => bestEver() },
  { id: 'day4h', n: '四小时马拉松', d: '单日累计专注满 4 小时', ic: '🌙', pt: 25, r: 'rare', goal: 240, cur: () => maxDayMinutes(), unit: '分钟' },
  { id: 'total20h', n: '二十小时行者', d: '累计专注满 20 小时', ic: '💠', pt: 25, r: 'rare', goal: 20, cur: () => Math.round(totalMinutes() / 60), unit: '小时' },
  { id: 'total100h', n: '百小时宗师', d: '累计专注满 100 小时', ic: '🏛️', pt: 100, r: 'legend', goal: 100, cur: () => Math.round(totalMinutes() / 60), unit: '小时' },
  { id: 'reserve10', n: '如约而至', d: '预约链累计履约 10 次', ic: '🤝', pt: 25, r: 'rare', goal: 10, cur: () => (state.ctdp.aux.nodes || []).length },
  { id: 'settle1', n: '第一份判词', d: '完成首次每日结算', ic: '📜', pt: 10, r: 'common', goal: 1, cur: () => settledDays() },
  { id: 'settle7', n: '七日不断', d: '累计完成 7 次结算', ic: '🗓️', pt: 25, r: 'rare', goal: 7, cur: () => settledDays() },
  { id: 'settle30', n: '月度铁律', d: '累计完成 30 次结算', ic: '🏅', pt: 50, r: 'epic', goal: 30, cur: () => settledDays() },
  { id: 'habit66', n: '内化之证', d: '任一立国策内化满 66 天', ic: '🌱', pt: 50, r: 'epic', goal: 66, cur: () => maxPolicyDays() },
  { id: 'tree10', n: '国策森林', d: '国策树同时存在 10 个节点', ic: '🌳', pt: 25, r: 'rare', goal: 10, cur: () => state.rsip.tree.length },
  { id: 'wins20', n: '喜报满仓', d: '累计记录 20 条喜报', ic: '🎉', pt: 25, r: 'rare', goal: 20, cur: () => allWins().length },
  { id: 'bigwin', n: '大赢家', d: '记录一条"大赢"喜报', ic: '🏆', pt: 25, r: 'rare', goal: 1, cur: () => allWins().filter(w => w.size === 3).length },
  { id: 'phoenix', n: '浴火重生', d: '链断裂后重新修到 5 节点', ic: '🔥', pt: 50, r: 'epic', goal: 5, cur: () => (hadBreak() && maxCurChain() >= 5 ? 5 : Math.min(maxCurChain(), 4)) },
  { id: 'precedent1', n: '判例法开端', d: '立下第一条永久判例', ic: '⚖️', pt: 10, r: 'common', goal: 1, cur: () => precedentsCount() },
  { id: 'precedent5', n: '法典五章', d: '累计立下 5 条判例', ic: '📖', pt: 50, r: 'epic', goal: 5, cur: () => precedentsCount() },
  { id: 'scout10', n: '侦察兵', d: '完成 10 次侦查任务', ic: '🔭', pt: 25, r: 'rare', goal: 10, cur: () => (state.ctdp.stats?.scouts || 0) },
  { id: 'group1', n: '合纵连横', d: '组建第一个国策组', ic: '🧩', pt: 10, r: 'common', goal: 1, cur: () => state.rsip.groups.length },
];
const ACH_POINTS_MAX = ACH.reduce((a, x) => a + x.pt, 0);
function allNodes() { return state.ctdp.chains.flatMap(c => (c.nodes || []).filter(n => n.kind !== 'scout')); }
function precedentsCount() {
  return state.ctdp.chains.reduce((a, c) => a + (c.precedents || []).length, 0) + (state.ctdp.aux.precedents || []).length;
}
function bestEver() {
  return Math.max(0, ...state.ctdp.chains.map(c => Math.max(c.best || 0, (c.nodes || []).filter(n => n.kind !== 'scout').length)));
}
function maxCurChain() { return Math.max(0, ...state.ctdp.chains.map(c => (c.nodes || []).filter(n => n.kind !== 'scout').length)); }
function hadBreak() { return state.ctdp.chains.some(c => (c.runs || []).length > 0); }
function totalMinutes() {
  return state.ctdp.chains.reduce((a, c) => a + (c.nodes || []).reduce((x, n) => x + (n.minutes || 0), 0) + (c.runs || []).reduce((x, r) => x + (r.minutes || 0), 0), 0);
}
function maxDayMinutes() {
  const by = {};
  for (const c of state.ctdp.chains) for (const n of (c.nodes || [])) if (n.date) by[n.date] = (by[n.date] || 0) + (n.minutes || 0);
  return Math.max(0, ...Object.values(by));
}
function settledDays() { return Object.values(state.rsip.days).filter(d => d.settled).length; }
function maxPolicyDays() { return Math.max(0, ...state.rsip.policies.map(p => p.totalDays || 0)); }
function allWins() { return Object.values(state.rsip.days || {}).flatMap(d => d.wins || []); }
function achState() { state.rsip.ach = state.rsip.ach || {}; return state.rsip.ach; }
function achProgress(a) { return Math.min(a.goal, a.cur()); }
function checkAchievements() {
  const got = achState();
  const out = [];
  for (const a of ACH) {
    if (!got[a.id] && a.cur() >= a.goal) { got[a.id] = nowISO(); out.push(a); }
  }
  return out;
}
/* Steam 风格解锁提示 */
let achQueue = [], achShowing = false;
function pushAch(list) { achQueue.push(...list); pumpAch(); }
function pumpAch() {
  if (achShowing || !achQueue.length) return;
  achShowing = true;
  const a = achQueue.shift();
  const box = document.getElementById('ach-toast');
  if (!box) { achShowing = false; return; }
  const el = document.createElement('div');
  el.className = 'ach-pop';
  el.innerHTML = `<div class="ach-pop-ic">${a.ic}</div>
    <div class="ach-pop-body"><div class="ach-pop-k">成就已解锁 · +${a.pt} 点</div><div class="ach-pop-n">${esc(a.n)}<span class="ach-r" style="color:${RARITY[a.r].c}">${RARITY[a.r].n}</span></div><div class="ach-pop-d">${esc(a.d)}</div></div>`;
  el.className = 'ach-pop r-' + a.r;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); }, 2400);
  setTimeout(() => { el.remove(); achShowing = false; pumpAch(); }, 2900);
}
function achSummary() {
  const got = achState();
  const n = ACH.filter(a => got[a.id]).length;
  const pts = ACH.filter(a => got[a.id]).reduce((a, x) => a + x.pt, 0);
  return { got, n, pts };
}
function achSection() {
  const { got, n, pts } = achSummary();
  const preview = ACH.slice(0, 4);
  return `<div class="sec-title">${icon('trophy')} 成就 <span class="muted small num">${n}/${ACH.length} · ${pts} 点</span></div>
  <div class="card ach-sum">
    <div class="ach-head"><span>完成度</span><b class="num">${n}/${ACH.length}</b></div>
    <div class="ach-bar"><i style="width:${n / ACH.length * 100}%"></i></div>
    <div class="ach-preview">${preview.map(a => `<div class="ach-mini ${got[a.id] ? 'on' : ''}" data-action="ach-panel"><b>${a.ic}</b><span>${esc(a.n)}</span></div>`).join('')}
      <div class="ach-mini more" data-action="ach-panel"><b>＋${ACH.length - preview.length}</b><span>全部</span></div></div>
    <button class="btn sm block" data-action="ach-panel" style="margin-top:10px">查看全部成就（${pts} / ${ACH_POINTS_MAX} 点）</button>
  </div>`;
}
function achPanel() {
  const { got, n, pts } = achSummary();
  const byR = ['legend', 'epic', 'rare', 'common'];
  openModal(`<div class="modal-head"><h2>${icon('trophy')} 成就墙</h2><button class="modal-x" data-action="close-modal">✕</button></div>
    <div class="ach-top">
      <div class="ach-pt"><b class="num">${pts}</b><span>成就点数 / ${ACH_POINTS_MAX}</span></div>
      <div class="ach-cnt"><b class="num">${n}</b><span>已解锁 / ${ACH.length}</span></div>
    </div>
    <div class="ach-bar" style="margin-bottom:12px"><i style="width:${n / ACH.length * 100}%"></i></div>
    ${byR.map(r => {
      const list = ACH.filter(a => a.r === r);
      if (!list.length) return '';
      return `<div class="ach-grp"><div class="ach-grp-t" style="color:${RARITY[r].c}">${RARITY[r].n} · ${list.filter(a => got[a.id]).length}/${list.length}</div>
        <div class="ach-grid">${list.map(a => {
          const on = !!got[a.id];
          const p = achProgress(a);
          return `<div class="ach-card r-${a.r} ${on ? 'on' : ''}">
            <div class="ach-ico">${a.ic}</div>
            <div class="ach-txt"><div class="ach-name">${esc(a.n)}<span class="ach-pt-badge">${a.pt}</span></div><div class="ach-desc">${esc(a.d)}</div>
            ${on ? `<div class="ach-when">解锁于 ${new Date(got[a.id]).toLocaleDateString('zh-CN')}</div>`
              : `<div class="ach-prog"><i style="width:${p / a.goal * 100}%"></i></div><div class="ach-when">${p}/${a.goal}${a.unit || ''}</div>`}
            </div></div>`;
        }).join('')}</div></div>`;
    }).join('')}
    <div class="muted small" style="text-align:center;margin-top:10px">成就只记录里程碑，不设惩罚；断链不影响已解锁成就。稀有度按难度分四档。</div>`);
}

/* ───────── 结算成功动画（Apple Pay 风格） ───────── */
function showSuccess(title, sub, tone = 'ok') {
  const el = document.createElement('div');
  el.className = 'okpop ' + tone;
  el.innerHTML = `<div class="ok-card">
    <div class="ok-glow"></div>
    <svg class="ok-mark" viewBox="0 0 72 72"><circle class="ok-c" cx="36" cy="36" r="30"/><path class="ok-t" d="M22 37.5 31 46.5 50 26"/></svg>
    <div class="ok-title">${esc(title)}</div><div class="ok-sub">${esc(sub)}</div></div>`;
  document.body.appendChild(el);
  try { if (state.settings.vibrate && navigator.vibrate) navigator.vibrate(30); } catch {}
  setTimeout(() => el.classList.add('out'), 1500);
  setTimeout(() => el.remove(), 2050);
}

/* ───────── 更新日志 ───────── */
const CHANGELOG = [
  { v: 'v0.01', d: '初版 · 界面原型', items: ['CTDP 核心：专注链 / 神圣座位 / 预约辅助链 / 下必为例', 'RSIP 核心：国策库与国策树、每日结算、递归熄灭', '本地存储 + GitHub 私有仓同步', '部署为 PWA，可添加到主屏幕'] },
  { v: 'v0.02', d: '稳定性与视觉', items: ['违规判定弹窗程序级锁死，不可绕过', '崩塌总结弹窗、判例库页面', '三三制编制与六兵种', '应用图标重做（多尺寸）', '同步超时与自动重试、离线壳缓存修复'] },
  { v: 'v0.03', d: '通用化改版', items: ['去除特定人群设定，转为通用工具', '15 条概念批注（? 点开即解释）', '5 页问答式新手引导，可"下次不再提醒"', '界面图标统一为开源图标集', '设置页折叠分区、4 个标准国策包', '链长增长曲线、双主题、断裂抖动与震动', '底部中央大按钮：一键快速开始'] },
  { v: 'v0.05', d: '本次更新', items: ['一键接入云同步：粘贴一次令牌即自动识别账号、定位/创建数据仓并完成首同步', '全屏翻页钟（Fliqlo 风格），防止注意力涣散', '新增 碧绿 / 暖橙 / 古董白 / 天蓝 四套主题', '国策失效时抖动 + 震动 + 警示动画', '旧口径数据锁定：升级前的历史记录不重排', '图片图标总量 200KB 上限拦截', '隐藏调试面板（连点 Logo 6 次，仅当次有效）', '仓库更名为 CTDP-GuardFocus-RelieveADHD，README 重写'] },
  { v: 'v0.04', d: '统一时钟与成就', items: ['加策改为窗口制：默认 07:30 / 23:00 刷新，时刻可自改', '结算日界线与加策刷新统一为同一条时钟', '成就系统：20 个成就、成就点数、四档稀有度、解锁提示', '结算完成动画（对勾描边）', '国策图标：自动匹配 emoji + 可上传自定义小图', '新增更新日志（本页）'] },
  { v: 'v0.06', d: '本次更新', items: ['设备码登录：屏幕上出 8 位码 → 在 GitHub 授权一次即可接入同步，手机上无需再生成/粘贴 93 位令牌', '电脑、手机、平板同一套流程，授权后自动识别账号、定位（或创建）私有数据仓并首同步', '登录弹窗显示码、可点击复制、可一键打开授权页，等待授权期间自动轮询', '保留原有「粘贴令牌」入口，作为备用方案'] },
];
function changelogPanel() {
  openModal(`<div class="modal-head"><h2>${icon('scroll')} 更新日志</h2><button class="modal-x" data-action="close-modal">✕</button></div>
    <div class="m-sub">只记录大方向，细节请在应用中自行体验。当前版本 ${APP_VERSION}。</div>
    <div class="log-list">
      ${CHANGELOG.slice().reverse().map(e => `<div class="log-entry">
        <div class="log-head"><b>${e.v}</b><span>${esc(e.d)}</span></div>
        <ul>${e.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
      </div>`).join('')}
    </div>
    <div class="muted small" style="text-align:center;margin-top:10px">后续每个版本都会在这里追加一条。</div>`);
}

/* ───────── 全屏翻页钟（Fliqlo 风格） ───────── */
let flipTimer = null, flipWake = null, flipMode = 'session';
function flipTargetMs() {
  const s = state.ctdp.session, r = state.ctdp.reserve;
  if (s) {
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    const c = chainById(s.chainId);
    return { ms: left, kind: 'session', title: s.kind === 'scout' ? '侦查任务' : '神圣座位 · 专注中', sub: `${esc(c?.name || '')} · 目标 #${(c?.nodes.length || 0) + 1} · ${esc(s.task || c?.task || '')}` };
  }
  if (r) {
    return { ms: r.deadlineTs - Date.now(), kind: 'reserve', title: '预约倒计时', sub: '时间到就坐上神圣座位，否则触发下必为例' };
  }
  return null;
}
function flipDigitsOf(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h > 0 ? [pad(h), pad(m), pad(s)] : [pad(m), pad(s)];
}
function openFlip() {
  const t = flipTargetMs();
  if (!t) { toast('当前没有进行中的倒计时'); return; }
  const el = $('#flip');
  el.innerHTML = `<div class="flip-meta">CTDP · GUARD FOCUS</div>
    <button class="flip-exit" data-action="flip-close" aria-label="退出全屏">✕</button>
    <div class="flip-clock" id="flipClock"></div>
    <div class="flip-remain" id="flipRemain"></div>
    <div class="flip-target" id="flipTarget">${t.sub}</div>`;
  el.classList.add('on');
  flipMode = t.kind;
  buildFlipCards();
  flipTick();
  clearInterval(flipTimer);
  flipTimer = setInterval(flipTick, 250);
  try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); } catch {}
  try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(l => flipWake = l).catch(() => {}); } catch {}
}
function closeFlip() {
  const el = $('#flip');
  if (!el) return;
  el.classList.remove('on'); el.innerHTML = '';
  clearInterval(flipTimer); flipTimer = null;
  try { flipWake && flipWake.release(); } catch {}
  flipWake = null;
  try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch {}
}
function buildFlipCards() {
  const groups = flipDigitsOf(flipTargetMs()?.ms || 0);
  const html = groups.map((g, gi) => `${gi ? '<div class="flip-colon">:</div>' : ''}${g.split('').map(() => `
    <div class="flip-card" data-d="0"><div class="fc-half fc-top">0</div><div class="fc-half fc-bottom">0</div></div>`).join('')}`).join('');
  $('#flipClock').innerHTML = html;
}
function flipTick() {
  const t = flipTargetMs();
  if (!t) { closeFlip(); toast('倒计时已结束'); return; }
  const clock = $('#flipClock');
  if (!clock) return;
  const ms = Math.max(0, t.ms);
  const groups = flipDigitsOf(ms);
  const curLen = clock.querySelectorAll('.flip-card').length;
  if (curLen !== groups.join('').length) { buildFlipCards(); }
  const cards = clock.querySelectorAll('.flip-card');
  let idx = 0;
  for (const g of groups) for (const ch of g.split('')) { setFlipDigit(cards[idx++], ch); }
  const remain = $('#flipRemain');
  if (remain) remain.textContent = ms <= 0 ? 'TIME UP' : `剩余 ${Math.floor(ms / 60000)} 分 ${Math.floor((ms % 60000) / 1000)} 秒`;
  const tgt = $('#flipTarget');
  if (tgt) tgt.textContent = t.sub;
}
function setFlipDigit(card, d) {
  if (!card) return;
  const old = card.dataset.d || '0';
  if (old === d) return;
  card.dataset.d = d;
  card.classList.remove('flipping');
  void card.offsetWidth;
  card.innerHTML = `<div class="fc-half fc-top">${d}</div><div class="fc-half fc-bottom">${old}</div>
    <div class="fc-flap fc-flap-top">${old}</div><div class="fc-flap fc-flap-bottom">${d}</div>`;
  card.classList.add('flipping');
  setTimeout(() => {
    if (card.dataset.d !== d) return;
    card.classList.remove('flipping');
    card.innerHTML = `<div class="fc-half fc-top">${d}</div><div class="fc-half fc-bottom">${d}</div>`;
  }, 500);
}

/* ───────── 调试面板（隐藏入口 · 仅本次会话有效） ───────── */
let devOn = false, logoTaps = [], devBusy = false;
function registerLogoTap() {
  const now = Date.now();
  logoTaps = logoTaps.filter(t => now - t < 2600).concat(now);
  if (logoTaps.length >= 6) { logoTaps = []; toggleDev(); }
}
function toggleDev() {
  devOn = !devOn;
  const b = $('#devbadge'); if (b) b.classList.toggle('on', devOn);
  toast(devOn ? '调试面板已开启（仅本次会话）' : '调试面板已关闭');
  if (devOn) devPanel();
}
function devPanel() {
  if (!devOn) return;
  const testMode = !!state.debug?.test;
  const size = (localStorage.getItem(LS_STATE) || '').length;
  openModal(`<div class="modal-head"><h2>${icon('help')} 调试面板</h2><button class="modal-x" data-action="close-modal">✕</button></div>
    <div class="dev-wrap">
      <div class="dev-note">仅开发测试用，<b>刷新页面即失效</b>，普通用户无法触达。<br>${testMode ? '当前处于<b>测试数据模式</b>，页面顶部会有紫色标记。' : '当前为真实数据。'}<br>数据体积：${Math.round(size / 1024)}KB · 图片图标：${Math.round(iconBytesUsed(null) / 1024)}KB / 200KB</div>
      <div class="dev-grid">
        <button class="btn sm" data-action="dev-seed">生成测试数据（链/节点/国策/喜报）</button>
        <button class="btn sm" data-action="dev-ach">解锁 3 个成就（预览提示卡）</button>
        <button class="btn sm" data-action="dev-anim">预览结算成功动画</button>
        <button class="btn sm" data-action="dev-shake">预览抖动 + 震动</button>
        <button class="btn sm" data-action="dev-flip">预览全屏翻页钟（5 分钟）</button>
        <button class="btn sm" data-action="dev-settle">跳到今日结算页</button>
        <button class="btn red sm" data-action="dev-clear">清除测试数据（回到空状态）</button>
      </div>
      <div class="muted small" style="margin-top:10px;line-height:1.8">测试数据会参与成就与曲线计算，也会同步到云端。测完请点"清除测试数据"。</div>
    </div>`);
}
function devSeed() {
  if (devBusy) return;
  devBusy = true;
  const cid = uid();
  const chain = { id: cid, name: '【测试】深度工作链', kind: 'elite', signal: '戴上耳机', minutes: 50, nodes: [], precedents: [], runs: [], best: 0 };
  for (let i = 1; i <= 12; i++) chain.nodes.push({ n: i, date: dayStr(), minutes: 40, kind: 'focus', branch: BRANCHES[i % BRANCHES.length] });
  chain.best = 12;
  state.ctdp.chains.push(chain);
  state.ctdp.aux.nodes.push({ n: 1, date: dayStr() }, { n: 2, date: dayStr() });
  const d = dayStr();
  state.rsip.days[d] = state.rsip.days[d] || {};
  state.rsip.days[d].wins = [{ text: '【测试】完成了一整天', size: 3 }, { text: '【测试】按时起床', size: 1 }];
  ['【测试】手机边界', '【测试】睡前不看屏'].forEach((n, i) => state.rsip.policies.push({ id: uid(), name: n, rule: '测试规则：' + i, type: i ? 'semi' : 'passive', trigger: '测试触发', upgradeable: false, upgrades: 0, totalDays: i ? 3 : 0, createdAt: dayStr() }));
  state.rsip.tree.push({ id: uid(), kind: 'policy', refId: state.rsip.policies[state.rsip.policies.length - 1].id, parentId: null, addedDate: d, litDays: 2, darkMembers: [] });
  state.debug = { test: true, at: nowISO() };
  devBusy = false;
  touch();
  toast('测试数据已生成');
  setTimeout(() => showSuccess('测试数据就绪', '链 12 节点 · 2 国策 · 2 喜报'), 60);
}
function devClear() {
  const keepSettings = state.settings;
  state.ctdp = defaultState().ctdp;
  const fresh = defaultState().rsip;
  fresh.clock = state.rsip.clock; // 保留旧口径标记
  state.rsip = fresh;
  state.settings = keepSettings;
  state.debug = { test: false, at: nowISO() };
  touch();
  toast('测试数据已清除');
}
function devUnlockAch() {
  const got = achState();
  const locked = ACH.filter(a => !got[a.id]).slice(0, 3);
  if (!locked.length) { toast('已无未解锁成就'); return; }
  locked.forEach(a => { got[a.id] = nowISO(); });
  pushAch(locked);
  touch();
}

/* ───────── 视图 ───────── */
let curTab = 'today';
function switchTab(t) {
  curTab = t;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  render();
  window.scrollTo(0, 0);
}
function render() {
  document.body.dataset.theme = state.settings.theme || 'gold';
  const v = $('#view');
  const views = { today: viewToday, focus: viewFocus, tree: viewTree, review: viewReview, settings: viewSettings };
  v.innerHTML = views[curTab]();
  $('#review-badge').hidden = pendingDays().length === 0;
  tickUpdate();
}

/* — 今日 — */
function viewToday() {
  const elite = eliteChain();
  const lit = state.rsip.tree.length;
  const pending = pendingDays();
  const d = dayStr();
  const day = state.rsip.days[d] || {};
  const wins = day.wins || [];
  const topWin = wins.slice().sort((a, b) => b.size - a.size)[0];
  const streak = (() => { let s = 0, dd = d; if (!state.rsip.days[dd]?.settled) dd = addDays(dd, -1); while (state.rsip.days[dd]?.settled) { s++; dd = addDays(dd, -1); } return s; })();
  let banner = '';
  if (state.debug?.test) banner += `<div class="notice" style="border-color:#6B3FA0;background:rgba(90,50,140,.14);color:#D6BBF5">⚠ 测试数据模式：当前数据由调试入口生成，测完请在调试面板点「清除测试数据」。</div>`;
  const r = state.ctdp.reserve, s = state.ctdp.session;
  if (r) {
    const left = r.deadlineTs - Date.now();
    banner = `<div class="count-banner reserve ${left <= 0 ? 'alarm' : ''}">
      <div class="muted small">${left <= 0 ? '⚠ 预约到期——立即坐上神圣座位！' : '预约倒计时 · 到点必须启动主任务'}</div>
      <div class="count-time num" data-countdown="reserve">${fmtClock(left)}</div>
      <div class="btn-row" style="margin-top:8px">
        <button class="btn ghost sm" data-action="flip-open">⛶ 全屏</button>
        ${elite ? `<button class="btn primary sm" data-action="start-focus" data-id="${elite.id}">启动精锐链</button>` : ''}
        <button class="btn sm" data-action="goto-focus">选择专注链</button>
        ${left <= 0 ? '<button class="btn red sm" data-action="reserve-ruling">违规判定</button>' : ''}
      </div></div>`;
  } else if (s) {
    const c = chainById(s.chainId);
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    banner = `<div class="count-banner">
      <div class="muted small">${s.kind === 'scout' ? '侦查任务' : '专注进行中'} · ${esc(c?.name || '')} → #${(c?.nodes.length || 0) + 1}</div>
      <div class="count-time num" data-countdown="session">${fmtClock(left)}</div>
      <div class="btn-row" style="margin-top:8px"><button class="btn sm" data-action="goto-focus">进入专注面板</button></div></div>`;
  }
  return `
    <div class="hero-date">${fmtDateCN(d)}${topWin ? ` · 「${esc(topWin.text)}日」` : ''}</div>
    ${banner}
    ${pending.length ? `<div class="notice red">有 ${pending.length} 天待结算（${pending[0]} 起）——国策树等待你的每日判决。<button class="btn red sm" data-action="goto-review" style="margin-left:8px">去结算</button></div>` : ''}
    ${state.rsip.freeze ? `<div class="notice blue">水密隔舱进行中：${esc(state.rsip.freeze.reason)} · ${state.rsip.freeze.policyIds.length} 策冻结至 ${state.rsip.freeze.untilDate}</div>` : ''}
    <div class="stat-grid">
      <div class="stat"><b class="num">${elite ? elite.nodes.length : '—'}</b><span>精锐链节点</span></div>
      <div class="stat"><b class="num">${lit}</b><span>树上国策</span></div>
      <div class="stat"><b class="num">${streak}</b><span>连续结算天数</span></div>
    </div>
    <div class="quick-grid">
      <button class="quick gold" data-action="trigger-reserve"><b>${icon('zap')} 打响指 · 预约</b><span>${state.settings.reserveMin} 分钟后开始专注</span></button>
      <button class="quick" data-action="goto-focus"><b>${icon('link')} 直接启动专注</b><span>坐上神圣座位</span></button>
      <button class="quick" data-action="win-form"><b>${icon('trophy')} 赢麻了 · 记喜报</b><span>今日 ${wins.length} 条</span></button>
      <button class="quick" data-action="goto-review"><b>${icon('scale')} 每日结算</b><span>${state.rsip.days[d]?.settled ? '今日已结算 ✓' : '今日未结算'}</span></button>
    </div>
    ${wins.length ? `<div class="sec-title">${icon('trophy')} 今日喜报 ${hint('win')}</div><div class="card">${wins.map(w => `<div class="win-item"><span class="w-size s${w.size}">${['', '小赢', '中赢', '大赢'][w.size]}</span>${esc(w.text)}</div>`).join('')}</div>` : ''}
    <div class="sec-title">作战信条</div>
    <div class="card muted small" style="line-height:1.9">
      善战者，胜于易胜者也。<br>
      能拆成三个国策，就不要用两个。<br>
      崩塌是调试器，内化进度永不丢失。<br>
      没有"下不为例"，只有"下必为例"。
    </div>`;
}

/* — 专注 — */
function viewFocus() {
  const s = state.ctdp.session;
  const r = state.ctdp.reserve;
  let html = '<div class="btn-row" style="margin-bottom:10px"><button class="btn ghost sm" data-action="precedent-lib">§ 判例库 · 永久法典</button></div>';
  if (r) {
    const left = r.deadlineTs - Date.now();
    const total = state.settings.reserveMin * 60e3;
    const pct = Math.max(0, Math.min(100, left / total * 100));
    html += `<div class="count-banner reserve ${left <= 0 ? 'alarm' : ''}">
      <div class="muted small">${left <= 0 ? '⚠ 预约到期！立即触发神圣座位信号' : '辅助链预约 · 倒计时'}</div>
      <div class="count-time num" data-countdown="reserve">${fmtClock(left)}</div>
      <div class="progress"><i data-progress="reserve" style="width:${pct}%"></i></div>
      <button class="btn ghost sm" data-action="flip-open" style="margin-top:8px">⛶ 全屏专注钟</button>
      ${left <= 0 ? '<button class="btn red block" data-action="reserve-ruling" style="margin-top:8px">超时了 · 进行下必为例判定</button>' : '<div class="muted small" style="margin-top:6px">在倒计时结束前启动任意主链任务，即为履约。</div>'}
    </div>`;
  }
  if (s) {
    const c = chainById(s.chainId);
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    const total = s.minutes * 60e3;
    const pct = Math.max(0, Math.min(100, (1 - left / total) * 100));
    const done = left <= 0;
    html += `<div class="count-banner">
      <div class="muted small">${s.kind === 'scout' ? '侦查任务（放弃不受罚）' : '神圣座位 · 专注中'} — ${esc(c?.name || '')}</div>
      <div class="count-time num" data-countdown="session">${done ? '✓ 时间已满' : fmtClock(left)}</div>
      <div class="progress"><i data-progress="session" style="width:${pct}%"></i></div>
      <div class="btn-row" style="margin:8px 0 6px"><button class="btn ghost sm" data-action="flip-open">⛶ 全屏专注钟（防分心）</button></div>
      <div class="muted small" style="margin:6px 0 10px">${esc(s.task || c?.task || '专注任务')} · 目标 #${(c?.nodes.length || 0) + 1}</div>
      ${s.kind !== 'scout' ? `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><span class="muted small" style="flex-shrink:0">兵种 ${hint('branches')}</span><select id="session-branch" style="padding:5px 9px;font-size:.8rem">${BRANCHES.map(b => `<option ${s.branch === b ? 'selected' : ''}>${b}</option>`).join('')}</select></div>` : ''}
      <div class="btn-row">
        ${s.kind === 'scout' ? (done
          ? '<button class="btn green" data-action="scout-extend">升级为正式任务 · 计入链长</button><button class="btn" data-action="scout-finish">结束侦查 · 不计链长</button>'
          : '<button class="btn ghost sm" data-action="scout-abandon">放弃侦查（不受罚）</button>')
        : `<button class="btn green" data-action="session-complete" ${done ? '' : 'disabled'}>✓ 完成打卡</button>
        <button class="btn red sm" data-action="focus-ruling">提前结束 · 下必为例判定</button>`}
      </div>
      ${c?.precedents.length ? `<ul class="precedent-list">${c.precedents.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul>` : ''}
    </div>`;
  }
  if (!r && !s) {
    html += `<button class="btn primary block" data-action="trigger-reserve" style="padding:15px">打响指 · 触发 ${state.settings.reserveMin} 分钟预约</button>
    <div class="muted small" style="text-align:center;margin:8px 0 4px">堵不如疏：先无压力地预约，让撞针刺开启动困难。</div>`;
  }
  const aux = state.ctdp.aux;
  html += `<div class="sec-title">${icon('zap')} 辅助链（预约链） ${hint('reserve')}</div>
  <div class="card">
    <div class="chain-head"><div class="name">预约链 <span class="tag normal">辅助</span></div><div class="chain-n num">#${aux.nodes.length}<small>历史最佳 ${aux.best || 0}</small></div></div>
    ${aux.precedents.length ? `<ul class="precedent-list">${aux.precedents.map(p => `<li>${esc(p.text)}</li>`).join('')}</ul>` : '<div class="muted small">信号触发后限时启动主任务，履约即 +1。</div>'}
  </div>`;
  html += `<div class="sec-title">${icon('link')} 主链（任务链） ${hint('seat')}</div>`;
  if (!state.ctdp.chains.length) {
    html += `<div class="empty">还没有专注链。先指定你的"神圣座位"。</div>`;
  }
  const sorted = state.ctdp.chains.slice().sort((a, b) => (a.kind === 'elite' ? -1 : 1) - (b.kind === 'elite' ? -1 : 1));
  for (const c of sorted) {
    const dots = c.nodes.slice(-40).map(n => `<i class="${n.kind === 'scout' ? 'scout' : ''}" title="#${n.n} ${n.date}"></i>`).join('');
    html += `<div class="card">
      <div class="chain-head">
        <div class="name">${esc(c.name)} <span class="tag ${c.kind}">${c.kind === 'elite' ? '精锐' : '普通'}</span></div>
        <div class="chain-n num">#${c.nodes.length}<small>最佳 ${c.best || 0}</small></div>
      </div>
      ${c.signal ? `<div class="muted small">信号：${esc(c.signal)}</div>` : ''}
      ${c.task ? `<div class="muted small">任务：${esc(c.task)} · ${c.minutes}min</div>` : ''}
      ${c.nodes.length ? `<div class="node-dots">${dots}${c.nodes.length > 40 ? `<span class="more">+${c.nodes.length - 40}</span>` : ''}</div>` : ''}
      ${c.formation ? (() => {
        const units = c.nodes.filter(n => n.kind !== 'scout').length;
        const { info, current } = calcFormation(c.formation, units);
        return `<div class="formation">${renderFormation(c.formation, info, current)}
          ${current ? `<div class="muted small" style="margin-top:5px">当前单元：${esc(current.name)} · 第${info[current.id].done + 1}单元 ${hint('formation')}</div>` : '<div class="muted small" style="margin-top:5px;color:var(--green)">✓ 编制已全部完成——大兵团作战胜利</div>'}</div>`;
      })() : ''}
      <div class="btn-row" style="margin-top:10px">
        <button class="btn primary sm" data-action="start-focus" data-id="${c.id}" ${s ? 'disabled' : ''}>启动专注</button>
        <button class="btn sm" data-action="start-scout" data-id="${c.id}" ${s ? 'disabled' : ''}>侦查 ${state.settings.scoutMin}min</button>
        <button class="btn ghost sm" data-action="formation-form" data-id="${c.id}">${c.formation ? '编制' : '三三制'}</button>
        <button class="btn ghost sm" data-action="chain-form" data-id="${c.id}">编辑</button>
      </div>
      ${c.precedents.length ? `<ul class="precedent-list">${c.precedents.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul>` : ''}
    </div>`;
  }
  html += `<button class="btn block" data-action="chain-form">＋ 新建专注链</button>`;
  return html;
}

/* — 国策树 — */
function renderNode(n, isRoot) {
  const frozen = state.rsip.freeze && (n.kind === 'policy' ? isFrozen(n.refId, dayStr()) : groupById(n.refId)?.memberIds.some(pid => isFrozen(pid, dayStr())));
  let inner = '';
  if (n.kind === 'policy') {
    const p = policyById(n.refId);
    if (!p) return '';
    const pct = Math.min(100, (p.totalDays || 0) / HABIT_DAYS * 100);
    inner = `<div class="tcard lit ${frozen ? 'frozen' : ''}">
      <div class="t-head">
        <div class="t-name">${policyGlyph(p)}${esc(p.name)}
          <span class="tag ${p.type}">${{ passive: '被动', semi: '半被动', active: '主动' }[p.type]}</span>
          ${p.upgradeable ? `<span class="tag up">+${p.upgrades || 0}</span>` : ''}
          ${frozen ? '<span class="tag frozen">冻结</span>' : ''}
        </div>
        <span class="muted small num">${n.litDays || 0}天</span>
      </div>
      <div class="t-rule">${esc(p.rule)}</div>
      <div class="habit-bar"><i style="width:${pct}%"></i></div>
      <div class="habit-label"><span>内化进度 ${p.totalDays || 0}/${HABIT_DAYS}</span><span>入树 ${n.addedDate}</span></div>
      <div class="t-actions">
        ${p.upgradeable ? `<button class="btn sm" data-action="upgrade" data-id="${n.id}" data-d="1">强化+1</button><button class="btn ghost sm" data-action="upgrade" data-id="${n.id}" data-d="-1">释放−1</button>` : ''}
        <button class="btn ghost sm" data-action="policy-form" data-id="${p.id}">编辑</button>
        <button class="btn red sm" data-action="extinguish" data-id="${n.id}">熄灭</button>
      </div>
    </div>`;
  } else {
    const g = groupById(n.refId);
    if (!g) return '';
    const lit = groupLitCount(n), total = g.memberIds.length;
    const alive = groupAlive(n);
    inner = `<div class="tcard group ${alive ? '' : 'dark'}">
      <div class="t-head">
        <div class="t-name">▣ ${esc(g.name)} <span class="tag active">组·容错${g.tolerance}</span></div>
        <span class="muted small num">${lit}/${total} 点亮</span>
      </div>
      <div class="group-members">
        ${g.memberIds.map(pid => {
          const p = policyById(pid);
          const dark = (n.darkMembers || []).includes(pid);
          const fz = isFrozen(pid, dayStr());
          return `<div class="gm ${dark ? 'dark' : ''}"><span><span class="dot"></span>${policyGlyph(p)} ${esc(p?.name || '?')}${fz ? ' ❄' : ''}</span><span class="num">${p?.totalDays || 0}天</span></div>`;
        }).join('')}
      </div>
      <div class="habit-label"><span>存活线：≥${Math.max(1, total - g.tolerance)} 策点亮</span><span>入树 ${n.addedDate}</span></div>
      <div class="t-actions"><button class="btn red sm" data-action="extinguish" data-id="${n.id}">熄灭整组</button></div>
    </div>`;
  }
  const kids = childrenOf(n.id).map(k => renderNode(k, false)).join('');
  return `<div class="tnode ${isRoot ? 'root' : ''}">${inner}${kids}</div>`;
}
function viewTree() {
  const roots = state.rsip.tree.filter(n => !n.parentId || !nodeById(n.parentId));
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  const f = state.rsip.freeze;
  return `
    ${f ? `<div class="notice blue">❄ 水密隔舱：${esc(f.reason)} · ${f.policyIds.length} 策冻结至 <b>${f.untilDate}</b>（当天须一次性重新满足）</div>` : ''}
    <div class="btn-row" style="margin-bottom:4px">
      <button class="btn primary" data-action="add-form" ${todayAdded() ? 'disabled' : ''}>＋ 加策${todayAdded() ? '（本窗口已用）' : ''}</button>
      <button class="btn" data-action="pack-form">${icon('layers')} 标准国策包</button>
      <button class="btn" data-action="freeze-form">${icon('shield')} 水密隔舱</button>
      <button class="btn ghost" data-action="group-form">组建国策组</button>
    </div>
    <div class="muted small" style="margin:0 2px 10px">加策额度：每窗口 1 次 · ${addCycleLabel()}</div>
    <div class="sec-title">${icon('layers')} 国策树 · ${state.rsip.tree.length} 节点 ${hint('tree')}</div>
    ${roots.length ? `<div class="tree">${roots.map(n => renderNode(n, true)).join('')}</div>` : '<div class="empty">树是空的。从最鸡毛蒜皮、逆风局也能活下来的小国策开始。</div>'}
    <div class="sec-title">${icon('book')} 国策库（手牌）· ${lib.length} ${hint('passive')}</div>
    ${lib.map(p => {
      const pct = Math.min(100, (p.totalDays || 0) / HABIT_DAYS * 100);
      return `<div class="lib-card">
        <div class="t-head" style="display:flex;justify-content:space-between;align-items:center">
          <div class="t-name">${policyGlyph(p)}${esc(p.name)} <span class="tag ${p.type}">${{ passive: '被动', semi: '半被动', active: '主动' }[p.type]}</span></div>
          <span class="muted small num">内化 ${p.totalDays || 0}天</span>
        </div>
        <div class="t-rule muted small" style="margin-top:3px">${esc(p.rule)}</div>
        <div class="habit-bar"><i style="width:${pct}%"></i></div>
        <div class="t-actions">
          <button class="btn sm" data-action="add-form" data-id="${p.id}" ${todayAdded() ? 'disabled' : ''}>加入树</button>
          <button class="btn ghost sm" data-action="policy-form" data-id="${p.id}">编辑</button>
        </div>
      </div>`;
    }).join('') || '<div class="empty">国策库为空。</div>'}
    <button class="btn block" data-action="policy-form">＋ 设计新国策</button>
    <details class="help"><summary>好国策的三条军规</summary><ol>
      <li><b>零敲牛皮糖</b>：只放"最摆烂的一天也能活"的小规则进根部。能拆三个不用两个。</li>
      <li><b>农村包围城市</b>：久攻不下的难题先绕开，点亮周边小策后再回来。</li>
      <li><b>不战而屈人之兵</b>：多被动/半被动（砍选项），少主动（加负荷）。</li>
    </ol></details>`;
}

/* — 复盘 / 结算 — */
let settleMarks = {}; // pid -> 'ok'|'fail'
let settleDate = null;
function viewReview() {
  const pending = pendingDays();
  let html = '';
  const chartables = [...state.ctdp.chains, { id: '__aux', name: '预约链（辅助）', nodes: state.ctdp.aux.nodes, runs: [], best: state.ctdp.aux.best }];
  if (!chartSel || !chartables.find(c => c.id === chartSel)) chartSel = chartables[0]?.id || null;
  const selChain = chartables.find(c => c.id === chartSel);
  if (selChain) {
    const pts = chainSeries(selChain);
    html += `<div class="sec-title">${icon('chart')} 链长增长曲线</div>
    <div class="card">
      <select id="chart-chain" style="margin-bottom:6px">${chartables.map(c => `<option value="${c.id}" ${c.id === chartSel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <div class="chart-wrap">${chartSVG(pts)}</div>
      <div class="chart-legend"><span><i style="background:var(--gold)"></i>链长</span><span><i style="background:var(--red)"></i>断裂清零</span><span>当前 #${selChain.nodes.filter(n => n.kind !== 'scout').length} · 最佳 ${selChain.best || 0} · 断裂 ${(selChain.runs || []).length} 次</span></div>
    </div>`;
  }
  if (pending.length) {
    const d = pending[0];
    if (settleDate !== d) { settleDate = d; settleMarks = {}; }
    const units = settleableUnits(d);
    const fz = state.rsip.freeze;
    const isUnfreezeDay = fz && d >= fz.untilDate;
    html += `<div class="sec-title">${icon('scale')} 每日结算 · ${fmtDateCN(d)}${pending.length > 1 ? `（还有 ${pending.length - 1} 天排队）` : ''} ${hint('collapse')}</div>
    ${isUnfreezeDay ? '<div class="notice blue">水密隔舱今日到期：被冻结国策必须逐一重新判定，未满足者熄灭。</div>' : ''}
    <div class="card">
      ${units.map(u => {
        if (u.frozen) return `<div class="settle-row"><div class="s-name">${esc(u.name)}<small>❄ 冻结中，自动跳过</small></div><span class="tag frozen">冻结</span></div>`;
        const m = settleMarks[u.pid];
        return `<div class="settle-row">
          <div class="s-name">${policyGlyph(policyById(u.pid))}${esc(u.name)}${u.dark ? ' <span class="tag dark">已熄灭·可复燃</span>' : ''}<small>${esc(u.rule || '')}${u.groupName ? ` · ${esc(u.groupName)}` : ''}</small></div>
          <div class="seg">
            <button data-action="mark" data-id="${u.pid}" data-v="ok" class="${m === 'ok' ? 'ok-on' : ''}">达标</button>
            <button data-action="mark" data-id="${u.pid}" data-v="fail" class="${m === 'fail' ? 'fail-on' : ''}">违规</button>
          </div>
        </div>`;
      }).join('')}
      <div class="muted small" style="margin-top:10px">未标记视为「达标」。违规 = 该节点及全部子节点递归熄灭（内化进度保留）。结算后当日不可更改。</div>
      <button class="btn primary block" data-action="settle-confirm" data-date="${d}" style="margin-top:10px">宣判 · 完成 ${d} 结算</button>
    </div>`;
  } else {
    html += `<div class="sec-title">每日结算</div><div class="card"><div class="muted small">${state.rsip.tree.length ? '✓ 所有日期均已结算。' : '国策树为空，暂无需结算。'}</div></div>`;
  }
  // 统计
  const totalFocus = state.ctdp.chains.reduce((a, c) => a + c.nodes.reduce((x, n) => x + (n.minutes || 0), 0) + (c.runs || []).reduce((x, r) => x + (r.minutes || 0), 0), 0);
  const bestChain = state.ctdp.chains.reduce((a, c) => Math.max(a, c.best || 0, c.nodes.length), 0);
  const topHabit = state.rsip.policies.slice().sort((a, b) => (b.totalDays || 0) - (a.totalDays || 0)).slice(0, 5);
  html += `<div class="sec-title">战绩</div>
  <div class="stat-grid">
    <div class="stat"><b class="num">${(totalFocus / 60).toFixed(1)}</b><span>累计专注小时</span></div>
    <div class="stat"><b class="num">${bestChain}</b><span>最长专注链</span></div>
    <div class="stat"><b class="num">${state.rsip.collapses.reduce((a, c) => a + c.count, 0)}</b><span>累计熄灭节点</span></div>
  </div>`;
  html += achSection();
  if (topHabit.length && topHabit[0].totalDays) {
    html += `<div class="card"><h3>内化排行</h3>${topHabit.filter(p => p.totalDays).map(p => `
      <div class="gm"><span>${esc(p.name)}</span><span class="num">${p.totalDays}/${HABIT_DAYS}天</span></div>
      <div class="habit-bar"><i style="width:${Math.min(100, p.totalDays / HABIT_DAYS * 100)}%"></i></div>`).join('')}</div>`;
  }
  // 崩塌日志
  if (state.rsip.collapses.length) {
    html += `<div class="sec-title">崩塌日志（调试器）</div><div class="card">` +
      state.rsip.collapses.slice(-8).reverse().map(c => `<div class="day-log"><div class="d-head"><span>${c.date}</span><span class="muted">${c.count} 节点熄灭</span></div><div class="muted small">${c.names.map(esc).join('、')}</div></div>`).join('') + '</div>';
  }
  // 历史
  const days = Object.keys(state.rsip.days).sort().reverse().slice(0, 14);
  if (days.length) {
    html += `<div class="sec-title">近期日志</div><div class="card">` + days.map(d => {
      const day = state.rsip.days[d];
      const wins = day.wins || [];
      const top = wins.slice().sort((a, b) => b.size - a.size)[0];
      const res = day.results || {};
      const ok = Object.values(res).filter(r => r === 'ok').length, fail = Object.values(res).filter(r => r === 'fail').length;
      return `<div class="day-log"><div class="d-head"><span>${d}${top ? ` 「${esc(top.text)}日」` : ''}</span><span class="muted">${day.settled ? `✓ ${ok}达标 ${fail}违规` : '未结算'}</span></div>
      ${wins.map(w => `<div class="win-item"><span class="w-size s${w.size}">${['', '小赢', '中赢', '大赢'][w.size]}</span>${esc(w.text)}</div>`).join('')}</div>`;
    }).join('') + '</div>';
  }
  return html;
}
function settleConfirm(date) {
  const units = settleableUnits(date).filter(u => !u.frozen);
  const results = {};
  for (const u of units) results[u.pid] = settleMarks[u.pid] || 'ok';
  const fails = units.filter(u => results[u.pid] === 'fail');
  if (fails.length) {
    shakeScreen(); vibrate();
    const names = fails.map(u => u.name);
    openModal(`
      <h2>宣判确认</h2>
      <div class="m-sub">以下 ${fails.length} 项判为违规，将触发递归熄灭（含全部子节点）。国策退回国策库，内化进度保留。</div>
      <div class="notice red">${names.map(esc).join('、')}</div>
      <button class="btn red block" data-action="settle-apply" data-date="${date}">确认宣判</button>
      <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">返回修改</button>
    `);
  } else {
    applySettlement(date, results);
    settleDate = null; settleMarks = {};
  }
}

/* — 设置 — */
function viewSettings() {
  const st = state.settings;
  const last = syncCfg.last ? new Date(syncCfg.last).toLocaleString('zh-CN') : '从未';
  const notifyOn = ('Notification' in window && Notification.permission === 'granted');
  return `
    <details class="set-sec" open><summary>${icon('database')} 云同步 · 一键接入</summary><div class="sec-body">
      <div class="sync-hero ${syncCfg.pat ? 'on' : ''}">
        <div class="sync-hd">
          <div><b>${syncCfg.pat ? '已连接' : '一键接入云同步'}</b>
            <div class="muted small" style="margin-top:3px">${syncCfg.pat ? esc(repoOwner() + ' / ' + repoName()) : '粘贴一次令牌，自动识别账号、定位数据仓，并完成首次同步'}</div></div>
          <span class="sync-pill ${syncStatus}">${({ ok: '已同步', busy: '同步中…', err: '失败', off: '未连接' })[syncStatus] || '未连接'}</span>
        </div>
        ${syncCfg.pat ? `
          <div class="sync-kv"><span>上次同步</span><b>${last}</b></div>
          <div class="btn-row" style="margin-top:10px">
            <button class="btn primary sm" data-action="sync-now">🔄 立即同步</button>
            <button class="btn ghost sm" data-action="sync-disconnect">断开连接</button>
          </div>
          <button class="btn ghost block sm" data-action="sync-device" style="margin-top:7px">📱 令牌失效？用设备码重新登录</button>
        ` : `
          <button class="btn primary block" data-action="sync-device" style="margin-bottom:8px">📱 设备码登录（推荐 · 手机也不用输长串）</button>
          <div class="muted small" style="margin:0 0 12px;line-height:1.7">点一下会出 8 位码 → 在 GitHub 授权一次 → 自动绑定并首同步。电脑、手机、平板同一个流程。</div>
          <div class="muted small" style="margin:0 0 6px">或：已有令牌时直接粘贴</div>
          <input id="set-pat1" type="password" placeholder="粘贴 github_pat_…（只存本机）" autocomplete="off" spellcheck="false">
          <button class="btn block" id="sync-go" data-action="sync-onclick" style="margin-top:10px">⚡ 一键连接并同步</button>
          <button class="btn ghost block sm" data-action="sync-paste" style="margin-top:7px">📋 从剪贴板粘贴并接入</button>
          <div class="muted small" style="margin-top:8px;line-height:1.7">两种方式都会自动完成：识别账号 → 找到（或创建）私有数据仓 → 拉取/上传。</div>
        `}
      </div>
      <details class="help"><summary>如何获取令牌（一次性，约 2 分钟）</summary><ol>
        <li>打开 github.com → 右上头像 → Settings</li>
        <li>左栏最下 Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token</li>
        <li>名字随意，Expiration 选长一些；Repository access 选 <b>All repositories</b>（或勾选数据仓）</li>
        <li>Permissions → Repository permissions → <b>Contents</b> → <b>Read and write</b>；想让我自动建仓，再加 <b>Administration</b> → Read and write</li>
        <li>Generate token，复制 <code>github_pat_</code> 开头的串，粘到上面</li>
      </ol></details>
      <details class="help"><summary>高级：手动指定仓库 / 重填令牌</summary>
        <div class="field"><label>账号</label><input id="set-owner" value="${esc(syncCfg.owner || DATA_REPO.owner)}" placeholder="GitHub 用户名"></div>
        <div class="field"><label>数据仓</label><input id="set-repo" value="${esc(syncCfg.repo || DATA_REPO.repo)}" placeholder="私有数据仓名"></div>
        <div class="field"><label>一键接入时用的仓名（可留空）</label><input id="set-repo1" value="" placeholder="默认 ${esc(DATA_REPO.repo)}"></div>
        <div class="field"><label>令牌</label><input id="set-pat" type="password" value="${esc(syncCfg.pat)}" placeholder="github_pat_…"></div>
        <div class="btn-row"><button class="btn sm" data-action="sync-save">保存并连接</button></div>
      </details>
    </div></details>
    <details class="set-sec"><summary>${icon('palette')} 外观与提醒</summary><div class="sec-body">
      <div class="set-row"><div class="s-label">主题色<small>6 套（点击即时生效）</small></div></div>
      <div class="theme-row" style="margin-bottom:12px">
        ${[['gold', '暗夜金'], ['green', '松石绿'], ['emerald', '碧绿'], ['orange', '暖橙'], ['cream', '古董白'], ['sky', '天蓝']]
          .map(([k, n]) => `<button class="theme-sw t-${k} ${(st.theme || 'gold') === k ? 'on' : ''}" data-action="theme-set" data-id="${k}"><i></i>${n}</button>`).join('')}
      </div>
      <div class="set-row"><div class="s-label">断裂抖动<small>链断裂/预约到期时屏幕抖动警示</small></div><button class="btn sm" data-action="toggle-shake">${st.shake !== false ? '已开启 ✓' : '已关闭'}</button></div>
      <div class="set-row"><div class="s-label">震动提示<small>需设备支持，移动端有效</small></div><button class="btn sm" data-action="toggle-vibrate">${st.vibrate ? '已开启 ✓' : '已关闭'}</button></div>
      <div class="set-row"><div class="s-label">倒计时通知<small>预约到期 / 专注完成时通知</small></div><button class="btn sm" data-action="ask-notify">${notifyOn ? '已开启 ✓' : '开启通知'}</button></div>
    </div></details>
    <details class="set-sec"><summary>${icon('layers')} 加策刷新时刻</summary><div class="sec-body">
      <div class="muted small" style="margin-bottom:10px">控制「加策额度」的刷新。每到一个时刻，你就重新拥有 1 次加策机会。默认 07:30 与 23:00 各刷一次。两个时刻填成一样 = 每天只刷一次。</div>
      <div class="set-row"><div class="s-label">刷新时刻 ①<small>默认 07:30</small></div><input type="time" id="set-aw1" value="${st.addWin1 || '07:30'}"></div>
      <div class="set-row"><div class="s-label">刷新时刻 ②<small>默认 23:00（留空=不启用）</small></div><input type="time" id="set-aw2" value="${st.addWin2 || ''}"></div>
      <div class="muted small" style="margin:8px 0 10px">当前窗口：${todayAdded() ? '已用完' : '可加 1 策'} · ${addCycleLabel() || '未启用时刻刷新'}</div>
      <button class="btn block sm" data-action="settings-save">保存时刻</button>
    </div></details>
    <details class="set-sec"><summary>${icon('clock')} 协议参数</summary><div class="sec-body">
      <div class="set-row"><div class="s-label">专注时长<small>神圣座位单次任务（分钟）</small></div><input type="number" id="set-focus" min="5" max="240" value="${st.focusMin}"></div>
      <div class="set-row"><div class="s-label">预约时延<small>打响指后必须启动的分钟数</small></div><input type="number" id="set-reserve" min="1" max="120" value="${st.reserveMin}"></div>
      <div class="set-row"><div class="s-label">侦查任务<small>低阻力启动（分钟）</small></div><input type="number" id="set-scout" min="1" max="30" value="${st.scoutMin}"></div>
      <div class="set-row"><div class="s-label">结算日界线<small>已与加策刷新①统一：每日 ${st.addWin1 || '07:30'} 换日（不再单独设置）</small></div><span class="tag passive">统一时钟</span></div>
      ${state.rsip.clock ? `<div class="muted small" style="margin:6px 2px 0;line-height:1.7">旧口径兼容：升级前（凌晨 ${state.rsip.clock.legacyBoundary}:00 换日）的历史记录已按原日期锁定，未重排、未合并。</div>` : ''}
      <button class="btn block sm" data-action="settings-save" style="margin-top:10px">保存参数</button>
    </div></details>
    <details class="set-sec"><summary>${icon('book')} 数据与帮助</summary><div class="sec-body">
      <div class="set-row"><div class="s-label">更新日志<small>从 v0.01 到当前版本</small></div><button class="btn sm" data-action="changelog">查看</button></div>
      <div class="set-row"><div class="s-label">成就图鉴<small>查看已解锁 / 未解锁</small></div><button class="btn sm" data-action="ach-panel">查看</button></div>
      <div class="set-row"><div class="s-label">新手引导<small>重新查看协议问答引导</small></div><button class="btn sm" data-action="guide-reopen">查看</button></div>
      <div class="set-row"><div class="s-label">数据备份<small>导出/导入 JSON（含全部纪录）</small></div>
        <div class="btn-row"><button class="btn sm" data-action="export">导出</button><button class="btn sm" data-action="import">导入</button></div></div>
      <div class="set-row"><div class="s-label" style="color:var(--red)">全部重置<small>清空本设备与云端所有数据</small></div><button class="btn red sm" data-action="reset-all">重置</button></div>
    </div></details>
    <div class="muted small" style="text-align:center;margin:18px 0;line-height:1.8">
      ${APP_VERSION} · 开发预览版（PWA 形态，非正式发布版）<br>
      基于《如何提高自制力？》中的 CTDP / RSIP 方法构建 · 图标来自 Lucide（ISC）
    </div>`;
}

/* ───────── 弹窗 / 事件 ───────── */
let modalLocked = false;
function openModal(html, locked = false) { modalLocked = locked; $('#modal').innerHTML = html; $('#modal-mask').classList.add('show'); }
function closeModal() { modalLocked = false; $('#modal-mask').classList.remove('show'); }
$('#modal-mask').addEventListener('click', e => { if (e.target === e.currentTarget && !modalLocked) closeModal(); });

/* 调试入口：连点左上角 Logo 6 次（2.6 秒内） */
document.addEventListener('click', e => {
  if (e.target.closest('.logo')) registerLogoTap();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#flip')?.classList.contains('on')) closeFlip(); });

document.addEventListener('click', e => {
  const tabBtn = e.target.closest('nav button[data-tab]');
  if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action, id = el.dataset.id;
  const acts = {
    'goto-settings': () => switchTab('settings'),
    'goto-focus': () => switchTab('focus'),
    'goto-review': () => switchTab('review'),
    'close-modal': closeModal,
    'trigger-reserve': triggerReserve,
    'start-focus': () => startSession(id, 'focus'),
    'start-scout': () => startSession(id, 'scout'),
    'session-complete': completeSession,
    'scout-extend': extendScout,
    'scout-abandon': abandonScout,
    'scout-finish': () => { state.ctdp.session = null; toast('侦查完成，不影响链长'); touch(); },
    'precedent-lib': precedentLib,
    'focus-ruling': focusRuling,
    'rule-break': ruleBreak,
    'rule-allow': ruleAllowForm,
    'rule-allow-confirm': ruleAllowConfirm,
    'reserve-ruling': reserveRuling,
    'reserve-break': reserveBreak,
    'reserve-allow': reserveAllowForm,
    'reserve-allow-confirm': reserveAllowConfirm,
    'chain-form': () => chainForm(id),
    'chain-save': () => chainSave(id),
    'formation-form': () => formationForm(id),
    'formation-create': () => formationCreate(id),
    'formation-save': () => formationSave(id),
    'formation-delete': () => { const c = chainById(id); if (c) c.formation = null; closeModal(); toast('编制已解散'); touch(); },
    'chain-delete': () => {
      const c = chainById(id);
      openModal(`<h2>删除专注链</h2><div class="m-sub">「${esc(c?.name)}」的节点、判例、历史将全部删除，不可恢复。</div>
        <button class="btn red block" data-action="chain-delete-yes" data-id="${id}">确认删除</button>
        <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
    },
    'chain-delete-yes': () => {
      if (state.ctdp.session?.chainId === id) state.ctdp.session = null;
      state.ctdp.chains = state.ctdp.chains.filter(c => c.id !== id);
      closeModal(); touch();
    },
    'policy-form': () => policyForm(id),
    'policy-save': () => policySave(id),
    'policy-delete': () => {
      state.rsip.policies = state.rsip.policies.filter(p => p.id !== id);
      state.rsip.groups.forEach(g => g.memberIds = g.memberIds.filter(x => x !== id));
      closeModal(); touch();
    },
    'add-form': () => addForm(id),
    'add-confirm': addConfirm,
    'group-form': groupForm,
    'group-save': groupSave,
    'freeze-form': freezeForm,
    'freeze-confirm': freezeConfirm,
    'extinguish': () => manualExtinguish(id),
    'extinguish-confirm': () => {
      const names = [];
      extinguishNode(id, dayStr(), names);
      state.rsip.collapses.push({ date: dayStr(), names, count: names.length });
      shakeScreen(); vibrate();
      closeModal(); toast(`${names.length} 个节点已熄灭，退回国策库`); touch();
      showSuccess('国策失效', `${names.length} 个节点退回国策库 · 内化进度保留`, 'warn');
    },
    'upgrade': () => upgradeNode(id, parseInt(el.dataset.d)),
    'win-form': winForm,
    'win-confirm': winConfirm,
    'hint': () => showHint(id),
    'pf-icon': () => {
      const inp = $('#pf-icon'); if (!inp) return;
      inp.value = id;
      document.querySelectorAll('.emoji-b').forEach(b => b.classList.toggle('on', b.dataset.id === id));
    },
    'ach-panel': achPanel,
    'changelog': changelogPanel,
    'flip-open': openFlip,
    'flip-close': closeFlip,
    'dev-seed': devSeed,
    'dev-panel': () => { if (devOn) devPanel(); },    'dev-clear': devClear,
    'dev-ach': devUnlockAch,
    'dev-anim': () => { closeModal(); showSuccess('结算完成', '全员存活 · 判词已归档'); },
    'dev-shake': () => { shakeScreen(); vibrate(); toast('抖动预览'); },
    'dev-flip': () => {
      closeModal();
      state.ctdp.session = { chainId: state.ctdp.chains[0]?.id || uid(), startTs: Date.now() - 60e3, minutes: 6, kind: 'focus', task: '调试预览', branch: '突击' };
      openFlip();
    },
    'dev-settle': () => { closeModal(); switchTab('review'); },
    'pf-img-clear': () => {
      pfImgBuf = null;
      const inp = $('#pf-img'); if (inp) inp.value = '';
      const prev = $('#pf-img-prev'); if (prev) prev.innerHTML = '<span>96px</span>';
    },
    'collapse-ack': () => { closeModal(); showSuccess('判决生效', '崩塌已归档 · 内化进度保留', 'warn'); },
    'quick-panel': quickPanel,
    'pack-form': packForm,
    'pack-import': () => packImport(id),
    'guide-prev': () => { guidePage = Math.max(0, guidePage - 1); renderGuide(); },
    'guide-next': () => { guidePage = Math.min(GUIDE_PAGES.length - 1, guidePage + 1); renderGuide(); },
    'guide-done': closeGuide,
    'guide-skip': closeGuide,
    'guide-reopen': () => { localStorage.removeItem(LS_GUIDE); showGuide(); },
    'theme-set': () => { state.settings.theme = id; touch(); },
    'toggle-shake': () => { state.settings.shake = state.settings.shake === false ? true : false; touch(); },
    'toggle-vibrate': () => { state.settings.vibrate = !state.settings.vibrate; if (state.settings.vibrate) vibrate(); touch(); },
    'mark': () => {
      const pid = id, v = el.dataset.v;
      settleMarks[pid] = settleMarks[pid] === v ? undefined : v;
      render();
    },
    'settle-confirm': () => settleConfirm(el.dataset.date),
    'settle-apply': () => {
      const date = el.dataset.date;
      const units = settleableUnits(date).filter(u => !u.frozen);
      const results = {};
      for (const u of units) results[u.pid] = settleMarks[u.pid] || 'ok';
      closeModal();
      applySettlement(date, results);
      settleDate = null; settleMarks = {};
    },
    'sync-shortcut': async () => {
      if (!syncCfg.pat) { switchTab('settings'); toast('用「设备码登录」一次即可接入云同步'); return; }
      await pullRemote(false);
      if (syncStatus === 'ok') toast('✓ 已同步');
    },
    'sync-device': deviceLoginStart,
    'dev-open': () => { try { open('https://github.com/login/device', '_blank', 'noopener'); } catch (e) { location.href = 'https://github.com/login/device'; } },
    'dev-copy': devCopyCode,
    'dev-cancel': devCancel,
    'sync-onclick': oneClickConnect,
    'sync-paste': async () => {
      try {
        const txt = ((await navigator.clipboard.readText()) || '').trim();
        if (!patValid(txt)) { toast('剪贴板里没有 github_pat_ 令牌'); return; }
        const i = $('#set-pat1');
        if (i) {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          set.call(i, txt); i.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await oneClickConnect();
      } catch (e) {
        toast('无法读取剪贴板，请手动粘贴令牌');
      }
    },
    'sync-disconnect': syncDisconnect,
    'sync-save': async () => {
      syncCfg.owner = ($('#set-owner')?.value.trim()) || DATA_REPO.owner;
      syncCfg.repo = ($('#set-repo')?.value.trim()) || DATA_REPO.repo;
      syncCfg.pat = $('#set-pat').value.trim();
      syncCfg.sha = null;
      saveSyncCfg();
      if (!syncCfg.pat) { setSyncStatus('off'); toast('已清除令牌'); return; }
      toast('正在连接…');
      await pullRemote(false);
      if (syncStatus === 'ok') toast('✓ 同步已连接');
    },
    'sync-now': async () => {
      if (!syncCfg.pat) { toast('请先配置令牌'); return; }
      await pullRemote(false);
      if (syncStatus === 'ok') toast('✓ 同步完成');
    },
    'settings-save': () => {
      state.settings.focusMin = Math.max(5, parseInt($('#set-focus').value) || 60);
      state.settings.reserveMin = Math.max(1, parseInt($('#set-reserve').value) || 15);
      state.settings.scoutMin = Math.max(1, parseInt($('#set-scout').value) || 5);
      if ($('#set-daystart')) state.settings.dayStartHour = Math.min(6, Math.max(0, parseInt($('#set-daystart').value) || 4));
      if ($('#set-aw1')) state.settings.addWin1 = $('#set-aw1').value || '07:30';
      if ($('#set-aw2')) state.settings.addWin2 = $('#set-aw2').value || '';
      toast('参数已保存'); touch();
    },
    'ask-notify': async () => {
      if (!('Notification' in window)) { toast('此浏览器不支持通知'); return; }
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? '通知已开启' : '通知被拒绝'); render();
    },
    'export': () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const aEl = document.createElement('a');
      aEl.href = URL.createObjectURL(blob);
      aEl.download = `ctdp-backup-${dayStr()}.json`;
      aEl.click(); URL.revokeObjectURL(aEl.href);
    },
    'import': () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json';
      inp.onchange = () => {
        const f = inp.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const j = JSON.parse(rd.result);
            if (!j.ctdp || !j.rsip) throw new Error('格式不符');
            openModal(`<h2>导入确认</h2><div class="m-sub">将用备份（${esc(j.updatedAt || '')}）覆盖当前全部数据。</div>
              <button class="btn primary block" id="import-yes">确认导入</button>
              <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
            $('#import-yes').onclick = () => { state = j; closeModal(); touch(); toast('导入完成'); };
          } catch (err) { toast('导入失败：' + err.message); }
        };
        rd.readAsText(f);
      };
      inp.click();
    },
    'reset-all': () => {
      openModal(`<h2>全部重置</h2><div class="m-sub">专注链、判例、国策树、内化进度、历史——全部清空，并同步覆盖云端。此操作不可恢复，建议先导出备份。</div>
        <button class="btn red block" data-action="reset-yes">我确认要清空一切</button>
        <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
    },
    'reset-yes': () => { state = defaultState(); closeModal(); touch(); toast('已重置'); },
  };
  if (acts[a]) acts[a]();
});

document.addEventListener('change', e => {
  if (e.target.id === 'session-branch' && state.ctdp.session) {
    state.ctdp.session.branch = e.target.value; touch();
  }
  if (e.target.id === 'chart-chain') { chartSel = e.target.value; render(); }
  if (e.target.id === 'pf-img' && e.target.files && e.target.files[0]) {
    const f = e.target.files[0];
    if (f.size > 8 * 1024 * 1024) { toast('图片太大，换一张小的'); e.target.value = ''; return; }
    shrinkImage(f, url => {
      if (!url) { toast('图片读取失败'); return; }
      const cur = (pfImgBuf || '').length;
      const used = iconBytesUsed(editingPid) - cur;
      if (used + url.length > ICON_BUDGET) {
        toast(`图片总容量将超出 200KB（当前已用 ${Math.round(used / 1024)}KB），请先清理其他国策的图片`);
        return;
      }
      pfImgBuf = url;
      const prev = $('#pf-img-prev'); if (prev) prev.innerHTML = `<img src="${url}" alt="">`;
      toast('图片已压缩并载入（约 ' + Math.round(url.length / 1024) + 'KB，总占用 ' + Math.round((used + url.length) / 1024) + '/200KB）');
    });
  }
});

/* ───────── 秒级心跳 ───────── */
function tickUpdate() {
  const r = state.ctdp.reserve, s = state.ctdp.session;
  document.querySelectorAll('[data-countdown="reserve"]').forEach(el => {
    if (!r) return;
    const left = r.deadlineTs - Date.now();
    el.textContent = left <= 0 ? '00:00' : fmtClock(left);
  });
  document.querySelectorAll('[data-progress="reserve"]').forEach(el => {
    if (!r) return;
    el.style.width = Math.max(0, (r.deadlineTs - Date.now()) / (state.settings.reserveMin * 60e3) * 100) + '%';
  });
  document.querySelectorAll('[data-countdown="session"]').forEach(el => {
    if (!s) return;
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    el.textContent = left <= 0 ? '✓ 时间已满' : fmtClock(left);
  });
  document.querySelectorAll('[data-progress="session"]').forEach(el => {
    if (!s) return;
    const total = s.minutes * 60e3;
    el.style.width = Math.min(100, (Date.now() - s.startTs) / total * 100) + '%';
  });
}
let lastDay = dayStr();
setInterval(() => {
  tickUpdate();
  const r = state.ctdp.reserve;
  if (r && !r.expired && Date.now() >= r.deadlineTs) {
    r.expired = true; saveLocal();
    beep(4); notify('预约到期', '立即坐上神圣座位！否则进行下必为例判定');
    shakeScreen(); vibrate();
    render();
    if (!$('#modal-mask').classList.contains('show')) reserveRuling();
  }
  const s = state.ctdp.session;
  if (s && !s.doneNotified && Date.now() >= s.startTs + s.minutes * 60e3) {
    s.doneNotified = true; saveLocal();
    beep(2); notify('专注时间已满', s.kind === 'scout' ? '侦查完成！可打卡或延长' : '可以打卡铭刻节点了');
    render();
  }
  const d = dayStr();
  if (d !== lastDay) { lastDay = d; render(); }
}, 1000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { pullRemote(true); render(); }
});
window.addEventListener('online', () => pullRemote(true));

/* ───────── 启动 ───────── */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
setSyncStatus(syncCfg.pat ? 'busy' : 'off');
render();
pullRemote(true);
if (!localStorage.getItem(LS_GUIDE)) showGuide();