'use strict';
const { ok, created, noContent } = require('../utils/response');
const auth = require('../services/auth');
const catalog = require('../services/catalog');
const stateSvc = require('../services/state');
const insights = require('../services/insights');
const { curriculum } = require('../repositories/misc');
const skillScoring = require('../services/skill-scoring');
const assessmentProtocols = require('../services/assessment-protocols');
const assessmentRemediation = require('../services/assessment-remediation');
const athleteProfile = require('../services/athlete-profile');
const fitness = require('../services/fitness-assessment');
const outline = require('../services/course-outline');
const v3Curriculum = require('../services/v3-curriculum');
const v3Fitness = require('../services/v3-fitness');
const v3StudentReports = require('../services/v3-student-reports');
const v3Plans = require('../services/v3-plans');
const saas = require('../services/saas');

function crud(entity) {
  return {
    list: ctx => ok(ctx.res, catalog.list(entity, ctx.query)),
    get: ctx => ok(ctx.res, catalog.get(entity, ctx.params.id)),
    create: ctx => created(ctx.res, catalog.create(entity, ctx.body)),
    update: ctx => ok(ctx.res, catalog.update(entity, ctx.params.id, ctx.body)),
    remove: ctx => { catalog.remove(entity, ctx.params.id); noContent(ctx.res); }
  };
}

const students = crud('students');
const plans = crud('plans');
const sessions = crud('sessions');
const assessments = crud('assessments');

