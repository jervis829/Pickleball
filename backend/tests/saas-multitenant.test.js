'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP_DB = path.join(os.tmpdir(), `pkb-saas-test-${process.pid}.db`);
for (const ext of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(TMP_DB + ext); } catch (_) {}
}

process.env.DB_FILE = TMP_DB;
process.env.ADMIN_USER = 'platform_admin';
process.env.ADMIN_PASSWORD = 'admin-strong-password-99';
process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-xyz';
process.env.RATE_LIMIT_MAX = '100000';

const { migrate } = require('../src/db/migrate');
const { seed } = require('../../database/seeds/seed');
const { createServer } = require('../src/server');
const { run } = require('../src/db/connection');

migrate();
seed({ skipMigrate: true });

let server, base, adminToken, coachAToken, coachBToken, coachAId, coachBId;

async function req(method, urlPath, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(base + urlPath, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) {}
  return {
    status: res.status,
    headers: res.headers,
    text,
    payload: data,
    data: data && data.data !== undefined ? data.data : data
  };
}

test.before(async () => {
  server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  const login = await req('POST', '/api/v1/auth/login', {
    username: process.env.ADMIN_USER,
    password: process.env.ADMIN_PASSWORD
  });
  assert.equal(login.status, 200);
  adminToken = login.data.token;
});

test.after(async () => {
  await new Promise(r => server.close(r));
  for (const ext of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TMP_DB + ext); } catch (_) {}
  }
});

let stuAId, stuBId, planAId, shareTechToken, shareFitnessToken, orderId;

test('SAAS-01 教练自助注册：必须勾选条款，默认 14 天 15 学员试用，禁止重名', async () => {
  const bad = await req('POST', '/api/v1/auth/register', {
    username: 'coach_lin',
    password: 'StrongPassword123',
    displayName: '林教练',
    agreedTerms: false
  });
  assert.equal(bad.status, 422);

  const regA = await req('POST', '/api/v1/auth/register', {
    username: 'coach_lin',
    password: 'StrongPassword123',
    displayName: '林教练',
    homeCity: '上海',
    phone: '13800001111',
    certification: 'PPR 认证教练',
    agreedTerms: true
  });
  assert.equal(regA.status, 201);
  assert.equal(regA.data.user.role, 'coach');
  assert.equal(regA.data.entitlement.tier, 'trial');
  assert.equal(regA.data.entitlement.studentQuota, 15);
  assert.ok(regA.data.entitlement.daysLeft >= 13);
  coachAToken = regA.data.token;
  coachAId = regA.data.user.id;

  const dup = await req('POST', '/api/v1/auth/register', {
    username: 'coach_lin',
    password: 'StrongPassword123',
    displayName: '林教练重复',
    agreedTerms: true
  });
  assert.equal(dup.status, 409);

  const regB = await req('POST', '/api/v1/auth/register', {
    username: 'coach_wang',
    password: 'StrongPassword456',
    displayName: '王教练',
    agreedTerms: true
  });
  assert.equal(regB.status, 201);
  coachBToken = regB.data.token;
  coachBId = regB.data.user.id;
});

