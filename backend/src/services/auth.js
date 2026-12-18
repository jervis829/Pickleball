'use strict';
const crypto = require('node:crypto');
const config = require('../config');
const { users } = require('../repositories/misc');
const { verifyPassword, signToken, verifyToken, verifyTokenAllowExpired } = require('../utils/crypto');
const { validate } = require('../utils/validate');
const { HttpError } = require('../utils/response');

const pwdVer = (u) => crypto.createHash('sha256').update(String((u && u.password_hash) || '')).digest('hex').slice(0, 12);

// 登录防爆破窗口：同账号 5 分钟内连续失败 >= 10 次触发限流
const LOGIN_FAIL_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_FAIL_MAX = 10;
const loginFailures = new Map();

function checkLoginRateLimit(username) {
  const key = String(username || '').toLowerCase();
  const now = Date.now();
  if (loginFailures.size > 500) {
    for (const [k, v] of loginFailures.entries()) {
      if (now - v.firstAt > LOGIN_FAIL_WINDOW_MS) loginFailures.delete(k);
    }
  }
  const rec = loginFailures.get(key);
  if (rec && now - rec.firstAt <= LOGIN_FAIL_WINDOW_MS && rec.count >= LOGIN_FAIL_MAX) {
    throw new HttpError(429, 'RATE_LIMITED', '连续登录失败次数过多，请 5 分钟后再试');
  }
}

