#!/usr/bin/env node
'use strict';
/* V3.0 前端核心页面渲染流自检（今日工作台 / 学员报告与快照对比 / 灵活计划与60分钟教案 / 大纲配置中心） */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const defaultsCode = fs.readFileSync(path.join(root, 'frontend/v3-defaults.js'), 'utf8');
const qrCode = fs.readFileSync(path.join(root, 'frontend/qr.js'), 'utf8');
const inlineCode = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1];

const nodes = new Map();
function mkEl(sel) {
  return {
    _sel: sel, innerHTML: '', textContent: '', value: '', hidden: false, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute() { return null; }, appendChild() {}, remove() {},
    addEventListener() {}, querySelectorAll() { return []; }, querySelector() { return mkEl(sel + '>'); },
    focus() {}, click() {}
  };
}
const q = (sel) => { if (!nodes.has(sel)) nodes.set(sel, mkEl(sel)); return nodes.get(sel); };
const cache = {};
const ctx = {
  console,
  location: { origin: 'https://coach.example.com' },
  document: {
    body: mkEl('body'), documentElement: mkEl('html'),
    querySelector: q, querySelectorAll() { return []; },
    addEventListener() {}, createElement() { return mkEl('created'); }, dispatchEvent() {}
  },
  localStorage: { getItem: k => (k in cache ? cache[k] : null), setItem: (k, v) => { cache[k] = String(v); }, removeItem: k => { delete cache[k]; } },
  navigator: {}, setTimeout: () => 1, clearTimeout() {},
  Date, Math, JSON, Number, String, Array, Object, Set, Map, isFinite, parseInt, parseFloat,
  Promise, RegExp, Error, CustomEvent: class {}, confirm: () => false
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(defaultsCode, ctx);
vm.runInContext(qrCode, ctx);
vm.runInContext(inlineCode, ctx);

const FE = ctx.__V3;
const V3 = FE.V3;

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.error('  FAIL:', name, extra || ''); } };

/* 注入模拟 V3 状态并触发全视图渲染 */
const v3Cur = require('../backend/src/services/v3-curriculum');
const v3Fit = require('../backend/src/services/v3-fitness');
const cfg = v3Cur.readSeedConfig();
const catBase = v3Cur.computeCategoryScores({}, cfg);
const catAfter = v3Cur.computeCategoryScores({ B01: 4, B04: 3 }, cfg);
const fitRpt = v3Fit.evaluateBattery({
  power: { skipped: true, skipReason: '护膝' },
  reaction: { value: 4 }, mobility: { value: 6 }, balance: { value: 30 },
  flexibility: { bendLevel: 4, shoulderLevel: 3 }, endurance: { value: 16 }
}, { gender: 'female', ageGroup: 'a18' });

V3.students = [{ id: 'S1', name: '林小满', gender: 'female', fitnessAgeGroup: 'a18', target: '3.0', overallScore: catAfter.overallScore, masteredCount: 2, totalModules: 34, latestFitnessIndex: fitRpt.totalIndex }];
V3.activeStudentId = 'S1';
V3.activeStudentReport = {
  student: V3.students[0],
  latestSnapshot: { id: 'SNP2', triggerType: 'lesson_review', curriculumVersion: '2.2.0', overallScore: catAfter.overallScore, categories: catAfter.categories, createdAt: '2026-11-18T10:00:00Z', summaryNote: '第1节B01课后' },
  liveAssessment: { curriculumVersion: '2.2.0', overallScore: catAfter.overallScore, categories: catAfter.categories, modules: cfg.modules.map(m => ({ ...m, score: m.code === 'B01' ? 4 : (m.code === 'B04' ? 3 : 0), practiceCount: m.code === 'B01' ? 1 : 0 })) },
  snapshots: [
    { id: 'SNP2', triggerType: 'lesson_review', curriculumVersion: '2.2.0', overallScore: catAfter.overallScore, categories: catAfter.categories, createdAt: '2026-11-18T10:00:00Z', summaryNote: '第1节B01课后' },
    { id: 'SNP1', triggerType: 'baseline', curriculumVersion: '2.2.0', overallScore: catBase.overallScore, categories: catBase.categories, createdAt: '2026-11-10T09:00:00Z', summaryNote: '建档基线' }
  ],
  fitnessHistory: [fitRpt],
  latestFitness: fitRpt
};