test('SAAS-02 教练多租户数据完全隔离 + 私有大纲互不污染 + 禁止越权访问管理员接口', async () => {
  // Coach A 建档（带隐私手机号与常约场馆）
  const cA = await req('POST', '/api/v1/v3/students', {
    name: '林教练学员A',
    gender: 'female',
    fitnessAgeGroup: 'a18',
    phone: '13911119999',
    venueName: '虹口匹克球馆',
    initialScores: { B01: 3, B02: 2 }
  }, coachAToken);
  assert.equal(cA.status, 201);
  stuAId = cA.data.student.id;

  // Coach A 录体能 + 建跨场馆计划 + 完课消课
  const fitA = await req('POST', `/api/v1/v3/students/${stuAId}/fitness`, {
    testDate: '2026-11-18',
    gender: 'female',
    ageGroup: 'a18',
    raw: {
      power: { value: 16 },
      reaction: { value: 4 },
      mobility: { value: 7.4 },
      balance: { value: 30 },
      flexibility: { bendLevel: 4, shoulderLevel: 3 },
      endurance: { value: 18 }
    }
  }, coachAToken);
  assert.equal(fitA.status, 201);

  const pA = await req('POST', '/api/v1/v3/plans', {
    name: '跨场馆双人班',
    venueName: '虹口匹克球馆',
    venueAddress: '虹口路100号',
    studentIds: [stuAId],
    totalLessons: 4,
    defaultMinutes: 60,
    startDate: new Date().toISOString().slice(0, 10)
  }, coachAToken);
  assert.equal(pA.status, 201);
  planAId = pA.data.id;
  const firstLessonId = pA.data.lessons[0].id;
  const secondLessonId = pA.data.lessons[1].id;

  // 第 2 节课换去不同场馆
  const patchLes = await req('PATCH', `/api/v1/v3/plans/${planAId}/lessons/${secondLessonId}`, {
    venueName: '世纪公园球场'
  }, coachAToken);
  assert.equal(patchLes.status, 200);

  // 完成第 1 节课
  const done1 = await req('POST', `/api/v1/v3/plans/${planAId}/lessons/${firstLessonId}/complete`, {
    completedDate: new Date().toISOString().slice(0, 10),
    studentReviews: [{ studentId: stuAId, attend: 'present', score: 4, feedback: '击球点更稳' }]
  }, coachAToken);
  assert.equal(done1.status, 200);

  // Coach A 修改自己的私有大纲：新增赛道/模块
  const cfgRes = await req('GET', '/api/v1/v3/curriculum/config', undefined, coachAToken);
  const customCfg = JSON.parse(JSON.stringify(cfgRes.data));
  customCfg.modules.push({
    code: 'X99', seq: 99, track: 'advanced', categoryId: 'C1',
    title: '林教练私教特训接发球', difficulty: 4, kp: ['接发压深线'],
    plan60: { goal: '私有大纲测试', warmupFocus: '热身', explainFocus: '微讲', drills: ['练习 {balls}'], play: '实战', hw: '作业' }
  });
  const saveCfg = await req('PUT', '/api/v1/v3/curriculum/config', customCfg, coachAToken);
  assert.equal(saveCfg.status, 200);
  assert.equal(saveCfg.data.scope, 'tenant');
  assert.equal(saveCfg.data.config.modules.length, 35);

  // Coach B 只能看到自己的空学员列表和默认 34 模块大纲
  const listB = await req('GET', '/api/v1/v3/students', undefined, coachBToken);
  assert.equal(listB.status, 200);
  assert.equal(listB.data.items.length, 0);

  const cfgB = await req('GET', '/api/v1/v3/curriculum/config', undefined, coachBToken);
  assert.equal(cfgB.status, 200);
  assert.equal(cfgB.data.modules.length, 34);

  // Coach B 越权读取/修改/删除 Coach A 的学员与计划应被拒绝 (403)
  assert.equal((await req('GET', `/api/v1/v3/students/${stuAId}`, undefined, coachBToken)).status, 403);
  assert.equal((await req('DELETE', `/api/v1/v3/students/${stuAId}`, undefined, coachBToken)).status, 403);
  assert.equal((await req('GET', `/api/v1/v3/plans/${planAId}`, undefined, coachBToken)).status, 403);
  assert.equal((await req('DELETE', `/api/v1/v3/plans/${planAId}`, undefined, coachBToken)).status, 403);

  // Coach B 禁止访问管理员路由
  assert.equal((await req('GET', '/api/v1/state', undefined, coachBToken)).status, 403);
  assert.equal((await req('GET', '/api/v1/students', undefined, coachBToken)).status, 403);
  assert.equal((await req('GET', '/api/v1/admin/overview', undefined, coachBToken)).status, 403);

  // Coach B 建档一名自己的学员，验证 /api/v1/export 严格隔离
  const cB = await req('POST', '/api/v1/v3/students', { name: '王教练学员B', gender: 'male' }, coachBToken);
  assert.equal(cB.status, 201);
  stuBId = cB.data.student.id;

  const expA = await req('GET', '/api/v1/export', undefined, coachAToken);
  assert.equal(expA.status, 200);
  assert.deepEqual(expA.data.students.map(s => s.id), [stuAId]);
});

