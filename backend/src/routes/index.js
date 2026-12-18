'use strict';
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const C = require('../controllers');
const { fail } = require('../utils/response');
const { requireAuth, requireWrite, requireAdmin } = require('../middlewares/auth');
const { audit } = require('../repositories/misc');

const routes = [];
function add(method, url, handler, opts = {}) {
  const keys = [];
  const pattern = url.replace(/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  routes.push({
    method,
    re: new RegExp('^' + pattern + '$'),
    keys,
    handler,
    auth: opts.auth !== false,
    admin: opts.admin === true,
    write: opts.write !== undefined ? opts.write : ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  });
}

/* ---------- 系统与认证 ---------- */
add('GET', '/api/v1/health', C.health, { auth: false });
add('POST', '/api/v1/auth/login', C.login, { auth: false, write: false });
add('POST', '/api/v1/auth/register', C.registerCoach, { auth: false, write: false });
add('POST', '/api/v1/auth/wx-login', C.wxLogin, { auth: false, write: false });
add('POST', '/api/v1/auth/wx-bind', C.bindWx, { write: false });
add('DELETE', '/api/v1/auth/wx-bind', C.unbindWx, { write: false });
add('GET', '/api/v1/auth/me', C.me);
// 续期：允许过期 grace 内的令牌换新令牌，因此不走 requireAuth（签名仍强制校验）
add('POST', '/api/v1/auth/refresh', C.refresh, { auth: false, write: false });
add('POST', '/api/v1/auth/change-password', C.changePassword);
add('POST', '/api/v1/auth/logout', C.logout, { write: false });

/* ---------- 公开免登录：学员只读分享报告短链 / 教练推广名片 / 体验预约 / 支付回调 ---------- */
add('GET', '/s/:token', C.publicSharedReportHtml, { auth: false, write: false });
add('GET', '/c/:coachRef', C.publicCoachCardHtml, { auth: false, write: false });
add('GET', '/api/v1/public/reports/:token', C.publicSharedReportJson, { auth: false, write: false });
add('GET', '/api/v1/public/coaches/:coachRef', C.publicCoachCardJson, { auth: false, write: false });
add('POST', '/api/v1/public/coaches/:coachRef/leads', C.submitCoachLead, { auth: false, write: false });
add('POST', '/api/v1/public/payments/webhook', C.publicPaymentWebhook, { auth: false, write: false });

/* ---------- SaaS 独立教练会员中心 / 订单 / 兑换码 / 个人品牌 / 只读分享 / 推广线索 ---------- */
add('GET', '/api/v1/saas/me', C.saasMe, { write: false });
add('PATCH', '/api/v1/saas/profile', C.saasUpdateProfile);
add('POST', '/api/v1/saas/orders', C.saasCreateOrder);
add('POST', '/api/v1/saas/redeem', C.saasRedeemCode);
add('GET', '/api/v1/saas/export', C.saasExportMyData, { write: false });
add('POST', '/api/v1/saas/import', C.saasImportMyData);
add('GET', '/api/v1/saas/referral', C.saasReferral, { write: false });
add('GET', '/api/v1/saas/leads', C.saasListLeads, { write: false });
add('PATCH', '/api/v1/saas/leads/:id', C.saasUpdateLead);
add('GET', '/api/v1/saas/share-links', C.saasListShareLinks, { write: false });
add('POST', '/api/v1/saas/share-links', C.saasCreateShareLink);
add('DELETE', '/api/v1/saas/share-links/:token', C.saasRevokeShareLink);

/* ---------- 平台主理人运营后台 ---------- */
add('GET', '/api/v1/admin/overview', C.adminOverview, { admin: true, write: false });
add('POST', '/api/v1/admin/users', C.adminCreateUser, { admin: true });
add('PATCH', '/api/v1/admin/users/:id', C.adminUpdateUser, { admin: true });
add('POST', '/api/v1/admin/orders/:id/mark-paid', C.adminMarkOrderPaid, { admin: true });
add('POST', '/api/v1/admin/redeem-codes', C.adminCreateRedeemCodes, { admin: true });

/* ---------- 聚合 state / 备份 / 统计 / 课程体系（旧版全局接口仅平台管理员可用，防止跨教练越权） ---------- */
add('GET', '/api/v1/state', C.stateGet, { admin: true });
add('PUT', '/api/v1/state', C.statePut, { admin: true });
add('GET', '/api/v1/export', C.exportAll);
add('POST', '/api/v1/import', C.importAll, { admin: true });
add('GET', '/api/v1/stats', C.stats, { admin: true });
add('GET', '/api/v1/curriculum', C.curriculum);
add('GET', '/api/v1/students/:id/records', C.studentRecords, { admin: true });
add('GET', '/api/v1/students/:id/skill-progress', C.studentSkillProgress, { admin: true });
add('GET', '/api/v1/students/:id/athlete-profile', C.studentAthleteProfile, { admin: true, write: false });
add('GET', '/api/v1/students/:id/training-recommendations', C.studentTrainingRecommendations, { admin: true });
add('GET', '/api/v1/curriculum/:lesson/skill-points', C.lessonSkillPoints);
add('GET', '/api/v1/plans/:id/skill-points', C.planSkillPoints, { admin: true });
add('GET', '/api/v1/sessions/:id/skill-scores', C.sessionSkillScores, { admin: true });
add('PUT', '/api/v1/sessions/:id/skill-scores', C.saveSessionSkillScores, { admin: true });
add('GET', '/api/v1/assessment-protocols', C.assessmentProtocols, { write: false });
add('GET', '/api/v1/assessment-protocols/:id', C.assessmentProtocol, { write: false });
add('POST', '/api/v1/assessment-attempts', C.createAssessmentAttempt, { admin: true });
add('GET', '/api/v1/assessment-attempts/:id', C.getAssessmentAttempt, { admin: true, write: false });
add('PUT', '/api/v1/assessment-attempts/:id/results', C.saveAssessmentResults, { admin: true });
add('GET', '/api/v1/students/:id/assessment-attempts', C.studentAssessmentAttempts, { admin: true, write: false });
add('PUT', '/api/v1/assessment-attempts/:id/results/:code/review', C.reviewAssessmentResult, { admin: true });
add('GET', '/api/v1/assessment-attempts/:id/remediation', C.assessmentRemediationPreview, { admin: true, write: false });
add('POST', '/api/v1/assessment-attempts/:id/remediation-plans', C.createAssessmentRemediationPlan, { admin: true });
add('GET', '/api/v1/assessment-remediation-plans/:id', C.getAssessmentRemediationPlan, { admin: true, write: false });
add('POST', '/api/v1/assessment-remediation-plans/:id/confirm', C.confirmAssessmentRemediationPlan, { admin: true });
add('POST', '/api/v1/assessment-retests', C.createScopedAssessmentRetest, { admin: true });

/* ---------- 身体素质测评（旧版 V2 接口仅平台管理员可用） ---------- */
add('GET', '/api/v1/fitness-battery', C.fitnessBattery, { write: false });
add('POST', '/api/v1/fitness-assessments', C.createFitnessAssessment, { admin: true });
add('GET', '/api/v1/fitness-assessments/:id', C.getFitnessAssessment, { admin: true, write: false });
add('PUT', '/api/v1/fitness-assessments/:id/results', C.saveFitnessResults, { admin: true });
add('POST', '/api/v1/fitness-assessments/:id/finalize', C.finalizeFitnessAssessment, { admin: true });
add('POST', '/api/v1/fitness-assessments/:id/apply-to-student', C.applyFitnessToStudent, { admin: true });
add('GET', '/api/v1/students/:id/fitness-assessments', C.studentFitnessAssessments, { admin: true, write: false });
add('GET', '/api/v1/students/:id/fitness-latest', C.studentFitnessLatest, { admin: true, write: false });

/* ---------- P7 课程包 / 课程大纲 / 今日课 / 课后点评（旧版仅管理员） ---------- */
add('GET', '/api/v1/curriculum-difficulty', C.curriculumDifficulty, { write: false });
add('POST', '/api/v1/enrollments', C.createEnrollment, { admin: true });
add('GET', '/api/v1/enrollments', C.listEnrollments, { admin: true, write: false });
add('GET', '/api/v1/enrollments/:id', C.getEnrollment, { admin: true, write: false });
add('PATCH', '/api/v1/enrollments/:id', C.updateEnrollment, { admin: true });
add('POST', '/api/v1/enrollments/:id/lessons', C.startLesson, { admin: true });
add('GET', '/api/v1/today', C.todayBoard, { admin: true, write: false });
add('POST', '/api/v1/sessions/:id/review', C.saveSessionReview, { admin: true });

/* ---------- V3.0 配置驱动教学平台（多租户隔离） ---------- */
add('GET', '/api/v1/v3/curriculum/config', C.v3GetCurriculumConfig, { write: false });
add('PUT', '/api/v1/v3/curriculum/config', C.v3SaveCurriculumConfig);
add('POST', '/api/v1/v3/curriculum/config/reset', C.v3ResetCurriculumConfig);
add('GET', '/api/v1/v3/fitness/battery', C.v3GetFitnessBattery, { write: false });

add('GET', '/api/v1/v3/students', C.v3ListStudents, { write: false });
add('POST', '/api/v1/v3/students', C.v3CreateStudent);
add('GET', '/api/v1/v3/students/:id', C.v3GetStudentReport, { write: false });
add('PATCH', '/api/v1/v3/students/:id', C.v3UpdateStudent);
add('DELETE', '/api/v1/v3/students/:id', C.v3DeleteStudent);
add('PUT', '/api/v1/v3/students/:id/scores', C.v3UpdateStudentScores);
add('GET', '/api/v1/v3/students/:id/snapshots', C.v3ListSnapshots, { write: false });
add('POST', '/api/v1/v3/students/:id/snapshots', C.v3CaptureSnapshot);
add('GET', '/api/v1/v3/students/:id/snapshots/compare', C.v3CompareSnapshots, { write: false });
add('POST', '/api/v1/v3/students/:id/fitness', C.v3SaveFitnessReport);
add('GET', '/api/v1/v3/students/:id/fitness', C.v3ListFitnessReports, { write: false });

add('GET', '/api/v1/v3/plans', C.v3ListPlans, { write: false });
add('POST', '/api/v1/v3/plans', C.v3CreatePlan);
add('GET', '/api/v1/v3/plans/:id', C.v3GetPlan, { write: false });
add('DELETE', '/api/v1/v3/plans/:id', C.v3DeletePlan);
add('POST', '/api/v1/v3/plans/:id/students', C.v3AddPlanStudents);
add('POST', '/api/v1/v3/plans/:id/extend', C.v3ExtendPlan);
add('POST', '/api/v1/v3/plans/:id/shift-dates', C.v3ShiftPlanDates);
add('POST', '/api/v1/v3/plans/:id/reorder', C.v3ReorderPlan);
add('POST', '/api/v1/v3/plans/:id/lessons', C.v3InsertPlanLesson);
add('GET', '/api/v1/v3/plans/:id/lessons/:lessonId', C.v3GetPlanLesson, { write: false });
add('PATCH', '/api/v1/v3/plans/:id/lessons/:lessonId', C.v3UpdatePlanLesson);
add('DELETE', '/api/v1/v3/plans/:id/lessons/:lessonId', C.v3DeletePlanLesson);
add('POST', '/api/v1/v3/plans/:id/lessons/:lessonId/complete', C.v3CompletePlanLesson);
add('POST', '/api/v1/v3/plans/:id/lessons/:lessonId/reopen', C.v3ReopenPlanLesson);

/* ---------- 各实体旧版 RESTful CRUD（仅平台管理员可用） ---------- */
for (const [name, h] of Object.entries({
  students: C.students, plans: C.plans, sessions: C.sessions, assessments: C.assessments
})) {
  add('GET', `/api/v1/${name}`, h.list, { admin: true });
  add('POST', `/api/v1/${name}`, h.create, { admin: true });
  add('GET', `/api/v1/${name}/:id`, h.get, { admin: true });
  add('PATCH', `/api/v1/${name}/:id`, h.update, { admin: true });
  add('DELETE', `/api/v1/${name}/:id`, h.remove, { admin: true });
}

/* ---------- 静态前端 ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2'
};

function serveStatic(ctx) {
  if (ctx.req.method !== 'GET' && ctx.req.method !== 'HEAD') return false;
  const rel = ctx.path === '/' ? '/index.html' : ctx.path;
  if (rel.includes('\0') || /(^|\/)\./.test(rel)) {
    fail(ctx.res, 403, 'FORBIDDEN', '禁止访问该路径'); return true;
  }
  const file = path.resolve(config.frontendDir, '.' + rel);
  // 路径穿越防护
  if (!file.startsWith(config.frontendDir + path.sep)) {
    fail(ctx.res, 403, 'FORBIDDEN', '禁止访问该路径'); return true;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  ctx.res.setHeader('content-type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  if (ctx.req.method === 'HEAD') { ctx.res.writeHead(200); ctx.res.end(); return true; }
  const stream = fs.createReadStream(file);
  stream.on('error', () => { if (!ctx.res.headersSent) fail(ctx.res, 500, 'IO_ERROR', '读取文件失败'); });
  stream.pipe(ctx.res);
  return true;
}

async function dispatch(ctx) {
  for (const r of routes) {
    if (r.method !== ctx.req.method) continue;
    const m = r.re.exec(ctx.path);
    if (!m) continue;
    ctx.params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    if (r.auth) requireAuth(ctx);
    if (r.admin) requireAdmin(ctx);
    if (r.write) requireWrite(ctx);
    await r.handler(ctx);
    if (r.write && ctx.res.statusCode < 400) audit.write(ctx, r.method + ' ' + ctx.path);
    return;
  }
  if (serveStatic(ctx)) return;
  fail(ctx.res, 404, 'NOT_FOUND', '接口或页面不存在：' + ctx.path);
}

module.exports = { dispatch, routes };
