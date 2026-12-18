'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP_DB = path.join(os.tmpdir(), `pkb-ux2-test-${process.pid}.db`);
for (const ext of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(TMP_DB + ext); } catch (_) {}
}

process.env.DB_FILE = TMP_DB;
process.env.ADMIN_USER = 'platform_admin_ux2';
process.env.ADMIN_PASSWORD = 'admin-strong-password-88';
process.env.RATE_LIMIT_MAX = '100000';
process.env.WX_ALLOW_DEV_MOCK = 'true';

const { migrate } = require('../src/db/migrate');
const { seed } = require('../../database/seeds/seed');
const { createServer } = require('../src/server');
const { run } = require('../src/db/connection');
const reportPdf = require('../../frontend/report-pdf');
const webQr = require('../../frontend/qr');
const mpQr = require('../../miniprogram/utils/qr');

migrate();
seed({ skipMigrate: true });

let server, base;
let coachAToken, coachAId, coachAInvite;
let coachBToken, coachBId;
let coachWxToken;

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
});

test.after(async () => {
  await new Promise(r => server.close(r));
  for (const ext of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TMP_DB + ext); } catch (_) {}
  }
});

test('UX-01 同行邀请码裂变：邀请人与受邀人双向获赠 +7 天试用权益与防重复', async () => {
  const regA = await req('POST', '/api/v1/auth/register', {
    username: 'coach_alpha',
    password: 'StrongPassword123',
    displayName: '林阿尔法教练',
    homeCity: '上海',
    wechatId: 'AlphaWechat',
    agreedTerms: true
  });
  assert.equal(regA.status, 201);
  coachAToken = regA.data.token;
  coachAId = regA.data.user.id;
  coachAInvite = regA.data.user.inviteCode;
  assert.ok(coachAInvite && coachAInvite.length >= 6);
  const daysABefore = regA.data.entitlement.daysLeft;

  const regB = await req('POST', '/api/v1/auth/register', {
    username: 'coach_beta',
    password: 'StrongPassword456',
    displayName: '王贝塔教练',
    inviteCode: coachAInvite,
    agreedTerms: true
  });
  assert.equal(regB.status, 201);
  coachBToken = regB.data.token;
  coachBId = regB.data.user.id;
  assert.equal(regB.data.referralApplied, true);
  assert.equal(regB.data.referralBonusDaysForInvitee, 7);
  assert.ok(regB.data.entitlement.daysLeft >= 20); // 14 + 7 天

  const refA = await req('GET', '/api/v1/saas/referral', undefined, coachAToken);
  assert.equal(refA.status, 200);
  assert.equal(refA.data.invitedCount, 1);
  assert.equal(refA.data.bonusDaysEarned, 7);

  const meA = await req('GET', '/api/v1/saas/me', undefined, coachAToken);
  assert.ok(meA.data.entitlement.daysLeft >= daysABefore + 6);
});

test('UX-02 微信小程序 wxLogin 未绑定 ticket / 极速开户 / 绑定已有账号与解绑隔离', async () => {
  const step1 = await req('POST', '/api/v1/auth/wx-login', { code: 'mock_code_wx_001' });
  assert.equal(step1.status, 200);
  assert.equal(step1.data.bound, false);
  assert.ok(step1.data.wxBindTicket);

  // 未绑定 ticket 绝不能当作业务 API 的 Bearer token（jwtAuth 要求 payload.sub）
  const probe = await req('GET', '/api/v1/v3/students', undefined, step1.data.wxBindTicket);
  assert.equal(probe.status, 401);

  // 用 ticket 选择 quick_trial 极速开户
  const qt = await req('POST', '/api/v1/auth/wx-login', {
    wxBindTicket: step1.data.wxBindTicket,
    mode: 'quick_trial',
    displayName: '小程序测试教练',
    inviteCode: coachAInvite,
    agreedTerms: true
  });
  assert.equal(qt.status, 200);
  assert.equal(qt.data.bound, true);
  assert.equal(qt.data.quickTrial, true);
  assert.ok(qt.data.token);
  coachWxToken = qt.data.token;

  // 同一微信 code 再次登录应直接免密进入
  const relogin = await req('POST', '/api/v1/auth/wx-login', { code: 'mock_code_wx_001' });
  assert.equal(relogin.status, 200);
  assert.equal(relogin.data.bound, true);
  assert.equal(relogin.data.user.id, qt.data.user.id);

  // Coach B 不能绑定已被占用的 mock_code_wx_001
  const conflict = await req('POST', '/api/v1/auth/wx-bind', { code: 'mock_code_wx_001' }, coachBToken);
  assert.equal(conflict.status, 409);

  // 极速开户教练解绑后，Coach B 才能绑定该微信
  const unbind = await req('DELETE', '/api/v1/auth/wx-bind', undefined, coachWxToken);
  assert.equal(unbind.status, 200);
  assert.equal(unbind.data.bound, false);

  const bindB = await req('POST', '/api/v1/auth/wx-bind', { code: 'mock_code_wx_001' }, coachBToken);
  assert.equal(bindB.status, 200);
  assert.equal(bindB.data.bound, true);
});