test('SAAS-03 个人品牌名片 + 本月跨场馆授课统计 + 微信免登录脱敏只读分享短链', async () => {
  const prof = await req('PATCH', '/api/v1/saas/profile', {
    displayName: '林教练 · Ace',
    brandTitle: 'ACE 匹克球学院',
    certification: 'IPTPA Level II',
    wechatId: 'AcePickle_Coach',
    homeCity: '上海',
    brandFooter: '每周六虹口馆公开体验课'
  }, coachAToken);
  assert.equal(prof.status, 200);
  assert.equal(prof.data.entitlement.user.wechatId, 'AcePickle_Coach');
  assert.ok(prof.data.venueStats.some(v => v.venueName === '虹口匹克球馆' && Number(v.completedLessons) >= 1));
  assert.ok(prof.data.venueStats.some(v => v.venueName === '世纪公园球场'));

  // 生成技术 & 体能只读分享短链
  const sTech = await req('POST', '/api/v1/saas/share-links', {
    studentId: stuAId, reportType: 'tech', expiresDays: 30
  }, coachAToken);
  assert.equal(sTech.status, 201);
  shareTechToken = sTech.data.token;

  const sFit = await req('POST', '/api/v1/saas/share-links', {
    studentId: stuAId, reportType: 'fitness', expiresDays: 30
  }, coachAToken);
  assert.equal(sFit.status, 201);
  shareFitnessToken = sFit.data.token;

  // 匿名访问 JSON：必须包含教练品牌名片，且严格脱敏学员手机号
  const pubJson = await req('GET', `/api/v1/public/reports/${shareTechToken}`);
  assert.equal(pubJson.status, 200);
  assert.equal(pubJson.data.student.name, '林教练学员A');
  assert.equal(pubJson.data.student.phone, undefined);
  assert.equal(pubJson.data.coachBrand.wechatId, 'AcePickle_Coach');
  assert.equal(pubJson.data.coachBrand.brandTitle, 'ACE 匹克球学院');

  // 匿名访问独立微信分享 HTML（技术 & 体能）：含 SVG 雷达 + 教练名片，绝不含学员手机号
  const pubHtmlTech = await req('GET', `/s/${shareTechToken}`);
  assert.equal(pubHtmlTech.status, 200);
  assert.match(pubHtmlTech.text, /ACE 匹克球学院/);
  assert.match(pubHtmlTech.text, /AcePickle_Coach/);
  assert.match(pubHtmlTech.text, /<svg /);
  assert.equal(pubHtmlTech.text.includes('13911119999'), false);

  const pubHtmlFit = await req('GET', `/s/${shareFitnessToken}`);
  assert.equal(pubHtmlFit.status, 200);
  assert.match(pubHtmlFit.text, /6 维零道具体能/);
  assert.match(pubHtmlFit.text, /<svg /);

  // Coach B 不可撤销 Coach A 的分享短链
  assert.equal((await req('DELETE', `/api/v1/saas/share-links/${shareTechToken}`, undefined, coachBToken)).status, 403);

  // Coach A 撤销后访问返回 404 友好 HTML 页面
  assert.equal((await req('DELETE', `/api/v1/saas/share-links/${shareTechToken}`, undefined, coachAToken)).status, 200);
  const revokedHtml = await req('GET', `/s/${shareTechToken}`);
  assert.equal(revokedHtml.status, 404);
  assert.match(revokedHtml.headers.get('content-type') || '', /text\/html/);
  assert.match(revokedHtml.text, /报告分享链接不可用/);
  const revokedJson = await req('GET', `/api/v1/public/reports/${shareTechToken}`);
  assert.equal(revokedJson.status, 404);
});