function setAuthCookie(ctx, token, maxAgeSec) {
  const h = (ctx.req && ctx.req.headers) || {};
  const xfProto = String(h['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(h.origin || '').toLowerCase();
  const referer = String(h.referer || '').toLowerCase();
  const host = String(h['x-forwarded-host'] || h.host || '').toLowerCase();
  const isHttps = xfProto.includes('https') || origin.startsWith('https://') || referer.startsWith('https://') || /\.e2b\.app(?::\d+)?$/i.test(host);
  const attrs = isHttps
    ? 'Path=/api/v1; HttpOnly; SameSite=None; Secure; Partitioned'
    : 'Path=/api/v1; HttpOnly; SameSite=Lax';
  const val = token ? encodeURIComponent(token) : '';
  ctx.res.setHeader('Set-Cookie', `pkb_token=${val}; Max-Age=${Math.max(0, Number(maxAgeSec) || 0)}; ${attrs}`);
}

module.exports = {
  health: ctx => ok(ctx.res, { status: 'ok', service: 'pickleball-academy', time: new Date().toISOString() }),
  login: ctx => { const d = auth.login(ctx.body); setAuthCookie(ctx, d.token, d.expires_in); return ok(ctx.res, d); },
  registerCoach: ctx => { const d = auth.registerCoach(ctx.body); setAuthCookie(ctx, d.token, d.expires_in); return created(ctx.res, d); },
  wxLogin: async ctx => {
    const d = await auth.wxLogin(ctx.body);
    if (d && d.token) setAuthCookie(ctx, d.token, d.expires_in);
    return ok(ctx.res, d);
  },
  bindWx: async ctx => ok(ctx.res, await auth.bindWx(ctx, ctx.body)),
  unbindWx: ctx => ok(ctx.res, auth.unbindWx(ctx)),
  me: ctx => ok(ctx.res, auth.me(ctx)),
  refresh: ctx => { const d = auth.refresh(ctx); setAuthCookie(ctx, d.token, d.expires_in); return ok(ctx.res, d); },
  changePassword: ctx => ok(ctx.res, auth.changePassword(ctx, ctx.body)),
  logout: ctx => { setAuthCookie(ctx, '', 0); return noContent(ctx.res); },
  stateGet: ctx => ok(ctx.res, stateSvc.get()),
  statePut: ctx => ok(ctx.res, stateSvc.put(ctx.body), 200, 'State synced'),
  exportAll: ctx => ok(ctx.res, (ctx.user && ctx.user.role !== 'admin') ? saas.exportCoachData(ctx.user) : stateSvc.exportAll()),
  importAll: ctx => ok(ctx.res, stateSvc.importAll(ctx.body), 200, 'Imported'),
  stats: ctx => ok(ctx.res, insights.overview()),
  studentRecords: ctx => ok(ctx.res, insights.studentRecords(ctx.params.id)),
  curriculum: ctx => ok(ctx.res, { units: curriculum.list(), lesson_count: curriculum.list().length * 2 }),
  lessonSkillPoints: ctx => ok(ctx.res, { items: skillScoring.lessonSkillPoints(ctx.params.lesson) }),
  planSkillPoints: ctx => ok(ctx.res, { items: skillScoring.planSkillPoints(ctx.params.id) }),
  sessionSkillScores: ctx => ok(ctx.res, skillScoring.sessionScores(ctx.params.id)),
  saveSessionSkillScores: ctx => ok(ctx.res, skillScoring.saveSessionScores(ctx.params.id, ctx.body.scores, ctx.user)),
  studentSkillProgress: ctx => ok(ctx.res, skillScoring.studentProgress(ctx.params.id)),
  studentAthleteProfile: ctx => ok(ctx.res, athleteProfile.studentAthleteProfile(ctx.params.id)),
  studentTrainingRecommendations: ctx => ok(ctx.res, skillScoring.trainingRecommendations(ctx.params.id, ctx.query.lesson)),
  assessmentProtocols: ctx => ok(ctx.res, assessmentProtocols.listProtocols(ctx.query)),
  assessmentProtocol: ctx => ok(ctx.res, assessmentProtocols.getProtocol(ctx.params.id)),
  createAssessmentAttempt: ctx => created(ctx.res, assessmentProtocols.createAttempt(ctx.body, ctx.user)),
  getAssessmentAttempt: ctx => ok(ctx.res, assessmentProtocols.getAttempt(ctx.params.id)),
  saveAssessmentResults: ctx => ok(ctx.res, assessmentProtocols.saveResults(ctx.params.id, ctx.body.results)),
  studentAssessmentAttempts: ctx => ok(ctx.res, assessmentProtocols.listStudentAttempts(ctx.params.id)),
  reviewAssessmentResult: ctx => ok(ctx.res, assessmentRemediation.reviewResult(ctx.params.id, ctx.params.code, ctx.body, ctx.user)),
  assessmentRemediationPreview: ctx => ok(ctx.res, assessmentRemediation.remediationPreview(ctx.params.id)),
  createAssessmentRemediationPlan: ctx => created(ctx.res, assessmentRemediation.createPlan(ctx.params.id, ctx.body, ctx.user)),
  getAssessmentRemediationPlan: ctx => ok(ctx.res, assessmentRemediation.getPlan(ctx.params.id)),
  confirmAssessmentRemediationPlan: ctx => ok(ctx.res, assessmentRemediation.confirmPlan(ctx.params.id, ctx.user)),
  createScopedAssessmentRetest: ctx => created(ctx.res, assessmentRemediation.createScopedRetest(ctx.body, ctx.user)),
  fitnessBattery: ctx => ok(ctx.res, fitness.battery()),
  createFitnessAssessment: ctx => created(ctx.res, fitness.createAssessment(ctx.body, ctx.user)),
  getFitnessAssessment: ctx => ok(ctx.res, fitness.getAssessment(ctx.params.id)),
  saveFitnessResults: ctx => ok(ctx.res, fitness.saveResults(ctx.params.id, ctx.body.results, ctx.user)),
  finalizeFitnessAssessment: ctx => ok(ctx.res, fitness.finalizeAssessment(ctx.params.id, ctx.body, ctx.user)),
  studentFitnessAssessments: ctx => ok(ctx.res, fitness.listStudentAssessments(ctx.params.id)),
  applyFitnessToStudent: ctx => ok(ctx.res, fitness.applyToStudentProfile(ctx.params.id, ctx.body, ctx.user)),
  studentFitnessLatest: ctx => ok(ctx.res, { assessment: fitness.latestCompleted(ctx.params.id) }),
  /* ---------- P7 课程包 / 大纲 / 今日课 / 课后点评 ---------- */
  curriculumDifficulty: ctx => ok(ctx.res, outline.difficulty()),
  createEnrollment: ctx => created(ctx.res, outline.createEnrollment(ctx.body, ctx.user)),
  listEnrollments: ctx => ok(ctx.res, { items: outline.listEnrollments(ctx.query) }),
  getEnrollment: ctx => ok(ctx.res, outline.getEnrollment(ctx.params.id)),
  updateEnrollment: ctx => ok(ctx.res, outline.updateEnrollment(ctx.params.id, ctx.body)),
  startLesson: ctx => created(ctx.res, outline.startLesson(ctx.params.id, ctx.body || {}, ctx.user)),
  saveSessionReview: ctx => ok(ctx.res, outline.saveReview(ctx.params.id, ctx.body || {}, ctx.user)),
  todayBoard: ctx => ok(ctx.res, outline.today(ctx.query.date)),
  /* ---------- V3.0 配置驱动课程大纲 + 6维零道具体能 + 历史快照 + 教学计划（多租户隔离） ---------- */
  v3GetCurriculumConfig: ctx => ok(ctx.res, v3Curriculum.getConfig(ctx.user)),
  v3SaveCurriculumConfig: ctx => ok(ctx.res, v3Curriculum.saveConfig(ctx.body, ctx.user)),
  v3ResetCurriculumConfig: ctx => ok(ctx.res, v3Curriculum.resetConfig(ctx.user)),
  v3GetFitnessBattery: ctx => ok(ctx.res, v3Fitness.getBattery()),
  v3ListStudents: ctx => ok(ctx.res, { items: v3StudentReports.listStudentsOverview(ctx.user) }),
  v3CreateStudent: ctx => created(ctx.res, v3StudentReports.createStudentWithBaseline(ctx.body || {}, ctx.user)),
  v3GetStudentReport: ctx => ok(ctx.res, v3StudentReports.getStudentFullReport(ctx.params.id, ctx.user)),
  v3UpdateStudent: ctx => ok(ctx.res, v3StudentReports.updateStudentProfile(ctx.params.id, ctx.body || {}, ctx.user)),
  v3DeleteStudent: ctx => { v3StudentReports.deleteStudent(ctx.params.id, ctx.user); noContent(ctx.res); },
  v3UpdateStudentScores: ctx => ok(ctx.res, v3StudentReports.updateStudentScores(ctx.params.id, (ctx.body && ctx.body.scores) || ctx.body || {}, ctx.body || {}, ctx.user)),
  v3ListSnapshots: ctx => ok(ctx.res, { items: v3StudentReports.listSnapshots(ctx.params.id, ctx.user) }),
  v3CaptureSnapshot: ctx => created(ctx.res, v3StudentReports.captureSnapshot(ctx.params.id, ctx.body || {}, ctx.user)),
  v3CompareSnapshots: ctx => ok(ctx.res, v3StudentReports.compareSnapshots(ctx.params.id, ctx.query.currentId, ctx.query.prevId, ctx.user)),
  v3SaveFitnessReport: ctx => created(ctx.res, v3Fitness.saveFitnessReport(v3StudentReports.requireStudent(ctx.params.id, ctx.user), ctx.body || {}, ctx.user)),
  v3ListFitnessReports: ctx => { v3StudentReports.requireStudent(ctx.params.id, ctx.user); return ok(ctx.res, { items: v3Fitness.listFitnessHistory(ctx.params.id) }); },
  v3ListPlans: ctx => ok(ctx.res, { items: v3Plans.listPlans(ctx.user) }),
  v3CreatePlan: ctx => created(ctx.res, v3Plans.createPlan(ctx.body || {}, ctx.user)),
  v3GetPlan: ctx => ok(ctx.res, v3Plans.getPlanDetail(ctx.params.id, ctx.user)),
  v3DeletePlan: ctx => { v3Plans.deletePlan(ctx.params.id, ctx.user); noContent(ctx.res); },
  v3AddPlanStudents: ctx => ok(ctx.res, v3Plans.addStudentsToPlan(ctx.params.id, (ctx.body && ctx.body.studentIds) || [], ctx.user)),
  v3ExtendPlan: ctx => ok(ctx.res, v3Plans.extendPlan(ctx.params.id, ctx.body || {}, ctx.user)),
  v3ShiftPlanDates: ctx => ok(ctx.res, v3Plans.shiftPlanDates(ctx.params.id, ctx.body || {}, ctx.user)),
  v3ReorderPlan: ctx => ok(ctx.res, v3Plans.reorderPlanLessons(ctx.params.id, (ctx.body && ctx.body.orderedLessonIds) || [], ctx.user)),
  v3InsertPlanLesson: ctx => created(ctx.res, v3Plans.insertPlanLesson(ctx.params.id, ctx.body || {}, ctx.user)),
  v3GetPlanLesson: ctx => ok(ctx.res, v3Plans.getLessonDetail(ctx.params.id, ctx.params.lessonId, ctx.user)),
  v3UpdatePlanLesson: ctx => ok(ctx.res, v3Plans.updatePlanLesson(ctx.params.id, ctx.params.lessonId, ctx.body || {}, ctx.user)),
  v3DeletePlanLesson: ctx => ok(ctx.res, v3Plans.deletePlanLesson(ctx.params.id, ctx.params.lessonId, ctx.user)),
  v3CompletePlanLesson: ctx => ok(ctx.res, v3Plans.completePlanLesson(ctx.params.id, ctx.params.lessonId, ctx.body || {}, ctx.user)),
  v3ReopenPlanLesson: ctx => ok(ctx.res, v3Plans.reopenPlanLesson(ctx.params.id, ctx.params.lessonId, ctx.user)),

  /* ---------- SaaS 个人会员中心 / 订单 / 兑换码 / 个人品牌 / 只读报告分享 / 推广线索 ---------- */
  saasMe: ctx => ok(ctx.res, saas.getMeSummary(ctx.user.sub, ctx.query)),
  saasUpdateProfile: ctx => ok(ctx.res, saas.updateMyProfile(ctx.user.sub, ctx.body || {})),
  saasCreateOrder: ctx => created(ctx.res, saas.createOrder(ctx.user.sub, ctx.body || {})),
  saasRedeemCode: ctx => ok(ctx.res, saas.redeemCode(ctx.user.sub, (ctx.body && ctx.body.code) || '')),
  saasExportMyData: ctx => ok(ctx.res, saas.exportCoachData(ctx.user)),
  saasImportMyData: ctx => ok(ctx.res, saas.importCoachData(ctx.user, ctx.body || {})),
  saasReferral: ctx => ok(ctx.res, saas.getReferralSummary(ctx.user)),
  saasListLeads: ctx => ok(ctx.res, { items: saas.listCoachLeads(ctx.user) }),
  saasUpdateLead: ctx => ok(ctx.res, saas.updateCoachLead(ctx.user, ctx.params.id, ctx.body || {})),
  saasListShareLinks: ctx => ok(ctx.res, { items: saas.listShareLinks(ctx.user, ctx.query.studentId) }),
  saasCreateShareLink: ctx => created(ctx.res, saas.createShareLink(ctx.user, ctx.body || {})),
  saasRevokeShareLink: ctx => ok(ctx.res, saas.revokeShareLink(ctx.user, ctx.params.token)),

  /* ---------- 公开免登录：学员只读报告短链 / 教练名片 / 支付网关签名回调 ---------- */
  publicCoachCardJson: ctx => ok(ctx.res, saas.getPublicCoachCard(ctx.params.coachRef)),
  publicCoachCardHtml: ctx => {
    try {
      const html = saas.renderPublicCoachCardHtml(ctx.params.coachRef);
      ctx.res.setHeader('content-type', 'text/html; charset=utf-8');
      ctx.res.writeHead(200);
      ctx.res.end(html);
    } catch (e) {
      const status = (e && Number.isInteger(e.status)) ? e.status : 404;
      ctx.res.setHeader('content-type', 'text/html; charset=utf-8');
      ctx.res.writeHead(status);
      ctx.res.end(saas.renderPublicShareErrorHtml(e));
    }
  },
  submitCoachLead: ctx => created(ctx.res, saas.submitCoachLead(ctx.params.coachRef, ctx.body || {})),
  publicSharedReportJson: ctx => ok(ctx.res, saas.getPublicSharedReport(ctx.params.token)),
  publicSharedReportHtml: ctx => {
    try {
      const html = saas.renderPublicSharedReportHtml(ctx.params.token);
      ctx.res.setHeader('content-type', 'text/html; charset=utf-8');
      ctx.res.writeHead(200);
      ctx.res.end(html);
    } catch (e) {
      const status = (e && Number.isInteger(e.status)) ? e.status : 404;
      ctx.res.setHeader('content-type', 'text/html; charset=utf-8');
      ctx.res.writeHead(status);
      ctx.res.end(saas.renderPublicShareErrorHtml(e));
    }
  },
  publicPaymentWebhook: ctx => ok(ctx.res, saas.verifyPaymentWebhook(ctx.req.headers['x-payment-signature'], ctx.body || {})),

  /* ---------- 平台主理人运营后台 ---------- */
  adminOverview: ctx => ok(ctx.res, saas.getAdminOverview()),
  adminCreateUser: ctx => created(ctx.res, saas.adminCreateUser(ctx.body || {})),
  adminUpdateUser: ctx => ok(ctx.res, saas.adminUpdateUser(ctx.user.sub, ctx.params.id, ctx.body || {})),
  adminMarkOrderPaid: ctx => ok(ctx.res, saas.confirmOrderPaid(ctx.params.id, { ...(ctx.body || {}), actor: ctx.user.username })),
  adminCreateRedeemCodes: ctx => created(ctx.res, saas.adminCreateRedeemCodes(ctx.user, ctx.body || {})),

  students, plans, sessions, assessments
};