let leadId;
test('UX-03 公开教练名片与约课线索 Inbox：免登录提交 + 多租户隔离 + 一键转正', async () => {
  await req('PATCH', '/api/v1/saas/profile', {
    brandTitle: 'ACE 匹克球学院',
    promoHeadline: '零基础3节课快乐上场 · 3.5进阶战术专项',
    promoVenues: '虹口匹克球馆 / 世纪公园'
  }, coachAToken);

  const cardJson = await req('GET', `/api/v1/public/coaches/${encodeURIComponent(coachAInvite)}`);
  assert.equal(cardJson.status, 200);
  assert.equal(cardJson.data.brandTitle, 'ACE 匹克球学院');
  assert.match(cardJson.data.promoHeadline, /零基础3节课/);

  const cardHtml = await req('GET', `/c/${encodeURIComponent(coachAInvite)}`);
  assert.equal(cardHtml.status, 200);
  assert.match(cardHtml.text, /ACE 匹克球学院/);
  assert.match(cardHtml.text, /leadForm/);

  const leadRes = await req('POST', `/api/v1/public/coaches/${encodeURIComponent(coachAInvite)}/leads`, {
    name: '陈新球友',
    contact: '13911112222',
    interestType: 'trial',
    racketBg: '羽毛球2年',
    note: '周六上午方便',
    source: 'mp_promo'
  });
  assert.equal(leadRes.status, 201);
  leadId = leadRes.data.id;

  // Coach B 看不到也不能操作 Coach A 的线索
  const bLeads = await req('GET', '/api/v1/saas/leads', undefined, coachBToken);
  assert.equal(bLeads.data.items.length, 0);
  const bHack = await req('PATCH', `/api/v1/saas/leads/${leadId}`, { status: 'contacted' }, coachBToken);
  assert.equal(bHack.status, 403);

  // Coach A 查看线索并一键转为在训学员
  const aLeads = await req('GET', '/api/v1/saas/leads', undefined, coachAToken);
  assert.equal(aLeads.data.items.length, 1);
  const conv = await req('PATCH', `/api/v1/saas/leads/${leadId}`, { action: 'convert' }, coachAToken);
  assert.equal(conv.status, 200);
  assert.ok(conv.data.convertedStudentId);

  // 幂等再转不会重复建档
  const conv2 = await req('PATCH', `/api/v1/saas/leads/${leadId}`, { action: 'convert' }, coachAToken);
  assert.equal(conv2.status, 200);
  assert.equal(conv2.data.alreadyConverted, true);
});

