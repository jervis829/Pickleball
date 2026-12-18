/* ============================================================
   匹克球教学管理平台 · 前端数据访问层（API 层）
   - 唯一数据写入口：后端 SQLite 数据库（V3 多租户隔离 API）
   - localStorage 仅作离线缓存与降级，不再是数据源
   - 双写策略与静默续期：避免上课中途反复弹登录框
   - SaaS 支持：教练自助注册/登录/条款确认/个人品牌/会员权益/分享短链/运营后台
   ============================================================ */
(function () {
  'use strict';
  const BASE = '/api/v1';
  const TOKEN_KEY = 'pkb.token';
  const EXP_KEY = 'pkb.token.exp';
  const USER_KEY = 'pkb.user';
  const ENT_KEY = 'pkb.entitlement';

  const memStore = Object.create(null);
  const pickStorage = (name) => {
    try {
      const s = window[name];
      if (!s) return null;
      const probe = '__pkb_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch (_) { return null; }
  };
  const LS = pickStorage('localStorage');
  const SS = pickStorage('sessionStorage');
  const storeName = LS ? 'localStorage' : (SS ? 'sessionStorage' : 'memory');
  const store = {
    get(k) {
      try { if (LS) return LS.getItem(k); } catch (_) {}
      try { if (SS) return SS.getItem(k); } catch (_) {}
      return k in memStore ? memStore[k] : null;
    },
    set(k, v) {
      memStore[k] = String(v);
      try { if (LS) { LS.setItem(k, v); return; } } catch (_) {}
      try { if (SS) SS.setItem(k, v); } catch (_) {}
    },
    del(k) {
      delete memStore[k];
      try { if (LS) LS.removeItem(k); } catch (_) {}
      try { if (SS) SS.removeItem(k); } catch (_) {}
    }
  };

  function readJsonStore(k) {
    try { const raw = store.get(k); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
  }

  let token = store.get(TOKEN_KEY) || '';
  let tokenExp = Number(store.get(EXP_KEY)) || 0;
  let currentUser = readJsonStore(USER_KEY);
  let currentEntitlement = readJsonStore(ENT_KEY);
  let revision = null;
  let online = false;
  let lastSync = '';
  let lastError = '';
  let syncing = false, queued = false, queuedState = null, timer = null;
  let loginPromise = null;
  let refreshing = null;
  let sessionExpired = false;
  let autoPromptDisabled = false;
  const refreshMarginMs = 5 * 60 * 1000;
  const lapsedMs = () => (tokenExp ? tokenExp - Date.now() : 0);

  const time = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const day = () => new Date().toISOString().slice(0, 10);
  const status = () => ({ online, lastSync, lastError, revision, user: currentUser, entitlement: currentEntitlement });
  const emit = () => document.dispatchEvent(new CustomEvent('pkb:sync', { detail: status() }));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };

  function setSessionMeta(user, entitlement) {
    if (user !== undefined) {
      currentUser = user || null;
      if (user) store.set(USER_KEY, JSON.stringify(user)); else store.del(USER_KEY);
    }
    if (entitlement !== undefined) {
      currentEntitlement = entitlement || null;
      if (entitlement) store.set(ENT_KEY, JSON.stringify(entitlement)); else store.del(ENT_KEY);
    }
  }

  function setToken(t, expiresInSeconds, user, entitlement) {
    token = t || '';
    if (t) {
      store.set(TOKEN_KEY, t);
      if (expiresInSeconds) {
        tokenExp = Date.now() + Number(expiresInSeconds) * 1000;
        store.set(EXP_KEY, String(tokenExp));
      }
      if (user !== undefined || entitlement !== undefined) setSessionMeta(user, entitlement);
      sessionExpired = false;
    } else {
      tokenExp = 0;
      store.del(TOKEN_KEY);
      store.del(EXP_KEY);
      setSessionMeta(null, null);
    }
  }

  async function refreshToken() {
    if (!token) return false;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const r = await raw('/auth/refresh', { method: 'POST', body: '{}', skipAuthRetry: true });
        setToken(r.token, r.expires_in, r.user, r.entitlement);
        online = true; lastError = ''; sessionExpired = false; emit();
        return true;
      } catch (e) {
        if (e.status === 401) {
          sessionExpired = true;
          online = false;
          lastError = '登录已过期（数据仍在本机，重新登录后即可继续同步）';
          emit();
        }
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  function ensureFreshToken() {
    if (!token) return Promise.resolve(false);
    const left = lapsedMs();
    if (left > refreshMarginMs) return Promise.resolve(true);
    return refreshToken();
  }

  async function raw(path, opts) {
    const headers = Object.assign({ 'content-type': 'application/json' }, opts.headers || {});
    if (token && !opts.anonymous) {
      headers.authorization = 'Bearer ' + token;
      headers['x-pkb-auth'] = 'Bearer ' + token;
      headers['x-pkb-session'] = token;
    }
    let res;
    try { res = await fetch(BASE + path, Object.assign({ credentials: 'same-origin' }, opts, { headers })); }
    catch (_) {
      const e = new Error('无法连接数据服务，请先运行 npm start');
      e.offline = true; throw e;
    }
    let payload = null;
    try { payload = await res.json(); } catch (_) { /* 204 等无响应体 */ }
    if (!res.ok) {
      const e = new Error((payload && payload.error && payload.error.message) || ('HTTP ' + res.status));
      e.status = res.status;
      e.code = payload && payload.error && payload.error.code;
      e.payload = payload;
      throw e;
    }
    return payload && payload.data !== undefined ? payload.data : payload;
  }

  async function request(path, opts = {}, retried) {
    const interactive = opts.interactive === true;
    try { return await raw(path, opts); }
    catch (e) {
      if (e.status === 402 && typeof document !== 'undefined' && document.dispatchEvent) {
        document.dispatchEvent(new CustomEvent('pkb:quota-wall', { detail: { code: e.code, message: e.message } }));
      }
      if (e.status !== 401) throw e;
      if (path === '/auth/login' || path === '/auth/register' || path === '/auth/refresh') throw e;
      if (!retried) {
        const renewed = await refreshToken();
        if (renewed) return request(path, opts, true);
      }
      if (!retried && interactive && !autoPromptDisabled) {
        const ok = await promptLogin({ expired: Boolean(token) });
        if (ok) return request(path, Object.assign({}, opts, { interactive: true }), true);
      }
      e.sessionExpired = true;
      throw e;
    }
  }

  /* ---------- 登录 / 注册遮罩（支持独立教练注册与条款合规） ---------- */
  function promptLogin(info) {
    if (loginPromise) return loginPromise;
    const expired = Boolean(info && info.expired);
    let mode = (info && info.mode === 'register') ? 'register' : 'login';
    loginPromise = new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.id = 'pkbLogin';
      wrap.innerHTML =
        '<style>' +
        '#pkbLogin{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(5,6,7,.82);backdrop-filter:blur(6px);font-family:inherit;overflow-y:auto}' +
        '#pkbLogin .card{width:min(460px,95vw);background:#151619;border:1px solid rgba(255,255,255,.11);border-radius:14px;padding:24px;box-shadow:0 24px 70px rgba(0,0,0,.55);color:#F2F3F1;max-height:92vh;overflow-y:auto}' +
        '#pkbLogin .kicker{font:500 11px/1.4 "IBM Plex Mono",monospace;letter-spacing:.12em;color:#D8F35A;text-transform:uppercase}' +
        '#pkbLogin h2{font-size:19px;margin:8px 0 6px;font-weight:600}' +
        '#pkbLogin p.desc{font-size:12px;line-height:1.65;color:#9CA3A8;margin:0 0 14px}' +
        '#pkbLogin .mode-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#0B0C0D;padding:4px;border-radius:9px;margin-bottom:14px;border:1px solid rgba(255,255,255,.08)}' +
        '#pkbLogin .mode-tab{padding:8px 10px;border-radius:7px;font-size:12.5px;font-weight:600;border:none;background:transparent;color:#9CA3A8;cursor:pointer}' +
        '#pkbLogin .mode-tab.active{background:#D8F35A;color:#11130A}' +
        '#pkbLogin label{display:block;font-size:12px;color:#9CA3A8;margin-bottom:10px}' +
        '#pkbLogin input[type="text"],#pkbLogin input[type="password"],#pkbLogin input[type="tel"],#pkbLogin input:not([type]){display:block;width:100%;margin-top:5px;padding:9px 11px;background:#0B0C0D;border:1px solid rgba(255,255,255,.13);border-radius:8px;color:#F2F3F1;font-size:13.5px;outline:none;box-sizing:border-box}' +
        '#pkbLogin input:focus{border-color:#D8F35A}' +
        '#pkbLogin .row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
        '#pkbLogin .terms-box{background:#0B0C0D;border:1px solid rgba(255,255,255,.09);border-radius:8px;padding:10px 12px;margin:6px 0 10px;font-size:11.5px;color:#9CA3A8;line-height:1.55}' +
        '#pkbLogin .terms-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;color:#E5E7EB;cursor:pointer;margin-bottom:6px}' +
        '#pkbLogin .terms-check input{margin-top:3px;width:auto}' +
        '#pkbLogin .err{min-height:18px;font-size:12px;color:#E4786A;margin:4px 0 8px}' +
        '#pkbLogin .actions{display:flex;gap:8px;margin-top:6px}' +
        '#pkbLogin button.act{flex:1;padding:10px;border-radius:8px;font-size:13px;cursor:pointer;border:1px solid rgba(255,255,255,.13);background:transparent;color:#F2F3F1;min-height:42px;touch-action:manipulation}' +
        '#pkbLogin button.primary{background:#D8F35A;color:#11130A;border-color:#D8F35A;font-weight:600}' +
        '#pkbLogin .hint{margin-top:12px;font-size:11px;color:#6B7280;margin-bottom:0;line-height:1.6}' +
        '@media(max-width:520px){' +
          '#pkbLogin{padding:0;align-items:flex-end}' +
          '#pkbLogin .card{width:100%;max-width:100%;border-radius:16px 16px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));max-height:92dvh}' +
          '#pkbLogin .row2{grid-template-columns:1fr}' +
          '#pkbLogin input[type="text"],#pkbLogin input[type="password"],#pkbLogin input[type="tel"],#pkbLogin input:not([type]){font-size:16px;padding:11px 12px}' +
          '#pkbLogin .mode-tab{min-height:40px}' +
        '}' +
        '</style>' +
        '<form class="card" autocomplete="on">' +
        '<div class="kicker">PICKLEBALL COACH SAAS · MULTI-TENANT</div>' +
        '<h2 id="pkbLoginTitle">' + (expired ? '会话已过期，请重新登录' : (mode === 'register' ? '注册独立教练账号（赠14天专业试用）' : '登录教练工作台')) + '</h2>' +
        '<p class="desc" id="pkbLoginDesc">' + (expired
          ? '登录有效期已过，重新登录后自动恢复云端教学工作台与所有学员档案。'
          : '每位教练拥有完全隔离的独立学员库、跨场馆排课日历、个人品牌报告与专属课程大纲。') + '</p>' +
        '<div class="mode-tabs">' +
          '<button type="button" class="mode-tab' + (mode === 'login' ? ' active' : '') + '" data-mode="login">账号登录</button>' +
          '<button type="button" class="mode-tab' + (mode === 'register' ? ' active' : '') + '" data-mode="register">教练注册 · 14天试用</button>' +
        '</div>' +
        '<label>账号名<input name="username" value="' + (mode === 'login' ? '' : '') + '" placeholder="3–32位字母/数字/下划线，如 coach_lin" autocomplete="username"></label>' +
        '<label>密码<input name="password" type="password" autocomplete="current-password" placeholder="' + (mode === 'register' ? '请设置至少10位密码' : '请输入登录密码（管理员首登见 data/initial-admin.txt）') + '"></label>' +
        '<div id="pkbRegFields" style="display:' + (mode === 'register' ? 'block' : 'none') + '">' +
          '<div class="row2">' +
            '<label>教练称呼/工作室名称 *<input name="displayName" placeholder="如：林教练 · 网前实验室"></label>' +
            '<label>常驻城市<input name="homeCity" placeholder="如：上海 / 深圳"></label>' +
          '</div>' +
          '<div class="row2">' +
            '<label>联系手机号<input name="phone" type="tel" placeholder="选填，用于账号安全"></label>' +
            '<label>教练资质认证<input name="certification" placeholder="如：PPR / IPTPA 认证"></label>' +
          '</div>' +
          '<label>同行邀请码（选填，双方各赠 +7 天专业试用）<input name="inviteCode" placeholder="如：COACH888"></label>' +
          '<div class="terms-box">' +
            '<label class="terms-check"><input type="checkbox" name="agreedTerms"><span>我已阅读并同意《匹克球教练工作台服务协议》与《学员数据隐私保护条款》</span></label>' +
            '<details><summary style="cursor:pointer;color:#D8F35A">查看条款摘要（点击展开）</summary>' +
            '<div style="margin-top:6px">1) 您的学员档案、评估分数与教案严格按您的账号隔离存储；2) 6维体能与技术评估仅作教学辅助与成长对比，不构成医疗建议；3) 您可随时一键导出本人全部数据备份；4) 未成年学员信息请确保已获得监护人同意后再录入或分享。</div>' +
            '</details>' +
          '</div>' +
        '</div>' +
        '<div class="err"></div>' +
        '<div class="actions"><button type="button" class="act ghost">离线继续</button><button type="submit" class="act primary" id="pkbLoginSubmit">' + (mode === 'register' ? '立即注册并开启14天试用' : '登录并同步') + '</button></div>' +
        '<p class="hint">平台管理员首次启动密码见服务端 data/initial-admin.txt；独立教练请点上方「教练注册」免费开启 14 天专业版试用（最多 15 名学员）。</p>' +
        '</form>';
      document.body.appendChild(wrap);
      const form = wrap.querySelector('form');
      const err = wrap.querySelector('.err');
      const regBox = wrap.querySelector('#pkbRegFields');
      const titleEl = wrap.querySelector('#pkbLoginTitle');
      const submitEl = wrap.querySelector('#pkbLoginSubmit');
      const done = (v) => { wrap.remove(); loginPromise = null; resolve(v); };

      const applyMode = (nextMode) => {
        mode = nextMode;
        err.textContent = '';
        wrap.querySelectorAll('.mode-tab').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.mode === mode);
        });
        if (regBox) regBox.style.display = mode === 'register' ? 'block' : 'none';
        if (titleEl) titleEl.textContent = mode === 'register' ? '注册独立教练账号（赠14天专业试用）' : (expired ? '会话已过期，请重新登录' : '登录教练工作台');
        if (submitEl) submitEl.textContent = mode === 'register' ? '立即注册并开启14天试用' : '登录并同步';
        if (form.elements.password) {
          form.elements.password.placeholder = mode === 'register' ? '请设置至少10位密码' : '请输入登录密码';
          form.elements.password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
        }
      };
      wrap.querySelectorAll('.mode-tab').forEach(btn => {
        btn.addEventListener('click', () => applyMode(btn.dataset.mode));
      });

      wrap.querySelector('.ghost').addEventListener('click', () => {
        online = false; lastError = '未登录 · 离线模式';
        autoPromptDisabled = true;
        emit(); done(false);
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.textContent = '';
        const username = form.elements.username.value.trim();
        const password = form.elements.password.value;
        try {
          if (mode === 'register') {
            const displayName = (form.elements.displayName && form.elements.displayName.value || '').trim();
            const homeCity = (form.elements.homeCity && form.elements.homeCity.value || '').trim();
            const phone = (form.elements.phone && form.elements.phone.value || '').trim();
            const certification = (form.elements.certification && form.elements.certification.value || '').trim();
            const inviteCode = (form.elements.inviteCode && form.elements.inviteCode.value || '').trim().toUpperCase();
            const agreedTerms = Boolean(form.elements.agreedTerms && form.elements.agreedTerms.checked);
            const r = await request('/auth/register', {
              method: 'POST',
              body: JSON.stringify({ username, password, displayName, homeCity, phone, certification, inviteCode, agreedTerms }),
              anonymous: true, interactive: true
            }, true);
            setToken(r.token, r.expires_in, r.user, r.entitlement);
          } else {
            const r = await request('/auth/login', {
              method: 'POST', body: JSON.stringify({ username, password }), anonymous: true, interactive: true
            }, true);
            setToken(r.token, r.expires_in, r.user, r.entitlement);
          }
          online = true; lastError = ''; sessionExpired = false;
          autoPromptDisabled = false;
          emit(); done(true);
        } catch (ex) { err.textContent = ex.message || (mode === 'register' ? '注册失败' : '登录失败'); }
      });
      setTimeout(() => {
        const el = mode === 'register' ? form.elements.username : form.elements.password;
        if (el && el.focus) el.focus();
      }, 30);
    });
    return loginPromise;
  }

  /* ---------- 启动：拉取用户信息或兼容旧版 state ---------- */
  async function bootstrap() {
    try {
      await ensureFreshToken();
      if (!token) {
        const s = await request('/state');
        revision = s.revision; online = true; lastError = ''; emit();
        return s;
      }
      const meRes = await request('/auth/me');
      setSessionMeta(meRes.user, meRes.entitlement);
      if (meRes.user && meRes.user.role === 'admin') {
        const s = await request('/state');
        revision = s.revision;
        online = true; lastError = ''; emit();
        return s;
      }
      online = true; lastError = ''; emit();
      return { students: [], plans: [], sessions: [], assessments: [], user: meRes.user, entitlement: meRes.entitlement };
    } catch (e) {
      online = false; lastError = e.message; emit();
      return null;
    }
  }

  /* ---------- 写入：防抖 + 乐观锁（仅用于旧版 admin 兼容路径） ---------- */
  function snapshot(s) {
    return {
      students: s.students || [], plans: s.plans || [],
      sessions: s.sessions || [], assessments: s.assessments || [],
      demo: Boolean(s.demo), thresholds: s.thresholds || {},
      defaults: s.defaults || {}, prefs: s.prefs || {}, params: s.params || {}
    };
  }

  async function flush(s) {
    if (syncing) { queued = true; queuedState = s; return; }
    syncing = true;
    try {
      const r = await request('/state', {
        method: 'PUT', body: JSON.stringify({ state: snapshot(s), revision })
      });
      revision = r.revision;
      online = true; lastError = ''; lastSync = time(); emit();
    } catch (e) {
      if (e.status === 409) {
        online = false; lastError = '同步冲突，请刷新页面';
        toast('数据已在其他设备更新，请刷新页面后再编辑');
      } else {
        online = false; lastError = e.message;
      }
      emit();
    } finally {
      syncing = false;
      if (queued) { queued = false; const q = queuedState; queuedState = null; flush(q); }
    }
  }

  function scheduleSync(s) {
    if (!token && !online) return;
    clearTimeout(timer);
    timer = setTimeout(() => flush(s), 450);
  }

  /* ---------- 备份 / 账号 / SaaS / 运营后台 ---------- */
  function download(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function exportAll() {
    try {
      const d = await request('/export', { interactive: true });
      download('匹克球独立教练数据备份-' + day() + '.json', d);
      toast('已导出个人完整教学数据备份');
    } catch (e) {
      if (typeof window.exportData === 'function') { window.exportData(); toast('服务不可用，已导出本机缓存'); }
      else throw e;
    }
  }

  async function importAll(payload) {
    if (sessionUser && sessionUser.role !== 'admin') {
      const r = await request('/saas/import', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true });
      online = true; lastSync = time(); lastError = ''; emit();
      return r;
    }
    const r = await request('/import', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true });
    revision = r.revision; online = true; lastSync = time(); lastError = ''; emit();
    return r;
  }

  const changePassword = (old_password, new_password) =>
    request('/auth/change-password', {
      method: 'POST', body: JSON.stringify({ old_password, new_password }), interactive: true
    });

  const logout = () => {
    setToken(''); online = false; lastError = '已退出登录 · 离线模式'; emit();
    if (typeof window !== 'undefined' && window.location && /^https?:/.test(String(window.location.protocol || ''))) {
      try { fetch(BASE + '/auth/logout', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => {}); } catch (_) {}
    }
  };

  async function fetchMe() {
    const r = await request('/auth/me', { interactive: false });
    setSessionMeta(r.user, r.entitlement);
    online = true; lastError = ''; emit();
    return r;
  }

  const saas = {
    async me(interactiveOrOpts = false) {
      let interactive = false;
      let month = '';
      if (typeof interactiveOrOpts === 'object' && interactiveOrOpts) {
        interactive = Boolean(interactiveOrOpts.interactive);
        month = interactiveOrOpts.month ? String(interactiveOrOpts.month) : '';
      } else {
        interactive = Boolean(interactiveOrOpts);
      }
      const q = month ? `?month=${encodeURIComponent(month)}` : '';
      const r = await request('/saas/me' + q, { interactive });
      if (r && r.entitlement) setSessionMeta(r.entitlement.user, r.entitlement);
      emit();
      return r;
    },
    async updateProfile(payload) {
      const r = await request('/saas/profile', { method: 'PATCH', body: JSON.stringify(payload || {}), interactive: true });
      if (r && r.entitlement) setSessionMeta(r.entitlement.user, r.entitlement);
      emit();
      return r;
    },
    createOrder(payload) {
      return request('/saas/orders', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true });
    },
    async redeemCode(code) {
      const r = await request('/saas/redeem', { method: 'POST', body: JSON.stringify({ code }), interactive: true });
      if (r && r.entitlement) setSessionMeta(r.entitlement.user, r.entitlement);
      emit();
      return r;
    },
    importData(payload) {
      return request('/saas/import', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true });
    },
    referral() {
      return request('/saas/referral', { interactive: false });
    },
    listLeads() {
      return request('/saas/leads', { interactive: false });
    },
    updateLead(id, payload) {
      return request(`/saas/leads/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload || {}), interactive: true });
    },
    listShareLinks(studentId) {
      const q = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
      return request('/saas/share-links' + q, { interactive: false });
    },
    createShareLink(payload) {
      return request('/saas/share-links', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true });
    },
    revokeShareLink(tokenStr) {
      return request(`/saas/share-links/${encodeURIComponent(tokenStr)}`, { method: 'DELETE', interactive: true });
    }
  };

  const admin = {
    overview() { return request('/admin/overview', { interactive: true }); },
    createUser(payload) { return request('/admin/users', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true }); },
    updateUser(id, payload) { return request(`/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload || {}), interactive: true }); },
    markOrderPaid(id, payload) { return request(`/admin/orders/${encodeURIComponent(id)}/mark-paid`, { method: 'POST', body: JSON.stringify(payload || {}), interactive: true }); },
    createRedeemCodes(payload) { return request('/admin/redeem-codes', { method: 'POST', body: JSON.stringify(payload || {}), interactive: true }); }
  };

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') ensureFreshToken();
    });
  }
  const keepAlive = setInterval(() => {
    if (token) ensureFreshToken();
  }, 10 * 60 * 1000);
  if (keepAlive.unref) keepAlive.unref();

  const statusFull = () => Object.assign(status(), {
    authenticated: Boolean(token),
    sessionExpired,
    expiresAt: tokenExp || null,
    minutesLeft: tokenExp ? Math.max(0, Math.round((tokenExp - Date.now()) / 60000)) : null
  });

  window.PKB_API = {
    version: '3.1.0',
    bootstrap, scheduleSync, status: statusFull, exportAll, importAll,
    changePassword, logout, request, promptLogin, fetchMe,
    saas, admin,
    online: () => online,
    syncNow: (s) => flush(s),
    ensureFreshToken,
    refreshToken,
    sessionExpired: () => sessionExpired,
    storageMode: () => storeName,
    login: (info) => promptLogin(info || { expired: true }),
    register: () => promptLogin({ expired: false, mode: 'register' })
  };
})();