test('SAAS-04 学员名额上限与到期只读保护（返回 402 而非 401，允许查看和导出历史数据）', async () => {
  // 把 Coach B 名额设为 1（已有 1 名学员），再新建第 2 名学员应返回 402 QUOTA_EXCEEDED
  const capRes = await req('PATCH', `/api/v1/admin/users/${coachBId}`, { studentQuota: 1 }, adminToken);
  assert.equal(capRes.status, 200);

  const overQuota = await req('POST', '/api/v1/v3/students', { name: '超额学员', gender: 'male' }, coachBToken);
  assert.equal(overQuota.status, 402);
  assert.equal(overQuota.payload.error.code, 'QUOTA_EXCEEDED');

  // 模拟 Coach B 试用期已过期
  run(`UPDATE users SET plan_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`, [coachBId]);

  const expWrite = await req('POST', '/api/v1/v3/students', { name: '到期新增失败', gender: 'male' }, coachBToken);
  assert.equal(expWrite.status, 402);
  assert.equal(expWrite.payload.error.code, 'SUBSCRIPTION_EXPIRED');

  // 到期后依然可以查看名下历史学员并导出备份
  const expRead = await req('GET', `/api/v1/v3/students/${stuBId}`, undefined, coachBToken);
  assert.equal(expRead.status, 200);
  const expExport = await req('GET', '/api/v1/export', undefined, coachBToken);
  assert.equal(expExport.status, 200);
});

test('SAAS-05 订阅下单 + HMAC 支付网关回调幂等开通 + 管理员批量兑换码与运营后台', async () => {
  // Coach B 创建 pro_monthly 订单
  const ordRes = await req('POST', '/api/v1/saas/orders', {
    planCode: 'pro_monthly', paymentChannel: 'wechat_native'
  }, coachBToken);
  assert.equal(ordRes.status, 201);
  orderId = ordRes.data.order.id;
  const amt = ordRes.data.order.amountCents;

  // 错误签名回调必须被拒绝 (401)
  const badHook = await fetch(base + '/api/v1/public/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-payment-signature': 'invalid-sig' },
    body: JSON.stringify({ orderId, amountCents: amt, externalTradeNo: 'WX123' })
  });
  assert.equal(badHook.status, 401);

  // 正确 HMAC-SHA256 签名回调 -> 开通 pro_monthly (200 名额) 且幂等
  const sig = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
    .update(`${orderId}:${amt}:WX-OK-001`)
    .digest('hex');

  const okHook1 = await fetch(base + '/api/v1/public/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-payment-signature': sig },
    body: JSON.stringify({ orderId, amountCents: amt, externalTradeNo: 'WX-OK-001' })
  });
  assert.equal(okHook1.status, 200);
  const okBody1 = await okHook1.json();
  assert.equal(okBody1.data.entitlement.tier, 'pro');
  assert.equal(okBody1.data.entitlement.studentQuota, 200);
  assert.equal(okBody1.data.idempotent, false);

  const okHook2 = await fetch(base + '/api/v1/public/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-payment-signature': sig },
    body: JSON.stringify({ orderId, amountCents: amt, externalTradeNo: 'WX-OK-001' })
  });
  assert.equal(okHook2.status, 200);
  const okBody2 = await okHook2.json();
  assert.equal(okBody2.data.idempotent, true);

  // 解封后 Coach B 可正常建新学员
  const afterPro = await req('POST', '/api/v1/v3/students', { name: '开通专业版后学员2', gender: 'female' }, coachBToken);
  assert.equal(afterPro.status, 201);

  // 管理员批量生成兑换码 & Coach A 兑换 & 不可重复兑换
  const gen = await req('POST', '/api/v1/admin/redeem-codes', {
    planCode: 'pro_yearly', count: 2, maxUses: 5
  }, adminToken);
  assert.equal(gen.status, 201);
  const code = gen.data.items[0].code;

  const red1 = await req('POST', '/api/v1/saas/redeem', { code }, coachAToken);
  assert.equal(red1.status, 200);
  assert.equal(red1.data.entitlement.tier, 'pro');
  assert.equal(red1.data.entitlement.studentQuota, 200);

  const redDup = await req('POST', '/api/v1/saas/redeem', { code }, coachAToken);
  assert.equal(redDup.status, 409);

  // 管理员运营总览
  const ov = await req('GET', '/api/v1/admin/overview', undefined, adminToken);
  assert.equal(ov.status, 200);
  assert.ok(ov.data.metrics.totalCoaches >= 2);
  assert.ok(ov.data.metrics.totalRevenueCents >= amt);
});