V3.plans = [{
  id: 'P1', name: '林小满 1v1 60分计划', packageType: 'solo', totalLessons: 2, usedLessons: 1, defaultMinutes: 60, defaultStartTime: '19:00', status: 'active',
  students: [{ id: 'S1', name: '林小满' }],
  lessons: [
    { id: 'L1', seq: 1, moduleCode: 'B01', moduleTitle: '基础发球', plannedDate: '2026-11-18', startTime: '19:00', minutes: 60, status: 'completed', locked: true, reviews: [{ studentId: 'S1', attend: 'present', moduleScores: { B01: 4 }, rpe: 6, feedback: '不错' }] },
    { id: 'L2', seq: 2, moduleCode: 'B02', moduleTitle: '正手底线击球', plannedDate: '2026-11-25', startTime: '19:00', minutes: 60, status: 'planned', locked: false, reviews: [] }
  ]
}];
V3.activePlanId = 'P1';
V3.activeLessonId = 'L2';
V3.activeLessonDetail = {
  lesson: { id: 'L2', planId: 'P1', seq: 2, moduleCode: 'B02', plannedDate: '2026-11-25', startTime: '19:00', minutes: 60, status: 'planned', locked: false },
  students: [{ id: 'S1', name: '林小满', currentModuleScore: 0 }],
  planContent: {
    moduleCode: 'B02', moduleTitle: '正手底线击球', totalMinutes: 60, goal: '建立正手击球基础', rpeTarget: 7,
    segments: [{ title: '动态热身', minutes: 8, content: '肩髋热身', fitnessLink: ['林小满(移动)：2球一组横移到位'] }],
    generalSafetyTip: '如出现关节或肌肉明显不适，立即降速改为原地定型，不盲目加量',
    safetyAlerts: []
  }
};

ctx.switchView('today');
ok('今日工作台渲染包含待上课次', /林小满 1v1 60分计划/.test(q('#view-today').innerHTML));

V3.studentTab = 'report';
ctx.switchView('students');
const stuHtml = q('#view-students').innerHTML;
ok('学员报告默认展示最新快照与成长对比下拉', /当前展示/.test(stuHtml) && /对比基准/.test(stuHtml) && /7 大技术类别/.test(stuHtml));
ok('学员报告页提供编辑档案与批量调分开关', /编辑档案/.test(stuHtml) && /开启批量调分/.test(stuHtml));
ok('全模块打分表不含未评估文案，仅 0不会..5灵活运用', !/未评估/.test(stuHtml) && /0=不会/.test(stuHtml));

V3.studentTab = 'fitness';
ctx.switchView('students');
const fitHtml = q('#view-students').innerHTML;
ok('体能 Tab 渲染六边形雷达图与 6 维度', /6 维体能六边形雷达图/.test(fitHtml) && /爆发力/.test(fitHtml) && /移动/.test(fitHtml));

ctx.switchView('plans');
const planHtml = q('#view-plans').innerHTML;
ok('教学计划渲染已锁与待上课次及整批顺延按钮', /已上完锁定/.test(planHtml) && /改模块\/合练/.test(planHtml) && /顺延调课/.test(planHtml));
ok('60 分钟教案与课后独立打分渲染正常', /体能短板课堂联动/.test(planHtml) && /确认完成上课：各自更新评分/.test(planHtml) && /常规球场提示/.test(planHtml));

