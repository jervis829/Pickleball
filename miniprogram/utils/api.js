'use strict';

const DEFAULT_API_BASE = 'http://127.0.0.1:8787';
const KEY_BASE = 'pkb_api_base';
const KEY_TOKEN = 'pkb_token';
const KEY_USER = 'pkb_user';
const KEY_ENT = 'pkb_entitlement';

function getBaseUrl() {
  const custom = wx.getStorageSync(KEY_BASE);
  return String(custom || DEFAULT_API_BASE).replace(/\/+$/, '');
}

function setBaseUrl(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (clean) wx.setStorageSync(KEY_BASE, clean);
  else wx.removeStorageSync(KEY_BASE);
}

function getSession() {
  return {
    token: wx.getStorageSync(KEY_TOKEN) || '',
    user: wx.getStorageSync(KEY_USER) || null,
    entitlement: wx.getStorageSync(KEY_ENT) || null
  };
}

function saveSession(res) {
  if (!res || !res.token) return;
  wx.setStorageSync(KEY_TOKEN, res.token);
  if (res.user) wx.setStorageSync(KEY_USER, res.user);
  if (res.entitlement) wx.setStorageSync(KEY_ENT, res.entitlement);
  const app = getApp && getApp();
  if (app && app.globalData) {
    app.globalData.user = res.user || app.globalData.user;
    app.globalData.entitlement = res.entitlement || app.globalData.entitlement;
  }
}

function clearSession() {
  wx.removeStorageSync(KEY_TOKEN);
  wx.removeStorageSync(KEY_USER);
  wx.removeStorageSync(KEY_ENT);
  const app = getApp && getApp();
  if (app && app.globalData) {
    app.globalData.user = null;
    app.globalData.entitlement = null;
  }
}

function isAuthenticated() {
  return Boolean(wx.getStorageSync(KEY_TOKEN));
}

function request(method, path, data, opts = {}) {
  const url = `${getBaseUrl()}${path}`;
  const token = wx.getStorageSync(KEY_TOKEN) || '';
  const headers = { 'content-type': 'application/json' };
  if (token && !opts.public) headers.authorization = `Bearer ${token}`;

  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method,
      data: data === undefined ? undefined : data,
      header: headers,
      success(res) {
        const body = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body && body.data !== undefined ? body.data : body);
          return;
        }
        const msg = (body && (body.message || body.error)) || `请求失败 (${res.statusCode})`;
        const err = new Error(msg);
        err.status = res.statusCode;
        err.code = body && body.code;
        if (res.statusCode === 401 && !opts.public && !opts.noAuthRedirect) {
          tryRefreshOrRelogin(method, path, data, opts).then(resolve).catch(() => reject(err));
          return;
        }
        reject(err);
      },
      fail(e) {
        reject(new Error((e && e.errMsg) || '网络连接失败，请检查后端服务地址'));
      }
    });
  });
}

let refreshingPromise = null;
function tryRefreshOrRelogin(method, path, data, opts) {
  const token = wx.getStorageSync(KEY_TOKEN);
  if (!token || opts._retried) {
    clearSession();
    wx.reLaunch({ url: '/pages/login/login' });
    return Promise.reject(new Error('登录已过期，请重新登录'));
  }
  if (!refreshingPromise) {
    refreshingPromise = new Promise((resolve, reject) => {
      wx.request({
        url: `${getBaseUrl()}/api/v1/auth/refresh`,
        method: 'POST',
        header: { authorization: `Bearer ${token}` },
        success(res) {
          const body = res.data;
          if (res.statusCode === 200 && body && body.data && body.data.token) {
            saveSession(body.data);
            resolve(body.data);
          } else {
            clearSession();
            wx.reLaunch({ url: '/pages/login/login' });
            reject(new Error('登录已过期'));
          }
        },
        fail() {
          clearSession();
          wx.reLaunch({ url: '/pages/login/login' });
          reject(new Error('网络错误'));
        },
        complete() { refreshingPromise = null; }
      });
    });
  }
  return refreshingPromise.then(() => request(method, path, data, { ...opts, _retried: true }));
}