function recordLoginFailure(username) {
  const key = String(username || '').toLowerCase();
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (!rec || now - rec.firstAt > LOGIN_FAIL_WINDOW_MS) {
    loginFailures.set(key, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

function clearLoginFailure(username) {
  loginFailures.delete(String(username || '').toLowerCase());
}

/** 首次启动建管理员；返回 null 表示已存在 */
function ensureAdmin() {
  if (users.count() === 0) return users.createAdmin();
  return null;
}

function login(body) {
  const saas = require('./saas');
  const v = validate(body, {
    username: { type: 'string', required: true, maxLength: 80 },
    password: { type: 'string', required: true, maxLength: 200 }
  });
  checkLoginRateLimit(v.username);
  const u = users.findByUsername(v.username);
  if (!u || !u.is_active || !verifyPassword(v.password, u.salt, u.password_hash)) {
    recordLoginFailure(v.username);
    throw new HttpError(401, 'INVALID_CREDENTIALS', '账号或密码错误');
  }
  clearLoginFailure(v.username);
  return {
    token: signToken({ sub: u.id, username: u.username, role: u.role, pwd_ver: pwdVer(u) }),
    user: users.public(u),
    entitlement: saas.getEntitlement(u.id),
    expires_in: config.jwtTtlSeconds,
    refresh_grace: config.jwtRefreshGraceSeconds
  };
}

function registerCoach(body) {
  const saas = require('./saas');
  const b = body && typeof body === 'object' ? body : {};
  const username = String(b.username || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new HttpError(422, 'INVALID_USERNAME', '用户名需为 3–32 位字母、数字、下划线、点或短横线');
  }
  const password = String(b.password || '');
  if (password.length < 10 || password.length > 200) {
    throw new HttpError(422, 'VALIDATION_ERROR', '登录密码长度需为 10–200 位');
  }
  const displayName = String(b.displayName || '').trim();
  if (!displayName || displayName.length > 60) {
    throw new HttpError(422, 'VALIDATION_ERROR', '请填写教练称呼或工作室名称（1–60字）');
  }
  if (b.agreedTerms !== true) {
    throw new HttpError(422, 'TERMS_REQUIRED', '请阅读并勾选同意《服务协议》和《隐私与学员数据保护条款》');
  }
  if (users.findByUsername(username)) {
    throw new HttpError(409, 'USERNAME_TAKEN', `该账号名已被注册：${username}`);
  }
  const phone = b.phone ? String(b.phone).trim().slice(0, 40) : '';
  const certification = b.certification ? String(b.certification).trim().slice(0, 80) : '';
  const homeCity = b.homeCity ? String(b.homeCity).trim().slice(0, 60) : '';
  const inviteCodeInput = b.inviteCode ? String(b.inviteCode).trim().toUpperCase() : '';
  const inviter = inviteCodeInput ? users.findByInviteCode(inviteCodeInput) : null;
  const trialDays = inviter ? saas.TRIAL_DAYS + 7 : saas.TRIAL_DAYS;
  const exp = new Date(Date.now() + trialDays * 86400000).toISOString();

  const u = users.createUser({
    username,
    password,
    role: 'coach',
    displayName,
    phone,
    certification,
    homeCity,
    brandTitle: displayName,
    planTier: 'trial',
    planExpiresAt: exp,
    studentQuota: saas.TRIAL_QUOTA,
    invitedByUserId: inviter ? inviter.id : null
  });
  let referralBonus = null;
  if (inviter) {
    referralBonus = saas.applyReferralBonus(inviter.id, u.id);
  }
  clearLoginFailure(u.username);
  return {
    token: signToken({ sub: u.id, username: u.username, role: u.role, pwd_ver: pwdVer(u) }),
    user: users.public(u),
    entitlement: saas.getEntitlement(u.id),
    referralApplied: Boolean(inviter),
    referralBonusDaysForInvitee: inviter ? 7 : 0,
    referralBonus,
    expires_in: config.jwtTtlSeconds,
    refresh_grace: config.jwtRefreshGraceSeconds
  };
}

async function exchangeWxCode(code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode || cleanCode.length > 200) {
    throw new HttpError(422, 'INVALID_WX_CODE', '缺少有效的微信登录凭证 code');
  }
  const appId = String(process.env.WX_APPID || '').trim();
  const appSecret = String(process.env.WX_SECRET || '').trim();
  if (appId && appSecret) {
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}&js_code=${encodeURIComponent(cleanCode)}&grant_type=authorization_code`;
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok || data.errcode || !data.openid) {
      throw new HttpError(401, 'WX_AUTH_FAILED', `微信登录凭证校验失败：${data.errmsg || data.errcode || '请重试'}`);
    }
    return { openid: String(data.openid), unionid: data.unionid ? String(data.unionid) : null, mockMode: false };
  }
  const allowDevMock = process.env.WX_ALLOW_DEV_MOCK === 'true' || process.env.NODE_ENV !== 'production';
  if (!allowDevMock) {
    throw new HttpError(503, 'WX_NOT_CONFIGURED', '服务端暂未配置微信小程序 WX_APPID / WX_SECRET');
  }
  const digest = crypto.createHash('sha256').update(`pkb-wx-dev:${cleanCode}`).digest('hex').slice(0, 20);
  return {
    openid: cleanCode.startsWith('mock_openid:') ? cleanCode.slice(12, 64) : `dev_wx_${digest}`,
    unionid: null,
    mockMode: true
  };
}

function issueSessionForUser(u, extra = {}) {
  const saas = require('./saas');
  return {
    token: signToken({ sub: u.id, username: u.username, role: u.role, pwd_ver: pwdVer(u) }),
    user: users.public(u),
    entitlement: saas.getEntitlement(u.id),
    expires_in: config.jwtTtlSeconds,
    refresh_grace: config.jwtRefreshGraceSeconds,
    ...extra
  };
}

async function wxLogin(body) {
  const saas = require('./saas');
  const b = body && typeof body === 'object' ? body : {};
  let wxIdentity = null;
  if (b.wxBindTicket) {
    const ticket = verifyToken(String(b.wxBindTicket));
    if (!ticket || ticket.kind !== 'wx_bind' || !ticket.openid) {
      throw new HttpError(401, 'WX_TICKET_EXPIRED', '微信绑定凭证已过期，请重新点击微信登录');
    }
    wxIdentity = { openid: ticket.openid, unionid: ticket.unionid || null, mockMode: false };
  } else {
    wxIdentity = await exchangeWxCode(b.code);
  }

  const existing = users.findByWxOpenid(wxIdentity.openid);
  if (existing) {
    if (!existing.is_active) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', '该微信绑定的账号已被停用，请联系管理员');
    }
    clearLoginFailure(existing.username);
    return issueSessionForUser(existing, { bound: true, mockMode: wxIdentity.mockMode });
  }

  const mode = String(b.mode || '').trim();
  if (mode === 'login_bind') {
    const loginRes = login({ username: b.username, password: b.password });
    users.bindWxOpenid(loginRes.user.id, wxIdentity.openid, wxIdentity.unionid);
    const updated = users.findById(loginRes.user.id);
    return issueSessionForUser(updated, { bound: true, newlyBound: true, mockMode: wxIdentity.mockMode });
  }

  if (mode === 'register_bind') {
    const regRes = registerCoach(b);
    users.bindWxOpenid(regRes.user.id, wxIdentity.openid, wxIdentity.unionid);
    const updated = users.findById(regRes.user.id);
    return issueSessionForUser(updated, {
      bound: true,
      newlyBound: true,
      referralApplied: regRes.referralApplied,
      referralBonusDaysForInvitee: regRes.referralBonusDaysForInvitee,
      mockMode: wxIdentity.mockMode
    });
  }

  if (mode === 'quick_trial') {
    if (b.agreedTerms !== true) {
      throw new HttpError(422, 'TERMS_REQUIRED', '请阅读并勾选同意《服务协议》和《隐私与学员数据保护条款》');
    }
    const randSuffix = crypto.randomBytes(4).toString('hex');
    const username = `wx_${randSuffix}`;
    const displayName = String(b.displayName || '').trim().slice(0, 60) || `微信教练_${randSuffix.slice(0, 4).toUpperCase()}`;
    const regRes = registerCoach({
      username,
      password: `Pkb!${crypto.randomBytes(10).toString('hex')}`,
      displayName,
      homeCity: b.homeCity || '',
      certification: b.certification || '',
      inviteCode: b.inviteCode || '',
      agreedTerms: true
    });
    users.bindWxOpenid(regRes.user.id, wxIdentity.openid, wxIdentity.unionid);
    const updated = users.findById(regRes.user.id);
    return issueSessionForUser(updated, {
      bound: true,
      newlyBound: true,
      quickTrial: true,
      referralApplied: regRes.referralApplied,
      referralBonusDaysForInvitee: regRes.referralBonusDaysForInvitee,
      mockMode: wxIdentity.mockMode
    });
  }

  return {
    bound: false,
    wxBindTicket: signToken({ kind: 'wx_bind', openid: wxIdentity.openid, unionid: wxIdentity.unionid }, 600),
    mockMode: wxIdentity.mockMode,
    trialDays: saas.TRIAL_DAYS,
    trialQuota: saas.TRIAL_QUOTA
  };
}

async function bindWx(ctx, body) {
  const b = body && typeof body === 'object' ? body : {};
  const wxIdentity = b.wxBindTicket
    ? (() => {
        const t = verifyToken(String(b.wxBindTicket));
        if (!t || t.kind !== 'wx_bind' || !t.openid) throw new HttpError(401, 'WX_TICKET_EXPIRED', '微信绑定凭证无效或已过期');
        return { openid: t.openid, unionid: t.unionid || null };
      })()
    : await exchangeWxCode(b.code);

  const conflict = users.findByWxOpenid(wxIdentity.openid);
  if (conflict && conflict.id !== ctx.user.sub) {
    throw new HttpError(409, 'WX_ALREADY_BOUND', '该微信已绑定其他教练账号，请先在原账号解绑');
  }
  const updated = users.bindWxOpenid(ctx.user.sub, wxIdentity.openid, wxIdentity.unionid);
  const saas = require('./saas');
  return { bound: true, user: users.public(updated), entitlement: saas.getEntitlement(ctx.user.sub) };
}

function unbindWx(ctx) {
  const updated = users.unbindWxOpenid(ctx.user.sub);
  const saas = require('./saas');
  return { bound: false, user: users.public(updated), entitlement: saas.getEntitlement(ctx.user.sub) };
}

function changePassword(ctx, body) {
  const v = validate(body, {
    old_password: { type: 'string', required: true, maxLength: 200 },
    new_password: { type: 'string', required: true, maxLength: 200 }
  });
  if (v.new_password.length < 10) {
    throw new HttpError(422, 'VALIDATION_ERROR', '新密码至少 10 位', [{ field: 'new_password', message: '长度不足' }]);
  }
  const u = users.findById(ctx.user.sub);
  if (!u || !verifyPassword(v.old_password, u.salt, u.password_hash)) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', '原密码不正确');
  }
  users.updatePassword(u.id, v.new_password);
  clearLoginFailure(u.username);
  return { changed: true, username: u.username };
}

/**
 * 静默续期：用当前令牌换一张新令牌（不要求重新输密码）。
 * - 签名必须有效；过期时间最多放宽 jwtRefreshGraceSeconds（默认 1 小时），
 *   所以合盖休眠后回来还能续上，但超过宽限期仍必须重新登录。
 * - 账号被停用 / 删除或改密后拒绝续期。
 * - 前端在页面可见、请求成功、以及「快到期的前 30 分钟」自动调用。
 */
function refresh(ctx) {
  const { tokenCandidates } = require('../middlewares/auth');
  let payload = null;
  for (const raw of tokenCandidates(ctx)) {
    const p = verifyTokenAllowExpired(raw, config.jwtRefreshGraceSeconds);
    if (p) { payload = p; break; }
  }
  if (!payload) throw new HttpError(401, 'REFRESH_EXPIRED', '登录已过期，请重新输入密码');
  const u = users.findById(payload.sub);
  if (!u || !u.is_active) throw new HttpError(401, 'ACCOUNT_DISABLED', '账号不可用，请重新登录');
  if (payload.pwd_ver && payload.pwd_ver !== pwdVer(u)) {
    throw new HttpError(401, 'TOKEN_REVOKED', '密码已变更，请重新登录');
  }
  return {
    token: signToken({ sub: u.id, username: u.username, role: u.role, pwd_ver: pwdVer(u) }),
    user: users.public(u),
    entitlement: require('./saas').getEntitlement(u.id),
    expires_in: config.jwtTtlSeconds,
    refreshed: true
  };
}

const me = (ctx) => {
  const saas = require('./saas');
  const u = users.findById(ctx.user.sub);
  return {
    user: u ? users.public(u) : { sub: ctx.user.sub, username: ctx.user.username, role: ctx.user.role },
    entitlement: saas.getEntitlement(ctx.user.sub),
    exp: ctx.user.exp
  };
};

module.exports = { ensureAdmin, login, registerCoach, wxLogin, bindWx, unbindWx, changePassword, refresh, me, _clearLoginFailures: () => loginFailures.clear() };