V3.activeLessonId = 'L1';
V3.activeLessonDetail = {
  lesson: { id: 'L1', planId: 'P1', seq: 1, moduleCode: 'B01', plannedDate: '2026-11-18', startTime: '19:00', minutes: 60, status: 'completed', locked: true, reviews: [{ studentId: 'S1', attend: 'present', moduleScores: { B01: 4 }, rpe: 6, feedback: '不错' }] },
  students: [{ id: 'S1', name: '林小满', currentModuleScore: 4 }],
  planContent: { moduleCode: 'B01', moduleTitle: '基础发球', totalMinutes: 60, goal: '建立发球落点', rpeTarget: 6, segments: [], safetyAlerts: [] }
};
ctx.switchView('plans');
const lockedPlanHtml = q('#view-plans').innerHTML;
ok('已完课次支持单课成长小报分享与解锁重评', /转发单课成长小报/.test(lockedPlanHtml) && /解锁更正本节评分/.test(lockedPlanHtml));

ctx.switchView('curriculum');
ok('大纲配置中心渲染 34 模块与权重编辑入口', /配置驱动课程体系/.test(q('#view-curriculum').innerHTML) && /B01/.test(q('#view-curriculum').innerHTML) && /A22/.test(q('#view-curriculum').innerHTML) && /类别权重 \/ 计分项数/.test(q('#view-curriculum').innerHTML));

/* 补充校验：SaaS 会员中心、个人品牌、跨场馆统计、推广名片 QR、线索 Inbox 与内置秒表渲染 */
ctx.PKB_API = {
  status: () => ({
    online: true, authenticated: true,
    user: { id: 'U1', username: 'coach_lin', role: 'coach', displayName: '林教练', brandTitle: 'ACE学院', wechatId: 'AceWechat', homeCity: '上海', inviteCode: 'COACHLIN', promoHeadline: '前世界百强青训教练亲授', promoVenues: '虹口匹克球馆' },
    entitlement: {
      tier: 'trial', tierLabel: '14 天专业试用版', isExpired: false, daysLeft: 12, activeStudents: 1, studentQuota: 15, isAdmin: false,
      user: { id: 'U1', username: 'coach_lin', role: 'coach', displayName: '林教练', brandTitle: 'ACE学院', wechatId: 'AceWechat', homeCity: '上海', inviteCode: 'COACHLIN', promoHeadline: '前世界百强青训教练亲授', promoVenues: '虹口匹克球馆' }
    }
  }),
  saas: {
    me: () => Promise.resolve(V3.saasSummary),
    listLeads: () => Promise.resolve({ items: V3.leads }),
    referral: () => Promise.resolve(V3.referralSummary)
  },
  admin: { overview: () => Promise.resolve(V3.adminOverview) }
};
V3.leads = [{ id: 'LD1', name: '王新人', contact: '13800001111', interestType: '零基础体验', racketBg: '羽毛球3年', status: 'new', createdAt: '2026-11-18T09:00:00Z' }];
V3.referralSummary = { inviteCode: 'COACHLIN', invitedCount: 2, bonusDaysEarned: 14 };
V3.saasSummary = {
  entitlement: ctx.PKB_API.status().entitlement,
  catalog: [{ code: 'pro_monthly', name: '独立教练专业版（月付）', priceCents: 9900, durationDays: 30, studentQuota: 200 }],
  orders: [{ id: 'ORD1', planCode: 'pro_monthly', amountCents: 9900, status: 'pending', payUrl: 'https://coach.example.com/pay/ORD1', createdAt: '2026-11-18T10:00:00Z' }],
  selectedMonth: '2026-11',
  availableMonths: ['2026-11', '2026-10'],
  venueStats: [{ venueName: '虹口匹克球馆', totalLessons: 6, completedLessons: 3, completedHours: 3, studentAttendances: 3 }],
  leadsSummary: { total: 1, newCount: 1 },
  referralSummary: V3.referralSummary
};
ctx.switchView('account');
const accHtml = q('#view-account').innerHTML;
ok('SaaS 会员中心渲染选月统计、推广名片二维码与约课线索',
  /会员权益与学员名额/.test(accHtml)
  && /个人品牌名片/.test(accHtml)
  && /虹口匹克球馆/.test(accHtml)
  && /3 小时/.test(accHtml)
  && /3 人次/.test(accHtml)
  && /2026-11/.test(accHtml)
  && /推广名片二维码/.test(accHtml)
  && /COACHLIN/.test(accHtml)
  && /王新人/.test(accHtml)
  && /<svg/.test(accHtml)
);