let stu1Id, stu2Id, planId, lesson1Id, lesson2Id, lessonShareToken;
test('UX-04/05/06 自定义排课 + 整批顺延 + 小班轮转 + 缺席不扣课时 + 无损解锁重评 + 单课成长小报', async () => {
  const s1 = await req('POST', '/api/v1/v3/students', { name: '张三丰', gender: 'male', fitnessAgeGroup: 'a35', venueName: '虹口匹克球馆' }, coachAToken);
  const s2 = await req('POST', '/api/v1/v3/students', { name: '李四月', gender: 'female', fitnessAgeGroup: 'a18', venueName: '虹口匹克球馆' }, coachAToken);
  stu1Id = s1.data.student.id;
  stu2Id = s2.data.student.id;

  // 自定义模块、每 2 天一练、19:30 上课
  const pl = await req('POST', '/api/v1/v3/plans', {
    studentIds: [stu1Id, stu2Id],
    name: '双人精进2天一练',
    venueName: '虹口匹克球馆',
    totalLessons: 3,
    defaultMinutes: 60,
    intervalDays: 2,
    startTime: '19:30',
    startDate: '2026-11-10',
    trackMode: 'custom',
    customCodes: ['B01', 'B02', 'A01']
  }, coachAToken);
  assert.equal(pl.status, 201);
  planId = pl.data.id;
  assert.equal(pl.data.intervalDays, 2);
  assert.equal(pl.data.defaultStartTime, '19:30');
  assert.equal(pl.data.lessons[0].plannedDate, '2026-11-10');
  assert.equal(pl.data.lessons[1].plannedDate, '2026-11-12');
  assert.equal(pl.data.lessons[2].plannedDate, '2026-11-14');
  lesson1Id = pl.data.lessons[0].id;
  lesson2Id = pl.data.lessons[1].id;

  // 验证 2 人小班教案含轮转组织与通用提示（不误写到 safetyAlerts）
  const d1 = await req('GET', `/api/v1/v3/plans/${planId}/lessons/${lesson1Id}`, undefined, coachAToken);
  assert.equal(d1.status, 200);
  assert.ok(d1.data.planContent.rotationPlan);
  assert.match(d1.data.planContent.rotationPlan, /同伴小班轮转/);
  assert.ok(d1.data.planContent.generalSafetyTip);

  // 第 1 节结课：张三丰出勤升为 4 分，李四月缺席（传入 rpe: 8 应被强制置空且不扣课时）
  const comp = await req('POST', `/api/v1/v3/plans/${planId}/lessons/${lesson1Id}/complete`, {
    completedDate: '2026-11-10',
    coachNote: '底线稳定性有进步',
    studentReviews: [
      { studentId: stu1Id, attend: 'present', score: 4, rpe: 6, feedback: '击球节奏稳定', homework: '对墙 50 次' },
      { studentId: stu2Id, attend: 'absent', rpe: 8, feedback: '临时出差请假' }
    ]
  }, coachAToken);
  assert.equal(comp.status, 200);
  const absRev = comp.data.plan.lessons[0].reviews.find(r => r.studentId === stu2Id);
  assert.equal(absRev.rpe, null);

  // 检查个人真实消课次数：张三丰 1 节，李四月 0 节
  const plAfter = await req('GET', `/api/v1/v3/plans/${planId}`, undefined, coachAToken);
  const st1Meta = plAfter.data.students.find(x => x.id === stu1Id);
  const st2Meta = plAfter.data.students.find(x => x.id === stu2Id);
  assert.equal(st1Meta.usedLessonsInPlan, 1);
  assert.equal(st2Meta.usedLessonsInPlan, 0);

  // 整批顺延（从第 2 节起顺延 5 天，第 1 节已完课日期不改变）
  const shiftRes = await req('POST', `/api/v1/v3/plans/${planId}/shift-dates`, {
    fromLessonId: lesson2Id,
    shiftDays: 5
  }, coachAToken);
  assert.equal(shiftRes.status, 200);
  assert.equal(shiftRes.data.shiftedCount, 2);
  assert.equal(shiftRes.data.plan.lessons[0].plannedDate, '2026-11-10');
  assert.equal(shiftRes.data.plan.lessons[1].plannedDate, '2026-11-17');
  assert.equal(shiftRes.data.plan.lessons[2].plannedDate, '2026-11-19');

  // 生成第 1 节张三丰的单课成长小报分享短链
  const shareLes = await req('POST', '/api/v1/saas/share-links', {
    studentId: stu1Id,
    reportType: 'lesson',
    planId,
    planLessonId: lesson1Id
  }, coachAToken);
  assert.equal(shareLes.status, 201);
  lessonShareToken = shareLes.data.token;

  const shareJson = await req('GET', `/api/v1/public/reports/${lessonShareToken}`);
  assert.equal(shareJson.status, 200);
  assert.equal(shareJson.data.reportType, 'lesson');
  assert.equal(shareJson.data.lessonCard.practicedModules[0].before, 0);
  assert.equal(shareJson.data.lessonCard.practicedModules[0].after, 4);
  assert.equal(shareJson.data.lessonCard.nextLesson.seq, 2);

  const shareHtml = await req('GET', `/s/${lessonShareToken}`);
  assert.equal(shareHtml.status, 200);
  assert.match(shareHtml.text, /张三丰/);
  assert.match(shareHtml.text, /B01/);

  // 无损解锁重评第 1 节：分数、练习次数、used_lessons、快照必须干净回滚
  const reopen = await req('POST', `/api/v1/v3/plans/${planId}/lessons/${lesson1Id}/reopen`, {}, coachAToken);
  assert.equal(reopen.status, 200);
  assert.equal(reopen.data.previousReviews.length, 2);

  const rptAfterReopen = await req('GET', `/api/v1/v3/students/${stu1Id}`, undefined, coachAToken);
  assert.equal(rptAfterReopen.data.liveAssessment.modules.find(m => m.code === 'B01').score, 0);
  assert.equal(rptAfterReopen.data.liveAssessment.modules.find(m => m.code === 'B01').practiceCount, 0);
  assert.equal(rptAfterReopen.data.snapshots.length, 1); // 只剩建档基线

  // 重新结算（改为 5 分）
  const recomp = await req('POST', `/api/v1/v3/plans/${planId}/lessons/${lesson1Id}/complete`, {
    completedDate: '2026-11-10',
    studentReviews: [
      { studentId: stu1Id, attend: 'present', score: 5, rpe: 6, feedback: '重评确认5分', homework: '对墙 60 次' },
      { studentId: stu2Id, attend: 'present', score: 3, rpe: 7, feedback: '补课跟上节奏', homework: '挥拍 30 次' }
    ]
  }, coachAToken);
  assert.equal(recomp.status, 200);
  const rptFinal = await req('GET', `/api/v1/v3/students/${stu1Id}`, undefined, coachAToken);
  assert.equal(rptFinal.data.liveAssessment.modules.find(m => m.code === 'B01').score, 5);
});