module.exports = {
  DEFAULT_API_BASE,
  getBaseUrl,
  setBaseUrl,
  getSession,
  saveSession,
  clearSession,
  isAuthenticated,
  request,

  /* ---------- 认证 ---------- */
  async login(username, password) {
    const res = await request('POST', '/api/v1/auth/login', { username, password }, { noAuthRedirect: true });
    saveSession(res);
    return res;
  },
  async registerCoach(payload) {
    const res = await request('POST', '/api/v1/auth/register', payload, { noAuthRedirect: true });
    saveSession(res);
    return res;
  },
  async wxLogin(payload) {
    const res = await request('POST', '/api/v1/auth/wx-login', payload, { public: true, noAuthRedirect: true });
    if (res && res.token) saveSession(res);
    return res;
  },
  bindWx(payload) {
    return request('POST', '/api/v1/auth/wx-bind', payload);
  },
  unbindWx() {
    return request('DELETE', '/api/v1/auth/wx-bind');
  },
  async refreshMe() {
    const res = await request('GET', '/api/v1/auth/me');
    if (res && res.user) wx.setStorageSync(KEY_USER, res.user);
    if (res && res.entitlement) wx.setStorageSync(KEY_ENT, res.entitlement);
    return res;
  },
  logout() {
    return request('POST', '/api/v1/auth/logout', {}, { noAuthRedirect: true })
      .catch(() => {})
      .finally(() => clearSession());
  },

  /* ---------- V3 课程 / 学员 / 体能 / 计划 ---------- */
  getCurriculumConfig() { return request('GET', '/api/v1/v3/curriculum/config'); },
  getFitnessBattery() { return request('GET', '/api/v1/v3/fitness/battery'); },
  listStudents() { return request('GET', '/api/v1/v3/students'); },
  createStudent(payload) { return request('POST', '/api/v1/v3/students', payload); },
  getStudentReport(id) { return request('GET', `/api/v1/v3/students/${encodeURIComponent(id)}`); },
  updateStudent(id, payload) { return request('PATCH', `/api/v1/v3/students/${encodeURIComponent(id)}`, payload); },
  deleteStudent(id) { return request('DELETE', `/api/v1/v3/students/${encodeURIComponent(id)}`); },
  updateStudentScores(id, scores, opts = {}) {
    return request('PUT', `/api/v1/v3/students/${encodeURIComponent(id)}/scores`, { scores, ...opts });
  },
  saveFitnessReport(id, payload) {
    return request('POST', `/api/v1/v3/students/${encodeURIComponent(id)}/fitness`, payload);
  },
  listPlans() { return request('GET', '/api/v1/v3/plans'); },
  createPlan(payload) { return request('POST', '/api/v1/v3/plans', payload); },
  getPlan(id) { return request('GET', `/api/v1/v3/plans/${encodeURIComponent(id)}`); },
  shiftPlanDates(id, payload) {
    return request('POST', `/api/v1/v3/plans/${encodeURIComponent(id)}/shift-dates`, payload);
  },
  getLessonDetail(planId, lessonId) {
    return request('GET', `/api/v1/v3/plans/${encodeURIComponent(planId)}/lessons/${encodeURIComponent(lessonId)}`);
  },
  completeLesson(planId, lessonId, payload) {
    return request('POST', `/api/v1/v3/plans/${encodeURIComponent(planId)}/lessons/${encodeURIComponent(lessonId)}/complete`, payload);
  },
  reopenLesson(planId, lessonId) {
    return request('POST', `/api/v1/v3/plans/${encodeURIComponent(planId)}/lessons/${encodeURIComponent(lessonId)}/reopen`, {});
  },

  /* ---------- SaaS 会员 / 品牌 / 分享 / 推广 / 线索 ---------- */
  saasMe(month) {
    const q = month ? `?month=${encodeURIComponent(month)}` : '';
    return request('GET', `/api/v1/saas/me${q}`);
  },
  updateProfile(payload) { return request('PATCH', '/api/v1/saas/profile', payload); },
  createOrder(planCode, paymentChannel = 'wechat_native') {
    return request('POST', '/api/v1/saas/orders', { planCode, paymentChannel });
  },
  redeemCode(code) { return request('POST', '/api/v1/saas/redeem', { code }); },
  getReferral() { return request('GET', '/api/v1/saas/referral'); },
  listLeads() { return request('GET', '/api/v1/saas/leads'); },
  updateLead(id, payload) { return request('PATCH', `/api/v1/saas/leads/${encodeURIComponent(id)}`, payload); },
  createShareLink(payload) { return request('POST', '/api/v1/saas/share-links', payload); },

  /* ---------- 公开免登录：推广名片 / 体验预约 / 报告分享 ---------- */
  getPublicCoachCard(coachRef) {
    return request('GET', `/api/v1/public/coaches/${encodeURIComponent(coachRef)}`, undefined, { public: true });
  },
  submitCoachLead(coachRef, payload) {
    return request('POST', `/api/v1/public/coaches/${encodeURIComponent(coachRef)}/leads`, payload, { public: true });
  },
  getPublicSharedReport(token) {
    return request('GET', `/api/v1/public/reports/${encodeURIComponent(token)}`, undefined, { public: true });
  }
};