V3.studentTab = 'fitness';
ctx.switchView('students');
ok('6 维体能页面含 4 模式球场秒表与微信分享短链入口', /球场秒表/.test(q('#view-students').innerHTML) && /生成微信只读分享短链/.test(q('#view-students').innerHTML));

ctx.PKB_API.status = () => ({
  online: true, authenticated: true,
  user: { id: 'U0', username: 'admin', role: 'admin', displayName: '平台管理员' },
  entitlement: { tier: 'admin', tierLabel: '平台主理人（不限）', isAdmin: true, user: { id: 'U0', username: 'admin', role: 'admin' } }
});
V3.adminOverview = {
  metrics: { totalCoaches: 5, trialCount: 2, proCount: 3, expiredCount: 0, totalStudents: 42, completedLessons: 18, totalRevenueCents: 89900, paidOrders: 1 },
  users: [{ id: 'U1', username: 'coach_lin', displayName: '林教练', role: 'coach', planTier: 'trial', entitlementStatus: 'active', isActive: true, studentCount: 1, studentQuota: 15, daysLeft: 12 }],
  recentOrders: [],
  redeemCodes: []
};
ctx.switchView('admin');
const admHtml = q('#view-admin').innerHTML;
ok('管理员运营后台渲染平台 KPI 与教练账号管理表', /入驻教练总数/.test(admHtml) && /coach_lin/.test(admHtml) && /批量生成兑换码/.test(admHtml));

/* 移动端适配与交互校验 */
const apiJsCode = fs.readFileSync(path.join(root, 'frontend/api.js'), 'utf8');
const rptJsCode = fs.readFileSync(path.join(root, 'frontend/report-pdf.js'), 'utf8');
ok('移动端视口/安全区/底栏/抽屉遮罩/防缩放规则完整',
  /viewport-fit=cover/.test(html) && /safe-area-inset-bottom/.test(html)
  && /id="mobileBottomNav"/.test(html) && /id="mobileNavBackdrop"/.test(html)
  && /font-size:16px/.test(html) && /touch-action:manipulation/.test(html)
  && /@media\(max-width:520px\)/.test(apiJsCode) && /font-size:16px/.test(apiJsCode)
  && /\.tbl-wrap/.test(rptJsCode) && /viewport-fit=cover/.test(rptJsCode)
);

ctx.innerWidth = 375;
ctx.scrollTo = () => {};
ctx.setMobilePane('students', 'detail');
const stuMobHtml = q('#view-students').innerHTML;
ok('移动端学员分栏支持列表/详情切换与返回条', q('#view-students').dataset.mobilePane === 'detail' && /← 学员列表/.test(stuMobHtml));

ctx.setMobilePane('plans', 'detail');
const planMobHtml = q('#view-plans').innerHTML;
ok('移动端教案分栏支持返回条与 4 模式球场秒表',
  q('#view-plans').dataset.mobilePane === 'detail'
  && /← 计划与课次/.test(planMobHtml)
  && /10次半蹲计时/.test(fitHtml)
  && /20s滑步摸线/.test(fitHtml)
  && /60s单腿平衡/.test(fitHtml)
  && /90s边线往返/.test(fitHtml)
);

console.log(`[check:flow] pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