test('UX-07/08 体能快照联动 + 选月场馆消课统计 + 个人 JSON 备份导入导出隔离 + QR 编码', async () => {
  // 体能提交开启 createSnapshot: true，应生成 fitness_update 快照且短板按 <60 判定
  const fit = await req('POST', `/api/v1/v3/students/${stu1Id}/fitness`, {
    testDate: '2026-11-18',
    gender: 'male',
    ageGroup: 'a35',
    createSnapshot: true,
    raw: {
      power: { value: 14.5 },
      reaction: { value: 4 },
      mobility: { value: 9 },
      balance: { value: 30 },
      flexibility: { bendLevel: 4, shoulderLevel: 3 },
      endurance: { value: 17 }
    }
  }, coachAToken);
  assert.equal(fit.status, 201);

  const rpt1 = await req('GET', `/api/v1/v3/students/${stu1Id}`, undefined, coachAToken);
  assert.ok(rpt1.data.snapshots.some(s => s.triggerType === 'fitness_update'));

  // 新手报告折叠待解锁 0 分模块 (<details>)
  const techHtml = reportPdf.buildTechnicalReportHtml({
    report: rpt1.data,
    brand: { brandTitle: 'ACE', coachName: '林教练' },
    beginnerCollapse: true
  });
  assert.match(techHtml, /<details/);

  // 选月场馆统计（2026-11 应含虹口匹克球馆完课时长与 2 人次）
  const meNov = await req('GET', '/api/v1/saas/me?month=2026-11', undefined, coachAToken);
  assert.equal(meNov.status, 200);
  assert.equal(meNov.data.selectedMonth, '2026-11');
  assert.ok(meNov.data.knownVenues.includes('虹口匹克球馆'));
  const hk = meNov.data.venueStats.find(v => v.venueName === '虹口匹克球馆');
  assert.ok(hk);
  assert.equal(hk.completedLessons, 1);
  assert.equal(hk.completedHours, 1);
  assert.equal(hk.studentAttendances, 2);

  // Coach A 导出私有备份并导入恢复
  const exp = await req('GET', '/api/v1/saas/export', undefined, coachAToken);
  assert.equal(exp.status, 200);
  assert.equal(exp.data.schemaVersion, '3.2');
  assert.ok(exp.data.students.length >= 2);
  assert.ok(exp.data.trainingPlanStudents.length >= 2);

  const impOk = await req('POST', '/api/v1/saas/import', exp.data, coachAToken);
  assert.equal(impOk.status, 200);
  assert.equal(impOk.data.importedStudents, exp.data.students.length);

  // Coach B 试图把 Coach A 的备份强行导入到自己名下以覆盖同 ID 记录，应被 403 FORBIDDEN 拒绝
  const impHack = await req('POST', '/api/v1/saas/import', exp.data, coachBToken);
  assert.equal(impHack.status, 403);

  // 校验 Web 与小程序双端零依赖二维码矩阵生成一致性
  const svg = webQr.renderSvg('https://coach.example.com/c/' + coachAInvite);
  assert.match(svg, /^<svg /);
  const mpMat = mpQr.encodeMatrix('https://coach.example.com/c/' + coachAInvite);
  const webMat = webQr.encodeMatrix('https://coach.example.com/c/' + coachAInvite);
  assert.equal(mpMat.size, webMat.size);
  assert.deepEqual(mpMat.modules, webMat.modules);
});
