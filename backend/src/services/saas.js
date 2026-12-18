'use strict';
const crypto = require('node:crypto');
const config = require('../config');
const { get, all, run, transaction } = require('../db/connection');
const { users, meta } = require('../repositories/misc');
const { HttpError } = require('../utils/response');
const { newId } = require('../utils/crypto');

const TS = () => new Date().toISOString();
const TRIAL_DAYS = Math.max(1, Number(process.env.SAAS_TRIAL_DAYS || 14));
const TRIAL_QUOTA = Math.max(1, Number(process.env.SAAS_TRIAL_QUOTA || 15));

const SUBSCRIPTION_CATALOG = [
  {
    code: 'free',
    name: '免费体验版',
    tier: 'free',
    priceCents: 0,
    priceLabel: '¥0 / 永久',
    durationDays: 0,
    studentQuota: 3,
    features: ['最多 3 名在训学员', '7 大技术类别 0–10 分评估', '6 维零道具体能测评', '60 分钟教案生成与 PDF 导出']
  },
  {
    code: 'pro_monthly',
    name: '独立教练专业版 · 月卡',
    tier: 'pro',
    priceCents: 9900,
    priceLabel: '¥99 / 月',
    durationDays: 30,
    studentQuota: 200,
    recommended: false,
    features: ['最多 200 名在训学员', 'PDF/网页报告自定义教练个人品牌与微信名片', '生成学员微信只读报告分享短链', '不限场馆排课与月度消课统计', '私有课程大纲定制']
  },
  {
    code: 'pro_yearly',
    name: '独立教练专业版 · 年卡',
    tier: 'pro',
    priceCents: 89900,
    priceLabel: '¥899 / 年',
    durationDays: 365,
    studentQuota: 200,
    recommended: true,
    features: ['包含专业月卡全部权益', '立省 ¥289（折合 ¥74.9/月）', '年度全部官方新大纲模块优先同步', '个人数据独立导出备份']
  },
  {
    code: 'club_yearly',
    name: '俱乐部/工作室版 · 年卡',
    tier: 'club',
    priceCents: 249900,
    priceLabel: '¥2499 / 年',
    durationDays: 365,
    studentQuota: 1000,
    recommended: false,
    features: ['最多 1000 名在训学员', '俱乐部统一品牌报告署名', '多场地综合消课数据看板', '专属技术顾问与迁移支持']
  }
];

function isPlatformAdmin(user) {
  return Boolean(user && user.role === 'admin');
}

function getCatalogPlan(code) {
  return SUBSCRIPTION_CATALOG.find(p => p.code === code) || null;
}

function getEntitlement(userOrId) {
  const uid = typeof userOrId === 'string' ? userOrId : (userOrId && (userOrId.sub || userOrId.id));
  if (!uid) return null;
  const u = users.findById(uid);
  if (!u || !u.is_active) return null;

  const isAdmin = u.role === 'admin';
  const tier = isAdmin ? 'admin' : (u.plan_tier || 'free');
  const expiresAt = u.plan_expires_at || null;
  const nowMs = Date.now();
  const expMs = expiresAt ? Date.parse(expiresAt) : null;
  const isExpired = Boolean(!isAdmin && tier !== 'free' && expMs && Number.isFinite(expMs) && expMs < nowMs);
  const daysLeft = expMs && Number.isFinite(expMs) ? Math.max(0, Math.ceil((expMs - nowMs) / 86400000)) : null;

  const activeRow = get('SELECT COUNT(*) AS c FROM students WHERE owner_user_id = ? AND deleted_at IS NULL', [u.id]);
  const activeStudents = activeRow ? Number(activeRow.c) : 0;
  const rawQuota = isAdmin ? 999999 : (Number(u.student_quota) || 3);
  const effectiveQuota = isAdmin ? 999999 : (isExpired ? 3 : rawQuota);

  const canWrite = isAdmin || (!isExpired && u.role !== 'viewer');
  const isPaidActive = isAdmin || (!isExpired && ['trial', 'pro', 'club'].includes(tier));

  return {
    user: users.public(u),
    isAdmin,
    tier,
    tierLabel: ({
      admin: '平台主理人（不限）',
      trial: '14 天专业试用版',
      free: '免费体验版',
      pro: '独立教练专业版',
      club: '俱乐部工作室版'
    })[tier] || tier,
    status: isAdmin ? 'admin' : (isExpired ? 'expired' : (tier === 'free' ? 'free' : 'active')),
    isExpired,
    expiresAt,
    daysLeft,
    activeStudents,
    studentQuota: effectiveQuota,
    canWrite,
    canAddStudent: canWrite && activeStudents < effectiveQuota,
    canCustomBrand: isPaidActive,
    canShareLink: isPaidActive
  };
}

function assertCanWrite(user, { creatingStudent = false } = {}) {
  if (!user) throw new HttpError(401, 'UNAUTHORIZED', '请先登录');
  if (isPlatformAdmin(user)) return getEntitlement(user.sub);
  const ent = getEntitlement(user.sub);
  if (!ent) throw new HttpError(401, 'ACCOUNT_DISABLED', '账号不可用');
  if (ent.user.role === 'viewer') throw new HttpError(403, 'FORBIDDEN', '只读账号无写入权限');
  if (ent.isExpired) {
    throw new HttpError(402, 'SUBSCRIPTION_EXPIRED', '您的会员/试用期已到期，当前为只读保护模式（历史档案与报告可正常查看/导出），续费或兑换激活码后即可继续编辑');
  }
  if (creatingStudent && ent.activeStudents >= ent.studentQuota) {
    throw new HttpError(402, 'QUOTA_EXCEEDED', `当前套餐最多支持 ${ent.studentQuota} 名在训学员（当前已有 ${ent.activeStudents} 名），请升级套餐或使用兑换码扩容`);
  }
  return ent;
}

function getCoachBrandForUser(userId) {
  if (!userId) return {};
  const u = users.findById(userId);
  if (!u) return {};
  const inviteCode = u.invite_code || users.ensureInviteCode(u.id);
  return {
    coachId: u.id,
    inviteCode: inviteCode || '',
    brandTitle: u.brand_title || u.display_name || '匹克球教练工作室',
    coachName: u.display_name || u.username || '',
    certification: u.certification || '',
    wechatId: u.wechat_id || '',
    homeCity: u.home_city || '',
    brandFooter: u.brand_footer || '',
    promoHeadline: u.promo_headline || '',
    promoVenues: u.promo_venues || ''
  };
}

function getMeSummary(userId, opts = {}) {
  users.ensureInviteCode(userId);
  const ent = getEntitlement(userId);
  if (!ent) throw new HttpError(404, 'USER_NOT_FOUND', '找不到账号信息');
  const orders = all(
    `SELECT * FROM subscription_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`,
    [userId]
  ).map(o => ({
    id: o.id,
    planCode: o.plan_code,
    amountCents: o.amount_cents,
    durationDays: o.duration_days,
    studentQuota: o.student_quota,
    paymentChannel: o.payment_channel,
    status: o.status,
    redeemCode: o.redeem_code || null,
    paidAt: o.paid_at || null,
    createdAt: o.created_at
  }));

  const curMonth = TS().slice(0, 7);
  const reqMonth = opts && opts.month ? String(opts.month).trim() : curMonth;
  const selectedMonth = /^\d{4}-\d{2}$/.test(reqMonth) ? reqMonth : curMonth;

  const monthRows = all(
    `SELECT DISTINCT substr(COALESCE(NULLIF(l.completed_at, ''), NULLIF(l.planned_date, '')), 1, 7) AS ym
     FROM training_plan_lessons l
     JOIN training_plans p ON p.id = l.plan_id
     WHERE p.owner_user_id = ? AND p.deleted_at IS NULL
       AND COALESCE(NULLIF(l.completed_at, ''), NULLIF(l.planned_date, '')) IS NOT NULL
     ORDER BY ym DESC`,
    [userId]
  ).map(r => r.ym).filter(ym => /^\d{4}-\d{2}$/.test(ym));
  const availableMonths = [...new Set([curMonth, selectedMonth, ...monthRows])].sort((a, b) => b.localeCompare(a));

  const venueStats = all(
    `SELECT COALESCE(NULLIF(l.venue_name, ''), NULLIF(p.venue_name, ''), '未指定场馆') AS venueName,
            COUNT(*) AS totalLessons,
            SUM(CASE WHEN l.status = 'completed' THEN 1 ELSE 0 END) AS completedLessons,
            SUM(COALESCE(l.minutes, 60)) AS totalMinutes,
            SUM(CASE WHEN l.status = 'completed' THEN COALESCE(l.minutes, 60) ELSE 0 END) AS completedMinutes,
            COALESCE(SUM(CASE WHEN l.status = 'completed' THEN (
              SELECT COUNT(*) FROM training_lesson_reviews r
              WHERE r.plan_lesson_id = l.id AND r.attend = 'present'
            ) ELSE 0 END), 0) AS studentAttendances
     FROM training_plan_lessons l
     JOIN training_plans p ON p.id = l.plan_id
     WHERE p.owner_user_id = ? AND p.deleted_at IS NULL
       AND substr(COALESCE(NULLIF(l.completed_at, ''), NULLIF(l.planned_date, '')), 1, 7) = ?
     GROUP BY venueName
     ORDER BY completedLessons DESC, totalLessons DESC`,
    [userId, selectedMonth]
  ).map(v => ({
    venueName: v.venueName,
    totalLessons: Number(v.totalLessons) || 0,
    completedLessons: Number(v.completedLessons) || 0,
    totalMinutes: Number(v.totalMinutes) || 0,
    completedMinutes: Number(v.completedMinutes) || 0,
    completedHours: Math.round(((Number(v.completedMinutes) || 0) / 60) * 10) / 10,
    studentAttendances: Number(v.studentAttendances) || 0
  }));

  const knownVenues = all(
    `SELECT DISTINCT v FROM (
       SELECT NULLIF(TRIM(venue_name), '') AS v FROM students WHERE owner_user_id = ? AND deleted_at IS NULL
       UNION
       SELECT NULLIF(TRIM(venue_name), '') AS v FROM training_plans WHERE owner_user_id = ? AND deleted_at IS NULL
       UNION
       SELECT NULLIF(TRIM(l.venue_name), '') AS v FROM training_plan_lessons l JOIN training_plans p ON p.id = l.plan_id WHERE p.owner_user_id = ? AND p.deleted_at IS NULL
     ) WHERE v IS NOT NULL ORDER BY v ASC`,
    [userId, userId, userId]
  ).map(r => r.v);

  const leadAgg = get(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS newCount FROM coach_leads WHERE owner_user_id = ?`,
    [userId]
  ) || { total: 0, newCount: 0 };

  const invitedRow = get(`SELECT COUNT(*) AS c FROM users WHERE invited_by_user_id = ? AND deleted_at IS NULL`, [userId]);
  const invitedCount = invitedRow ? Number(invitedRow.c) : 0;

  return {
    entitlement: ent,
    catalog: SUBSCRIPTION_CATALOG,
    orders,
    selectedMonth,
    availableMonths,
    venueStats,
    knownVenues,
    leadsSummary: {
      total: Number(leadAgg.total) || 0,
      newCount: Number(leadAgg.newCount) || 0
    },
    referralSummary: {
      inviteCode: ent.user.inviteCode || '',
      invitedCount,
      bonusDaysPerInvite: 7,
      bonusDaysEarned: invitedCount * 7
    }
  };
}

function updateMyProfile(userId, payload) {
  const u = users.findById(userId);
  if (!u) throw new HttpError(404, 'USER_NOT_FOUND', '账号不存在');
  const cleanStr = (val, maxLen, label, cur) => {
    if (val === undefined) return cur || null;
    const s = String(val == null ? '' : val).trim();
    if (s.length > maxLen) throw new HttpError(422, 'VALIDATION_ERROR', `${label}长度不能超过 ${maxLen} 字`);
    return s || null;
  };
  const displayName = cleanStr(payload.displayName, 60, '教练/工作室名称', u.display_name) || u.username;
  const phone = cleanStr(payload.phone, 40, '联系电话', u.phone);
  const certification = cleanStr(payload.certification, 80, '教练资质认证', u.certification);
  const wechatId = cleanStr(payload.wechatId, 60, '微信号', u.wechat_id);
  const homeCity = cleanStr(payload.homeCity, 60, '常驻城市', u.home_city);
  const brandTitle = cleanStr(payload.brandTitle, 80, '报告抬头品牌', u.brand_title);
  const brandFooter = cleanStr(payload.brandFooter, 160, '报告页脚签名', u.brand_footer);
  const promoHeadline = cleanStr(payload.promoHeadline, 120, '推广主打语', u.promo_headline);
  const promoVenues = cleanStr(payload.promoVenues, 240, '常驻推广场馆', u.promo_venues);

  run(
    `UPDATE users SET display_name=?, phone=?, certification=?, wechat_id=?, home_city=?, brand_title=?, brand_footer=?, promo_headline=?, promo_venues=?, updated_at=? WHERE id=?`,
    [displayName, phone, certification, wechatId, homeCity, brandTitle, brandFooter, promoHeadline, promoVenues, TS(), userId]
  );
  return getMeSummary(userId);
}

function createOrder(userId, payload) {
  const plan = getCatalogPlan(payload.planCode);
  if (!plan || plan.priceCents <= 0) {
    throw new HttpError(422, 'INVALID_PLAN', '请选择有效的付费订阅套餐');
  }
  const channel = ['wechat_native', 'alipay', 'manual_transfer'].includes(payload.paymentChannel)
    ? payload.paymentChannel
    : 'wechat_native';
  const id = newId('ORD');
  const ts = TS();
  run(
    `INSERT INTO subscription_orders (id, user_id, plan_code, amount_cents, duration_days, student_quota, payment_channel, status, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [id, userId, plan.code, plan.priceCents, plan.durationDays, plan.studentQuota, channel, payload.note ? String(payload.note).slice(0, 200) : null, ts, ts]
  );
  const row = get('SELECT * FROM subscription_orders WHERE id = ?', [id]);
  return {
    order: {
      id: row.id,
      planCode: row.plan_code,
      planName: plan.name,
      amountCents: row.amount_cents,
      durationDays: row.duration_days,
      studentQuota: row.student_quota,
      paymentChannel: row.payment_channel,
      status: row.status,
      payQrPayload: `pkbpay://${channel}/${row.id}?amt=${row.amount_cents}`,
      createdAt: row.created_at
    }
  };
}

function applyPlanExtension(userId, { tier, durationDays, studentQuota }) {
  const u = users.findById(userId);
  if (!u) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
  const nowMs = Date.now();
  const curExpMs = u.plan_expires_at ? Date.parse(u.plan_expires_at) : 0;
  const baseMs = Number.isFinite(curExpMs) && curExpMs > nowMs ? curExpMs : nowMs;
  const nextExp = new Date(baseMs + Math.max(1, Number(durationDays) || 30) * 86400000).toISOString();
  const nextQuota = u.role === 'admin' ? 999999 : Math.max(Number(u.student_quota) || 3, Number(studentQuota) || 200);
  const nextTier = u.role === 'admin' ? 'admin' : (tier || 'pro');
  run(
    `UPDATE users SET plan_tier = ?, plan_expires_at = ?, student_quota = ?, updated_at = ? WHERE id = ?`,
    [nextTier, nextExp, nextQuota, TS(), userId]
  );
}

function confirmOrderPaid(orderId, { externalTradeNo = '', note = '', actor = 'system' } = {}) {
  const ord = get('SELECT * FROM subscription_orders WHERE id = ?', [orderId]);
  if (!ord) throw new HttpError(404, 'ORDER_NOT_FOUND', '订单不存在');
  if (ord.status === 'paid') {
    return { order: ord, idempotent: true, entitlement: getEntitlement(ord.user_id) };
  }
  if (ord.status !== 'pending') {
    throw new HttpError(409, 'INVALID_ORDER_STATE', `订单状态为 ${ord.status}，无法完成支付入账`);
  }
  const plan = getCatalogPlan(ord.plan_code);
  const ts = TS();
  transaction(() => {
    run(
      `UPDATE subscription_orders SET status = 'paid', external_trade_no = ?, note = COALESCE(?, note), paid_at = ?, updated_at = ? WHERE id = ?`,
      [externalTradeNo ? String(externalTradeNo).slice(0, 80) : `TXN-${actor}-${Date.now()}`, note ? String(note).slice(0, 200) : null, ts, ts, orderId]
    );
    applyPlanExtension(ord.user_id, {
      tier: plan ? plan.tier : 'pro',
      durationDays: ord.duration_days,
      studentQuota: ord.student_quota
    });
  });
  return {
    order: get('SELECT * FROM subscription_orders WHERE id = ?', [orderId]),
    idempotent: false,
    entitlement: getEntitlement(ord.user_id)
  };
}

function verifyPaymentWebhook(signatureHeader, body) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET || config.jwtSecret;
  if (!signatureHeader || !body || !body.orderId) {
    throw new HttpError(401, 'INVALID_WEBHOOK_SIGNATURE', '支付回调签名缺失');
  }
  const expected = crypto.createHmac('sha256', secret)
    .update(`${body.orderId}:${body.amountCents || ''}:${body.externalTradeNo || ''}`)
    .digest('hex');
  const a = Buffer.from(String(signatureHeader).trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(401, 'INVALID_WEBHOOK_SIGNATURE', '支付回调验签失败');
  }
  const ord = get('SELECT * FROM subscription_orders WHERE id = ?', [body.orderId]);
  if (!ord) throw new HttpError(404, 'ORDER_NOT_FOUND', '订单不存在');
  if (body.amountCents != null && Number(body.amountCents) !== ord.amount_cents) {
    throw new HttpError(422, 'AMOUNT_MISMATCH', '回调金额与订单不一致');
  }
  return confirmOrderPaid(ord.id, { externalTradeNo: body.externalTradeNo || '', actor: 'webhook' });
}

function redeemCode(userId, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || code.length > 40) {
    throw new HttpError(422, 'INVALID_REDEEM_CODE', '请输入有效的激活/兑换码');
  }
  const rec = get('SELECT * FROM redeem_codes WHERE code = ?', [code]);
  if (!rec) throw new HttpError(404, 'REDEEM_CODE_NOT_FOUND', '兑换码不存在或已失效');
  if (rec.expires_at && Date.parse(rec.expires_at) < Date.now()) {
    throw new HttpError(422, 'REDEEM_CODE_EXPIRED', '该兑换码已过有效期');
  }
  if (rec.used_count >= rec.max_uses) {
    throw new HttpError(409, 'REDEEM_CODE_EXHAUSTED', '该兑换码已被使用完');
  }
  const dup = get('SELECT 1 FROM redeem_code_usages WHERE code = ? AND user_id = ?', [code, userId]);
  if (dup) {
    throw new HttpError(409, 'ALREADY_REDEEMED', '您已使用过该兑换码，不可重复兑换');
  }

  const plan = getCatalogPlan(rec.plan_code);
  const ordId = newId('ORD');
  const ts = TS();
  transaction(() => {
    run(
      `INSERT INTO subscription_orders (id, user_id, plan_code, amount_cents, duration_days, student_quota, payment_channel, status, redeem_code, paid_at, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, 'redeem_code', 'paid', ?, ?, ?, ?)`,
      [ordId, userId, rec.plan_code, rec.duration_days, rec.student_quota, code, ts, ts, ts]
    );
    run(`UPDATE redeem_codes SET used_count = used_count + 1 WHERE code = ?`, [code]);
    run(`INSERT INTO redeem_code_usages (code, user_id, order_id, used_at) VALUES (?, ?, ?, ?)`, [code, userId, ordId, ts]);
    applyPlanExtension(userId, {
      tier: plan ? plan.tier : 'pro',
      durationDays: rec.duration_days,
      studentQuota: rec.student_quota
    });
  });

  return {
    redeemed: true,
    code,
    durationDays: rec.duration_days,
    entitlement: getEntitlement(userId)
  };
}

/* ---------- 报告只读分享链接 ---------- */
function createShareLink(user, payload) {
  const ent = assertCanWrite(user);
  if (!ent.canShareLink) {
    throw new HttpError(402, 'UPGRADE_REQUIRED', '当前免费版暂不支持在线分享链接，请升级至专业版或激活体验卡');
  }
  const studentId = String(payload.studentId || '').trim();
  const stu = get('SELECT * FROM students WHERE id = ? AND deleted_at IS NULL', [studentId]);
  if (!stu) throw new HttpError(404, 'STUDENT_NOT_FOUND', '学员不存在');
  if (!isPlatformAdmin(user) && stu.owner_user_id !== user.sub) {
    throw new HttpError(403, 'FORBIDDEN', '无权为其他教练的学员创建分享链接');
  }
  const reportType = ['fitness', 'lesson'].includes(payload.reportType) ? payload.reportType : 'tech';
  let planId = null;
  let planLessonId = null;
  let snapshotId = payload.snapshotId ? String(payload.snapshotId) : null;

  if (reportType === 'lesson') {
    planId = String(payload.planId || '').trim();
    planLessonId = String(payload.planLessonId || '').trim();
    if (!planId || !planLessonId) {
      throw new HttpError(422, 'INVALID_SHARE_PARAMS', '生成单节课后成长小报需指定 planId 与 planLessonId');
    }
    const plan = get('SELECT * FROM training_plans WHERE id = ? AND deleted_at IS NULL', [planId]);
    if (!plan || (!isPlatformAdmin(user) && plan.owner_user_id !== user.sub)) {
      throw new HttpError(403, 'FORBIDDEN', '无权分享该教学计划课次');
    }
    const lesson = get('SELECT * FROM training_plan_lessons WHERE id = ? AND plan_id = ?', [planLessonId, planId]);
    if (!lesson) throw new HttpError(404, 'LESSON_NOT_FOUND', '找不到指定课次');
    const review = get('SELECT * FROM training_lesson_reviews WHERE plan_lesson_id = ? AND student_id = ?', [planLessonId, stu.id]);
    if (!review && lesson.status !== 'completed') {
      throw new HttpError(422, 'LESSON_NOT_COMPLETED', '该课次尚未完成打卡，请先完课后再分享课后小报');
    }
    if (review && review.report_snapshot_id && !snapshotId) {
      snapshotId = review.report_snapshot_id;
    }
  }

  const days = Math.max(1, Math.min(365, Number(payload.expiresDays) || 30));
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
  const token = crypto.randomBytes(16).toString('base64url');
  const ts = TS();

  run(
    `INSERT INTO report_share_links (token, owner_user_id, student_id, report_type, snapshot_id, plan_id, plan_lesson_id, expires_at, is_revoked, view_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    [token, stu.owner_user_id || user.sub, stu.id, reportType, snapshotId, planId, planLessonId, expiresAt, ts]
  );

  return {
    token,
    reportType,
    planId,
    planLessonId,
    expiresAt,
    sharePath: `/s/${token}`,
    apiPath: `/api/v1/public/reports/${token}`,
    mpPagePath: `/pages/share-report/share-report?token=${token}`
  };
}

function listShareLinks(user, studentId) {
  const params = [];
  let sql = 'SELECT * FROM report_share_links WHERE is_revoked = 0';
  if (!isPlatformAdmin(user)) {
    sql += ' AND owner_user_id = ?';
    params.push(user.sub);
  }
  if (studentId) {
    sql += ' AND student_id = ?';
    params.push(studentId);
  }
  sql += ' ORDER BY created_at DESC LIMIT 50';
  return all(sql, params).map(r => ({
    token: r.token,
    studentId: r.student_id,
    reportType: r.report_type,
    snapshotId: r.snapshot_id,
    planId: r.plan_id || null,
    planLessonId: r.plan_lesson_id || null,
    expiresAt: r.expires_at,
    viewCount: r.view_count,
    sharePath: `/s/${r.token}`,
    mpPagePath: `/pages/share-report/share-report?token=${r.token}`,
    createdAt: r.created_at
  }));
}

function revokeShareLink(user, token) {
  const row = get('SELECT * FROM report_share_links WHERE token = ?', [token]);
  if (!row) throw new HttpError(404, 'SHARE_NOT_FOUND', '分享链接不存在');
  if (!isPlatformAdmin(user) && row.owner_user_id !== user.sub) {
    throw new HttpError(403, 'FORBIDDEN', '无权撤销他人的分享链接');
  }
  run('UPDATE report_share_links SET is_revoked = 1 WHERE token = ?', [token]);
  return { revoked: true };
}

function getPublicSharedReport(token) {
  const row = get('SELECT * FROM report_share_links WHERE token = ?', [token]);
  if (!row || row.is_revoked) {
    throw new HttpError(404, 'SHARE_NOT_FOUND', '该报告分享链接不存在或已被教练关闭');
  }
  if (row.expires_at && Date.parse(row.expires_at) < Date.now()) {
    throw new HttpError(410, 'SHARE_EXPIRED', '该报告分享链接已过期，请联系教练重新生成');
  }
  const v3StudentReports = require('./v3-student-reports');
  const v3Curriculum = require('./v3-curriculum');
  const full = v3StudentReports.getStudentFullReport(row.student_id);
  run('UPDATE report_share_links SET view_count = view_count + 1 WHERE token = ?', [token]);

  // 脱敏：剥离学员手机号与内部备注，只展示教学报告必要信息与教练品牌名片
  const sanitizedStudent = {
    id: full.student.id,
    name: full.student.name,
    gender: full.student.gender,
    fitnessAgeGroup: full.student.fitnessAgeGroup,
    racketBg: full.student.racketBg,
    target: full.student.target,
    injury: full.student.injury
  };
  const brand = getCoachBrandForUser(row.owner_user_id);

  let lessonCard = null;
  if (row.report_type === 'lesson' && row.plan_lesson_id) {
    const lessonRow = get('SELECT * FROM training_plan_lessons WHERE id = ?', [row.plan_lesson_id]);
    const planRow = row.plan_id ? get('SELECT * FROM training_plans WHERE id = ?', [row.plan_id]) : null;
    const reviewRow = get('SELECT * FROM training_lesson_reviews WHERE plan_lesson_id = ? AND student_id = ?', [row.plan_lesson_id, row.student_id]);
    const cfg = v3Curriculum.getConfig(row.owner_user_id ? { sub: row.owner_user_id, role: 'coach' } : undefined);
    const modSnap = lessonRow ? JSON.parse(lessonRow.module_snapshot_json || '{}') : {};
    const applied = reviewRow ? JSON.parse(reviewRow.module_scores_json || '{}') : {};
    const prev = reviewRow && reviewRow.prev_scores_json ? JSON.parse(reviewRow.prev_scores_json) : null;

    const modByCode = new Map((cfg.modules || []).map(m => [m.code, m]));
    const practicedModules = Object.keys(applied).map(code => {
      const mMeta = modByCode.get(code) || (code === modSnap.code ? modSnap : { title: code });
      const hasPrev = Boolean(prev && prev[code] !== undefined);
      return {
        code,
        title: mMeta.title || code,
        before: hasPrev ? Number(prev[code]) : 0,
        after: Number(applied[code]) || 0,
        hasPrev
      };
    });

    const nextRow = lessonRow && row.plan_id
      ? get(
        `SELECT seq, module_code, module_snapshot_json, planned_date, start_time, venue_name
         FROM training_plan_lessons
         WHERE plan_id = ? AND seq > ? AND status = 'planned'
         ORDER BY seq ASC LIMIT 1`,
        [row.plan_id, lessonRow.seq]
      )
      : null;
    const nextSnap = nextRow ? JSON.parse(nextRow.module_snapshot_json || '{}') : null;
    const snapUsed = (row.snapshot_id && full.snapshots.find(s => s.id === row.snapshot_id)) || full.latestSnapshot;
    const modsList = (snapUsed && snapUsed.modules) || (full.liveAssessment && full.liveAssessment.modules) || [];
    const masteredCount = modsList.filter(m => Number(m.score) >= 2).length;

    lessonCard = {
      planId: row.plan_id,
      planLessonId: row.plan_lesson_id,
      planName: planRow ? planRow.name : '',
      seq: lessonRow ? lessonRow.seq : 1,
      moduleCode: lessonRow ? lessonRow.module_code : '',
      moduleTitle: modSnap.title || (lessonRow ? lessonRow.module_code : ''),
      venueName: (lessonRow && lessonRow.venue_name) || (planRow && planRow.venue_name) || '',
      minutes: lessonRow ? lessonRow.minutes : 60,
      completedDate: (lessonRow && (lessonRow.completed_at || lessonRow.planned_date)) || row.created_at,
      coachNote: (lessonRow && lessonRow.coach_note) || '',
      attend: reviewRow ? reviewRow.attend : 'present',
      rpe: reviewRow ? reviewRow.rpe : null,
      homework: reviewRow ? (reviewRow.homework || '') : '',
      feedback: reviewRow ? (reviewRow.feedback || '') : '',
      practicedModules,
      overallScore: snapUsed ? Number(snapUsed.overallScore) : Number((full.liveAssessment && full.liveAssessment.overallScore) || 0),
      masteredCount,
      totalModules: modsList.length || 34,
      nextLesson: nextRow ? {
        seq: nextRow.seq,
        moduleCode: nextRow.module_code,
        moduleTitle: (nextSnap && nextSnap.title) || nextRow.module_code,
        plannedDate: nextRow.planned_date || null,
        startTime: nextRow.start_time || (planRow && planRow.default_start_time) || null,
        venueName: nextRow.venue_name || (planRow && planRow.venue_name) || ''
      } : null
    };
  }

  return {
    reportType: row.report_type,
    sharedAt: row.created_at,
    expiresAt: row.expires_at,
    coachBrand: brand,
    student: sanitizedStudent,
    lessonCard,
    snapshots: full.snapshots,
    latestSnapshot: row.snapshot_id
      ? (full.snapshots.find(s => s.id === row.snapshot_id) || full.latestSnapshot)
      : full.latestSnapshot,
    liveAssessment: full.liveAssessment,
    latestFitness: full.latestFitness,
    fitnessHistory: full.fitnessHistory
  };
}

function renderPublicSharedReportHtml(token) {
  const reportPdf = require('../../../frontend/report-pdf');
  const v3Curriculum = require('./v3-curriculum');
  const v3Fitness = require('./v3-fitness');
  const data = getPublicSharedReport(token);
  const row = get('SELECT owner_user_id FROM report_share_links WHERE token = ?', [token]);
  const cfg = v3Curriculum.getConfig(row && row.owner_user_id ? { sub: row.owner_user_id, role: 'coach' } : undefined);
  const bat = v3Fitness.getBattery();
  const ageMeta = (bat.ageGroups || []).find(a => a.id === data.student.fitnessAgeGroup);
  const ageGroupName = ageMeta ? ageMeta.name : (data.student.fitnessAgeGroup || '成人');

  const scoreLabels = {};
  for (const x of (cfg.scoringScale || cfg.scoreScale || [])) {
    const sc = x.score != null ? x.score : x.value;
    if (sc != null) scoreLabels[Number(sc)] = `${sc}·${x.label}`;
  }

  if (data.reportType === 'lesson') {
    return reportPdf.buildLessonReportHtml({
      report: data,
      student: data.student,
      brand: data.coachBrand,
      lessonCard: data.lessonCard,
      scoreLabels: Object.keys(scoreLabels).length ? scoreLabels : undefined
    });
  }
  if (data.reportType === 'fitness') {
    if (!data.latestFitness) {
      throw new HttpError(404, 'FITNESS_REPORT_EMPTY', '该学员暂无可分享的体能测评记录');
    }
    return reportPdf.buildFitnessReportHtml({
      report: data,
      brand: data.coachBrand,
      fitness: data.latestFitness,
      ageGroupName
    });
  }
  const snap = data.latestSnapshot;
  const baseline = data.snapshots && data.snapshots.length > 1 ? data.snapshots[data.snapshots.length - 1] : null;
  return reportPdf.buildTechnicalReportHtml({
    report: data,
    brand: data.coachBrand,
    currentSnapshot: snap,
    prevSnapshot: baseline && snap && baseline.id !== snap.id ? baseline : null,
    ageGroupName,
    beginnerCollapse: true,
    scoreLabels: Object.keys(scoreLabels).length ? scoreLabels : undefined
  });
}

function renderPublicShareErrorHtml(err) {
  const title = err && err.status === 410 ? '分享链接已过期' : '报告分享链接不可用';
  const msg = String((err && err.message) || '该报告分享链接不存在、已被教练撤销或已过期').replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
.card{max-width:440px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:26px 24px;box-shadow:0 10px 30px rgba(15,23,42,.06);text-align:center}
.tag{display:inline-block;padding:4px 10px;border-radius:99px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:600;margin-bottom:10px}
h1{margin:6px 0 10px;font-size:20px}p{margin:0;color:#475569;font-size:14px;line-height:1.6}
</style></head><body><div class="card"><span class="tag">匹克球学员报告分享</span><h1>${title}</h1><p>${msg}</p></div></body></html>`;
}

/* ---------- 同行邀请裂变奖励 & 教练个人备份导入导出 ---------- */
function applyReferralBonus(inviterUserId, invitedUserId) {
  if (!inviterUserId || !invitedUserId || inviterUserId === invitedUserId) return null;
  const inviter = users.findById(inviterUserId);
  if (!inviter || !inviter.is_active) return null;
  const refMarker = `REF-${invitedUserId}`;
  const exists = get('SELECT id FROM subscription_orders WHERE user_id = ? AND redeem_code = ?', [inviterUserId, refMarker]);
  if (exists) return null;

  const ordId = newId('ORD');
  const ts = TS();
  const bonusDays = 7;
  transaction(() => {
    run(
      `INSERT INTO subscription_orders (id, user_id, plan_code, amount_cents, duration_days, student_quota, payment_channel, status, redeem_code, note, paid_at, created_at, updated_at)
       VALUES (?, ?, 'pro_monthly', 0, ?, ?, 'referral', 'paid', ?, ?, ?, ?, ?)`,
      [ordId, inviterUserId, bonusDays, Math.max(Number(inviter.student_quota) || 15, 30), refMarker, `同行推荐奖励（受邀账号 ${invitedUserId}）`, ts, ts, ts]
    );
    applyPlanExtension(inviterUserId, {
      tier: inviter.plan_tier === 'free' ? 'trial' : inviter.plan_tier,
      durationDays: bonusDays,
      studentQuota: Math.max(Number(inviter.student_quota) || 15, 30)
    });
  });
  return { bonusDays, orderId: ordId };
}

function getReferralSummary(user) {
  const uid = user.sub;
  const inviteCode = users.ensureInviteCode(uid);
  const invitedRows = all(
    `SELECT id, username, display_name, home_city, created_at
     FROM users WHERE invited_by_user_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC LIMIT 30`,
    [uid]
  );
  return {
    inviteCode,
    invitedCount: invitedRows.length,
    bonusDaysPerInvite: 7,
    bonusDaysEarned: invitedRows.length * 7,
    publicCardPath: `/c/${inviteCode}`,
    mpPromoPath: `/pages/promo-card/promo-card?coach=${inviteCode}`,
    mpRegisterPath: `/pages/login/login?mode=register&invite=${inviteCode}`,
    invitedCoaches: invitedRows.map(r => ({
      id: r.id,
      displayName: r.display_name || r.username,
      homeCity: r.home_city || '',
      createdAt: r.created_at
    }))
  };
}

function exportCoachData(user) {
  const uid = user.sub;
  const students = all('SELECT * FROM students WHERE owner_user_id = ? AND deleted_at IS NULL', [uid]);
  const stuIds = students.map(s => s.id);
  const plans = all('SELECT * FROM training_plans WHERE owner_user_id = ? AND deleted_at IS NULL', [uid]);
  const planIds = plans.map(p => p.id);
  const inClause = (ids) => ids.length ? ids.map(() => '?').join(',') : null;

  const stuIn = inClause(stuIds);
  const planIn = inClause(planIds);

  return {
    schemaVersion: '3.2',
    exportedAt: TS(),
    ownerUser: users.public(users.findById(uid)),
    students,
    studentModuleScores: stuIn ? all(`SELECT * FROM student_module_scores WHERE student_id IN (${stuIn})`, stuIds) : [],
    studentFitnessReports: stuIn ? all(`SELECT * FROM student_fitness_reports WHERE student_id IN (${stuIn})`, stuIds) : [],
    studentReportSnapshots: stuIn ? all(`SELECT * FROM student_report_snapshots WHERE student_id IN (${stuIn})`, stuIds) : [],
    trainingPlans: plans,
    trainingPlanStudents: planIn ? all(`SELECT * FROM training_plan_students WHERE plan_id IN (${planIn})`, planIds) : [],
    trainingPlanLessons: planIn ? all(`SELECT * FROM training_plan_lessons WHERE plan_id IN (${planIn})`, planIds) : [],
    trainingLessonReviews: planIn ? all(`SELECT * FROM training_lesson_reviews WHERE plan_id IN (${planIn})`, planIds) : []
  };
}

function importCoachData(user, payload) {
  const ent = assertCanWrite(user);
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.students)) {
    throw new HttpError(422, 'INVALID_BACKUP', '备份 JSON 格式无效：缺少 students 数组');
  }
  const uid = user.sub;
  const ts = TS();
  const inStudents = payload.students.filter(s => s && s.id && s.name);
  const inPlans = Array.isArray(payload.trainingPlans) ? payload.trainingPlans.filter(p => p && p.id && p.name) : [];

  // 1. 跨租户防篡改校验
  for (const s of inStudents) {
    const existing = get('SELECT owner_user_id FROM students WHERE id = ?', [String(s.id)]);
    if (existing && existing.owner_user_id && existing.owner_user_id !== uid && !isPlatformAdmin(user)) {
      throw new HttpError(403, 'FORBIDDEN', `学员 ID ${s.id} 归属于其他教练，禁止覆盖`);
    }
  }
  for (const p of inPlans) {
    const existing = get('SELECT owner_user_id FROM training_plans WHERE id = ?', [String(p.id)]);
    if (existing && existing.owner_user_id && existing.owner_user_id !== uid && !isPlatformAdmin(user)) {
      throw new HttpError(403, 'FORBIDDEN', `教学计划 ID ${p.id} 归属于其他教练，禁止覆盖`);
    }
  }

  // 2. 校验导入后在训学员数是否超过套餐配额
  if (!isPlatformAdmin(user)) {
    const existingActiveIds = new Set(
      all('SELECT id FROM students WHERE owner_user_id = ? AND deleted_at IS NULL', [uid]).map(r => r.id)
    );
    for (const s of inStudents) {
      if (!s.deleted_at) existingActiveIds.add(String(s.id));
    }
    if (existingActiveIds.size > ent.studentQuota) {
      throw new HttpError(402, 'QUOTA_EXCEEDED', `导入后在训学员总数（${existingActiveIds.size}名）超出当前套餐配额（${ent.studentQuota}名），请先升级套餐或精简备份`);
    }
  }

  const allowedStuIds = new Set(all('SELECT id FROM students WHERE owner_user_id = ?', [uid]).map(r => r.id));
  for (const s of inStudents) allowedStuIds.add(String(s.id));

  const allowedPlanIds = new Set(all('SELECT id FROM training_plans WHERE owner_user_id = ?', [uid]).map(r => r.id));
  for (const p of inPlans) allowedPlanIds.add(String(p.id));

  let importedStudents = 0, importedScores = 0, importedFitness = 0, importedSnapshots = 0, importedPlans = 0, importedLessons = 0, importedReviews = 0;

  transaction(() => {
    for (const s of inStudents) {
      const ownerId = isPlatformAdmin(user) && s.owner_user_id ? String(s.owner_user_id) : uid;
      run(
        `INSERT INTO students
          (id, name, phone, age_group, stage, size_label, total, used, expire_date, injury_note, tech_score, fit_score, goal, status, note, created_at, updated_at, deleted_at, gender, birth_year, fitness_age_group, racket_bg, owner_user_id, venue_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, phone=excluded.phone, age_group=excluded.age_group, stage=excluded.stage,
           size_label=excluded.size_label, total=excluded.total, used=excluded.used, expire_date=excluded.expire_date,
           injury_note=excluded.injury_note, tech_score=excluded.tech_score, fit_score=excluded.fit_score,
           goal=excluded.goal, status=excluded.status, note=excluded.note, updated_at=excluded.updated_at,
           deleted_at=excluded.deleted_at, gender=excluded.gender, birth_year=excluded.birth_year,
           fitness_age_group=excluded.fitness_age_group, racket_bg=excluded.racket_bg, venue_name=excluded.venue_name`,
        [
          String(s.id), String(s.name), s.phone || null, s.age_group || 'adult', Number(s.stage) || 1,
          s.size_label || '1v1', Number(s.total) || 12, Number(s.used) || 0, s.expire_date || null,
          s.injury_note || null, s.tech_score != null ? Number(s.tech_score) : null, s.fit_score != null ? Number(s.fit_score) : null,
          s.goal || null, s.status || '在训', s.note || null, s.created_at || ts, ts, s.deleted_at || null,
          s.gender === 'female' ? 'female' : 'male', s.birth_year != null ? Number(s.birth_year) : null,
          s.fitness_age_group || 'a18', s.racket_bg || null, ownerId, s.venue_name || null
        ]
      );
      importedStudents++;
    }

    for (const sc of (Array.isArray(payload.studentModuleScores) ? payload.studentModuleScores : [])) {
      if (!sc || !allowedStuIds.has(String(sc.student_id)) || !sc.module_code) continue;
      run(
        `INSERT INTO student_module_scores (student_id, module_code, score, practice_count, last_practiced_at, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_id, module_code) DO UPDATE SET
           score=excluded.score, practice_count=excluded.practice_count, last_practiced_at=excluded.last_practiced_at, note=excluded.note, updated_at=excluded.updated_at`,
        [String(sc.student_id), String(sc.module_code), Math.max(0, Math.min(5, Number(sc.score) || 0)), Number(sc.practice_count) || 0, sc.last_practiced_at || null, sc.note || null, sc.updated_at || ts]
      );
      importedScores++;
    }

    for (const f of (Array.isArray(payload.studentFitnessReports) ? payload.studentFitnessReports : [])) {
      if (!f || !f.id || !allowedStuIds.has(String(f.student_id))) continue;
      run(
        `INSERT INTO student_fitness_reports
          (id, student_id, test_date, gender, age_group, raw_json, dimensions_json, total_index, weak_dims_json, training_hints_json, safety_notes_json, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           test_date=excluded.test_date, raw_json=excluded.raw_json, dimensions_json=excluded.dimensions_json,
           total_index=excluded.total_index, weak_dims_json=excluded.weak_dims_json, training_hints_json=excluded.training_hints_json,
           safety_notes_json=excluded.safety_notes_json, note=excluded.note`,
        [
          String(f.id), String(f.student_id), f.test_date || ts.slice(0, 10), f.gender || 'male', f.age_group || 'a18',
          f.raw_json || '{}', f.dimensions_json || '[]', f.total_index != null ? Number(f.total_index) : 0,
          f.weak_dims_json || '[]', f.training_hints_json || '[]', f.safety_notes_json || '[]', f.note || null, f.created_at || ts
        ]
      );
      importedFitness++;
    }

    for (const sn of (Array.isArray(payload.studentReportSnapshots) ? payload.studentReportSnapshots : [])) {
      if (!sn || !sn.id || !allowedStuIds.has(String(sn.student_id))) continue;
      run(
        `INSERT INTO student_report_snapshots
          (id, student_id, trigger_type, plan_id, plan_lesson_id, curriculum_version, overall_score, categories_json, modules_json, fitness_json, summary_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           overall_score=excluded.overall_score, categories_json=excluded.categories_json, modules_json=excluded.modules_json,
           fitness_json=excluded.fitness_json, summary_note=excluded.summary_note`,
        [
          String(sn.id), String(sn.student_id), ['baseline', 'lesson_review', 'fitness_update', 'manual'].includes(sn.trigger_type) ? sn.trigger_type : 'manual',
          sn.plan_id || null, sn.plan_lesson_id || null, sn.curriculum_version || '3.0',
          Number(sn.overall_score) || 0, sn.categories_json || '[]', sn.modules_json || '[]',
          sn.fitness_json || null, sn.summary_note || null, sn.created_at || ts
        ]
      );
      importedSnapshots++;
    }

    for (const p of inPlans) {
      const ownerId = isPlatformAdmin(user) && p.owner_user_id ? String(p.owner_user_id) : uid;
      run(
        `INSERT INTO training_plans
          (id, owner_user_id, name, package_type, total_lessons, used_lessons, default_minutes, default_start_time, interval_days, track_mode, venue_name, venue_address, status, curriculum_version, note, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, package_type=excluded.package_type, total_lessons=excluded.total_lessons, used_lessons=excluded.used_lessons,
           default_minutes=excluded.default_minutes, default_start_time=excluded.default_start_time, interval_days=excluded.interval_days,
           track_mode=excluded.track_mode, venue_name=excluded.venue_name, venue_address=excluded.venue_address, status=excluded.status,
           note=excluded.note, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at`,
        [
          String(p.id), ownerId, String(p.name), ['solo', 'small', 'large'].includes(p.package_type) ? p.package_type : 'solo',
          Math.max(1, Number(p.total_lessons) || 12), Number(p.used_lessons) || 0, Math.max(30, Number(p.default_minutes) || 60),
          p.default_start_time || null, Math.max(1, Number(p.interval_days) || 7), p.track_mode || 'basic_first',
          p.venue_name || null, p.venue_address || null, ['active', 'completed', 'paused'].includes(p.status) ? p.status : 'active',
          p.curriculum_version || '3.0', p.note || null, p.created_at || ts, ts, p.deleted_at || null
        ]
      );
      importedPlans++;
    }

    for (const ps of (Array.isArray(payload.trainingPlanStudents) ? payload.trainingPlanStudents : [])) {
      if (!ps || !allowedPlanIds.has(String(ps.plan_id)) || !allowedStuIds.has(String(ps.student_id))) continue;
      run(
        `INSERT INTO training_plan_students (plan_id, student_id, used_lessons) VALUES (?, ?, ?)
         ON CONFLICT(plan_id, student_id) DO UPDATE SET used_lessons=excluded.used_lessons`,
        [String(ps.plan_id), String(ps.student_id), Number(ps.used_lessons) || 0]
      );
    }

    for (const l of (Array.isArray(payload.trainingPlanLessons) ? payload.trainingPlanLessons : [])) {
      if (!l || !l.id || !allowedPlanIds.has(String(l.plan_id))) continue;
      run(
        `INSERT INTO training_plan_lessons
          (id, plan_id, seq, module_code, secondary_module_code, module_snapshot_json, planned_date, start_time, venue_name, minutes, is_remedial, status, lesson_plan_snapshot_json, coach_note, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           seq=excluded.seq, module_code=excluded.module_code, secondary_module_code=excluded.secondary_module_code,
           module_snapshot_json=excluded.module_snapshot_json, planned_date=excluded.planned_date, start_time=excluded.start_time,
           venue_name=excluded.venue_name, minutes=excluded.minutes, is_remedial=excluded.is_remedial, status=excluded.status,
           lesson_plan_snapshot_json=excluded.lesson_plan_snapshot_json, coach_note=excluded.coach_note, completed_at=excluded.completed_at, updated_at=excluded.updated_at`,
        [
          String(l.id), String(l.plan_id), Number(l.seq) || 1, String(l.module_code || 'B01'), l.secondary_module_code || null,
          l.module_snapshot_json || '{}', l.planned_date || null, l.start_time || null, l.venue_name || null,
          Number(l.minutes) || 60, l.is_remedial ? 1 : 0, ['planned', 'completed', 'skipped'].includes(l.status) ? l.status : 'planned',
          l.lesson_plan_snapshot_json || null, l.coach_note || null, l.completed_at || null, l.created_at || ts, ts
        ]
      );
      importedLessons++;
    }

    for (const rv of (Array.isArray(payload.trainingLessonReviews) ? payload.trainingLessonReviews : [])) {
      if (!rv || !rv.id || !allowedPlanIds.has(String(rv.plan_id)) || !allowedStuIds.has(String(rv.student_id))) continue;
      run(
        `INSERT OR IGNORE INTO training_plan_students (plan_id, student_id, used_lessons) VALUES (?, ?, 0)`,
        [String(rv.plan_id), String(rv.student_id)]
      );
      run(
        `INSERT INTO training_lesson_reviews
          (id, plan_lesson_id, plan_id, student_id, attend, module_scores_json, prev_scores_json, rpe, homework, feedback, report_snapshot_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(plan_lesson_id, student_id) DO UPDATE SET
           attend=excluded.attend, module_scores_json=excluded.module_scores_json, prev_scores_json=excluded.prev_scores_json,
           rpe=excluded.rpe, homework=excluded.homework, feedback=excluded.feedback, report_snapshot_id=excluded.report_snapshot_id`,
        [
          String(rv.id), String(rv.plan_lesson_id), String(rv.plan_id), String(rv.student_id),
          rv.attend === 'absent' ? 'absent' : 'present', rv.module_scores_json || '{}', rv.prev_scores_json || null,
          rv.rpe != null ? Number(rv.rpe) : null, rv.homework || null, rv.feedback || null, rv.report_snapshot_id || null, rv.created_at || ts
        ]
      );
      importedReviews++;
    }
  });

  meta.bump();
  return {
    importedStudents,
    importedScores,
    importedFitness,
    importedSnapshots,
    importedPlans,
    importedLessons,
    importedReviews
  };
}

/* ---------- 教练公开推广名片 & 球友预约线索 ---------- */
function resolveCoachByRef(coachRef) {
  const ref = String(coachRef || '').trim();
  if (!ref) throw new HttpError(404, 'COACH_NOT_FOUND', '找不到教练名片');
  const u = users.findByInviteCode(ref) || users.findById(ref);
  if (!u || !u.is_active || u.deleted_at) {
    throw new HttpError(404, 'COACH_NOT_FOUND', '该教练名片不存在或暂未开放预约');
  }
  return u;
}

function getPublicCoachCard(coachRef) {
  const u = resolveCoachByRef(coachRef);
  const inviteCode = u.invite_code || users.ensureInviteCode(u.id);
  const v3Curriculum = require('./v3-curriculum');
  const cfg = v3Curriculum.getConfig({ sub: u.id, role: u.role });
  const stuRow = get('SELECT COUNT(*) AS c FROM students WHERE owner_user_id = ? AND deleted_at IS NULL', [u.id]);
  const lesRow = get(
    `SELECT COUNT(*) AS c FROM training_plan_lessons l JOIN training_plans p ON p.id = l.plan_id WHERE p.owner_user_id = ? AND p.deleted_at IS NULL AND l.status = 'completed'`,
    [u.id]
  );
  return {
    coachId: u.id,
    inviteCode,
    brandTitle: u.brand_title || u.display_name || '匹克球教练工作室',
    coachName: u.display_name || u.username,
    certification: u.certification || '认证匹克球教练',
    homeCity: u.home_city || '',
    wechatId: u.wechat_id || '',
    brandFooter: u.brand_footer || '',
    promoHeadline: u.promo_headline || '1v1 / 小班系统教学 · 7大技术评估 + 6维零道具体能测评',
    promoVenues: u.promo_venues || '',
    stats: {
      activeStudents: stuRow ? Number(stuRow.c) : 0,
      completedLessons: lesRow ? Number(lesRow.c) : 0,
      curriculumModules: (cfg.modules || []).length,
      categoriesCount: (cfg.categories || []).length
    },
    categories: (cfg.categories || []).map(c => ({ id: c.id, name: c.name })),
    mpPagePath: `/pages/promo-card/promo-card?coach=${inviteCode}`
  };
}

function renderPublicCoachCardHtml(coachRef) {
  const card = getPublicCoachCard(coachRef);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(card.coachName)} · ${esc(card.brandTitle)} 预约体验</title>
<style>
body{margin:0;padding:16px 14px 36px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.6}
.wrap{max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 12px 32px rgba(15,23,42,.08)}
.hero{background:linear-gradient(135deg,#111827 0%,#1e293b 100%);color:#fff;padding:22px 20px;border-bottom:4px solid #84cc16}
.tag{display:inline-block;padding:3px 10px;border-radius:99px;background:rgba(132,204,22,.2);color:#d8f35a;font-size:12px;font-weight:700}
h1{margin:8px 0 4px;font-size:22px}.sub{color:#cbd5e1;font-size:13.5px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:14px 20px;background:#f8fafc;border-bottom:1px solid #e2e8f0;text-align:center}
.kpis strong{display:block;font-size:18px;color:#3f6212}.kpis span{font-size:12px;color:#64748b}
.sec{padding:18px 20px;border-bottom:1px solid #f1f5f9}
.pill{display:inline-block;padding:3px 9px;border-radius:99px;background:#ecfccb;color:#3f6212;font-size:12px;margin:3px 4px 3px 0;font-weight:600}
label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px;color:#334155}
input,select,textarea{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#fff}
button{margin-top:14px;width:100%;padding:12px;border:none;border-radius:10px;background:#65a30d;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
button:disabled{opacity:.6}
.msg{margin-top:10px;padding:10px 12px;border-radius:10px;font-size:13.5px;display:none}
.msg.ok{display:block;background:#f0fdf4;color:#166534;border:1px solid #bbf7d0}
.msg.err{display:block;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
</style></head><body>
<div class="wrap">
  <div class="hero">
    <span class="tag">${esc(card.brandTitle)}</span>
    <h1>${esc(card.coachName)} · 匹克球认证教练</h1>
    <div class="sub">${esc(card.certification)}${card.homeCity ? ` · ${esc(card.homeCity)}` : ''}</div>
    <p style="margin:10px 0 0;font-size:14px;color:#e2e8f0">${esc(card.promoHeadline)}</p>
  </div>
  <div class="kpis">
    <div><strong>${card.stats.curriculumModules}项</strong><span>系统技术模块</span></div>
    <div><strong>6维度</strong><span>球场体能测评</span></div>
    <div><strong>${card.stats.completedLessons}节</strong><span>累计执教交付</span></div>
  </div>
  <div class="sec">
    ${card.promoVenues ? `<div style="font-size:13.5px;margin-bottom:8px">📍 <strong>常驻授课场馆：</strong>${esc(card.promoVenues)}</div>` : ''}
    ${card.wechatId ? `<div style="font-size:13.5px;margin-bottom:8px">💬 <strong>教练微信：</strong><code>${esc(card.wechatId)}</code></div>` : ''}
    <div style="margin-top:6px">${card.categories.map(c => `<span class="pill">${esc(c.name)}</span>`).join('')}</div>
  </div>
  <div class="sec">
    <h3 style="margin:0 0 6px;font-size:16px">预约线下体验课 / 首次 6 维能力测评</h3>
    <form id="leadForm">
      <label>您的称呼 *</label><input id="lName" required maxlength="40" placeholder="例如：张先生 / Lily">
      <label>手机号或微信号 *</label><input id="lContact" required maxlength="60" placeholder="方便教练联系确认场地时间">
      <label>意向项目</label>
      <select id="lType">
        <option value="trial">首次体验评估课（能力测评 + 6维体能）</option>
        <option value="small_group">2–4人同伴小班系统课</option>
        <option value="solo">1v1 私教定制课</option>
        <option value="fitness">专项 6 维球场体能测评</option>
      </select>
      <label>球拍背景与方便场地（选填）</label><input id="lBg" maxlength="80" placeholder="例如：打过羽毛球 / 周末朝阳球馆">
      <label>补充说明（选填）</label><textarea id="lNote" rows="2" maxlength="200" placeholder="例如：希望提升反手截击与第三拍过渡"></textarea>
      <button type="submit" id="lBtn">提交预约信息</button>
      <div id="lMsg" class="msg"></div>
    </form>
  </div>
</div>
<script>
document.getElementById('leadForm').addEventListener('submit', async function(e){
  e.preventDefault();
  var btn = document.getElementById('lBtn'), msg = document.getElementById('lMsg');
  btn.disabled = true; msg.className = 'msg';
  try {
    var res = await fetch('/api/v1/public/coaches/${encodeURIComponent(card.inviteCode)}/leads', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        name: document.getElementById('lName').value.trim(),
        contact: document.getElementById('lContact').value.trim(),
        interestType: document.getElementById('lType').value,
        racketBg: document.getElementById('lBg').value.trim(),
        note: document.getElementById('lNote').value.trim(),
        source: 'h5_promo'
      })
    });
    var j = await res.json();
    if (!res.ok) throw new Error((j && j.message) || '提交失败');
    msg.className = 'msg ok';
    msg.textContent = '预约已发送给教练！教练将在收到通知后与您微信/电话确认场地时间。';
    e.target.reset();
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message || '提交失败，请直接添加教练微信';
  } finally { btn.disabled = false; }
});
</script>
</body></html>`;
}

function submitCoachLead(coachRef, payload) {
  const u = resolveCoachByRef(coachRef);
  const name = String((payload && payload.name) || '').trim();
  const contact = String((payload && payload.contact) || '').trim();
  if (!name || name.length > 40) throw new HttpError(422, 'VALIDATION_ERROR', '请填写您的称呼（1–40字）');
  if (!contact || contact.length < 2 || contact.length > 60) throw new HttpError(422, 'VALIDATION_ERROR', '请填写有效的手机号或微信号');
  const interestType = ['trial', 'fitness', 'small_group', 'solo'].includes(payload.interestType) ? payload.interestType : 'trial';
  const id = newId('LED');
  const ts = TS();
  run(
    `INSERT INTO coach_leads (id, owner_user_id, name, contact, venue_name, racket_bg, interest_type, note, source, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
    [
      id, u.id, name, contact,
      payload.venueName ? String(payload.venueName).trim().slice(0, 80) : null,
      payload.racketBg ? String(payload.racketBg).trim().slice(0, 80) : null,
      interestType,
      payload.note ? String(payload.note).trim().slice(0, 240) : null,
      payload.source ? String(payload.source).trim().slice(0, 30) : 'mp_promo',
      ts, ts
    ]
  );
  return {
    id,
    coachName: u.display_name || u.username,
    coachWechat: u.wechat_id || '',
    status: 'new',
    createdAt: ts
  };
}

function listCoachLeads(user) {
  const uid = user.sub;
  const rows = isPlatformAdmin(user)
    ? all(`SELECT * FROM coach_leads ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'contacted' THEN 1 WHEN 'converted' THEN 2 ELSE 3 END, created_at DESC LIMIT 100`)
    : all(`SELECT * FROM coach_leads WHERE owner_user_id = ? ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'contacted' THEN 1 WHEN 'converted' THEN 2 ELSE 3 END, created_at DESC LIMIT 100`, [uid]);
  return rows.map(r => ({
    id: r.id,
    ownerUserId: r.owner_user_id,
    name: r.name,
    contact: r.contact,
    venueName: r.venue_name || '',
    racketBg: r.racket_bg || '',
    interestType: r.interest_type,
    note: r.note || '',
    source: r.source,
    status: r.status,
    convertedStudentId: r.converted_student_id || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

function updateCoachLead(user, leadId, payload) {
  assertCanWrite(user);
  const row = get('SELECT * FROM coach_leads WHERE id = ?', [leadId]);
  if (!row) throw new HttpError(404, 'LEAD_NOT_FOUND', '预约线索不存在');
  if (!isPlatformAdmin(user) && row.owner_user_id !== user.sub) {
    throw new HttpError(403, 'FORBIDDEN', '无权操作他人的预约线索');
  }
  const ts = TS();

  if (payload && payload.action === 'convert') {
    if (row.converted_student_id) {
      return { convertedStudentId: row.converted_student_id, alreadyConverted: true };
    }
    const v3StudentReports = require('./v3-student-reports');
    const created = v3StudentReports.createStudentWithBaseline({
      name: payload.name || row.name,
      phone: row.contact,
      racketBg: row.racket_bg || '',
      venueName: row.venue_name || '',
      target: row.note || '体验评估转化学员',
      note: `来源：推广预约(${row.interest_type})`
    }, user);
    run(
      `UPDATE coach_leads SET status = 'converted', converted_student_id = ?, updated_at = ? WHERE id = ?`,
      [created.student.id, ts, leadId]
    );
    return {
      convertedStudentId: created.student.id,
      student: created.student,
      alreadyConverted: false
    };
  }

  const nextStatus = payload && ['new', 'contacted', 'converted', 'archived'].includes(payload.status) ? payload.status : row.status;
  const nextNote = payload && payload.note !== undefined ? String(payload.note || '').slice(0, 240) : row.note;
  run(`UPDATE coach_leads SET status = ?, note = ?, updated_at = ? WHERE id = ?`, [nextStatus, nextNote, ts, leadId]);
  return listCoachLeads(user).find(x => x.id === leadId);
}

/* ---------- 平台管理员运营后台 ---------- */
function getAdminOverview() {
  const coaches = all(`SELECT * FROM users WHERE deleted_at IS NULL ORDER BY created_at DESC`);
  const stuCounts = new Map(
    all(`SELECT owner_user_id, COUNT(*) AS c FROM students WHERE deleted_at IS NULL GROUP BY owner_user_id`)
      .map(r => [r.owner_user_id, Number(r.c)])
  );
  const revRow = get(`SELECT COALESCE(SUM(amount_cents), 0) AS totalCents, COUNT(*) AS paidOrders FROM subscription_orders WHERE status = 'paid'`);
  const lesRow = get(`SELECT COUNT(*) AS completedLessons FROM training_plan_lessons WHERE status = 'completed'`);
  const totalStuRow = get(`SELECT COUNT(*) AS c FROM students WHERE deleted_at IS NULL`);

  let trialCount = 0, proCount = 0, freeCount = 0, expiredCount = 0;
  for (const u of coaches) {
    if (u.role === 'admin') continue;
    const ent = getEntitlement(u.id);
    if (!ent) continue;
    if (ent.isExpired) expiredCount++;
    else if (ent.tier === 'trial') trialCount++;
    else if (ent.tier === 'pro' || ent.tier === 'club') proCount++;
    else freeCount++;
  }

  return {
    metrics: {
      totalCoaches: coaches.filter(c => c.role !== 'admin').length,
      trialCount,
      proCount,
      freeCount,
      expiredCount,
      totalStudents: totalStuRow ? Number(totalStuRow.c) : 0,
      completedLessons: lesRow ? Number(lesRow.completedLessons) : 0,
      totalRevenueCents: revRow ? Number(revRow.totalCents) : 0,
      paidOrders: revRow ? Number(revRow.paidOrders) : 0
    },
    users: coaches.map(u => {
      const ent = getEntitlement(u.id);
      return {
        ...users.public(u),
        studentCount: stuCounts.get(u.id) || 0,
        entitlementStatus: ent ? ent.status : 'disabled',
        daysLeft: ent ? ent.daysLeft : null,
        createdAt: u.created_at
      };
    }),
    recentOrders: all(
      `SELECT o.*, u.username, u.display_name FROM subscription_orders o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC LIMIT 30`
    ),
    redeemCodes: all(`SELECT * FROM redeem_codes ORDER BY created_at DESC LIMIT 50`)
  };
}

function adminCreateUser(payload) {
  const username = String(payload.username || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new HttpError(422, 'INVALID_USERNAME', '用户名需为 3–32 位字母/数字/下划线/点/短横线');
  }
  const password = String(payload.password || '');
  if (password.length < 10) {
    throw new HttpError(422, 'VALIDATION_ERROR', '初始密码至少 10 位');
  }
  if (users.findByUsername(username)) {
    throw new HttpError(409, 'USERNAME_TAKEN', `用户名已存在: ${username}`);
  }
  const role = ['admin', 'coach', 'viewer'].includes(payload.role) ? payload.role : 'coach';
  const tier = role === 'admin' ? 'admin' : (['free', 'trial', 'pro', 'club'].includes(payload.planTier) ? payload.planTier : 'trial');
  const days = payload.durationDays != null ? Number(payload.durationDays) : (tier === 'trial' ? TRIAL_DAYS : (tier === 'free' ? 0 : 30));
  const exp = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;
  const quota = role === 'admin' ? 999999 : Math.max(1, Math.min(10000, Number(payload.studentQuota) || (tier === 'free' ? 3 : (tier === 'trial' ? TRIAL_QUOTA : 200))));

  const created = users.createUser({
    username,
    password,
    role,
    displayName: payload.displayName ? String(payload.displayName).trim().slice(0, 60) : username,
    phone: payload.phone ? String(payload.phone).trim().slice(0, 40) : '',
    certification: payload.certification ? String(payload.certification).trim().slice(0, 80) : '',
    homeCity: payload.homeCity ? String(payload.homeCity).trim().slice(0, 60) : '',
    planTier: tier,
    planExpiresAt: exp,
    studentQuota: quota
  });
  return { user: users.public(created), entitlement: getEntitlement(created.id) };
}

function adminUpdateUser(adminUserId, targetUserId, payload) {
  const u = users.findById(targetUserId);
  if (!u) throw new HttpError(404, 'USER_NOT_FOUND', '找不到目标用户');
  if (targetUserId === adminUserId && payload.isActive === false) {
    throw new HttpError(422, 'CANNOT_DISABLE_SELF', '不能停用当前登录的管理员自己');
  }
  const ts = TS();
  if (payload.isActive !== undefined) {
    run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [payload.isActive ? 1 : 0, ts, targetUserId]);
  }
  if (payload.newPassword !== undefined && payload.newPassword !== '') {
    if (String(payload.newPassword).length < 10) throw new HttpError(422, 'VALIDATION_ERROR', '重置密码至少 10 位');
    users.updatePassword(targetUserId, String(payload.newPassword));
  }
  if (payload.extendDays != null && Number(payload.extendDays) > 0) {
    applyPlanExtension(targetUserId, {
      tier: payload.planTier || (u.plan_tier === 'free' ? 'pro' : u.plan_tier),
      durationDays: Number(payload.extendDays),
      studentQuota: payload.studentQuota || (u.student_quota < 200 ? 200 : u.student_quota)
    });
  } else if (payload.planTier || payload.studentQuota != null) {
    const nextTier = payload.planTier || u.plan_tier;
    const nextQuota = payload.studentQuota != null ? Math.max(1, Number(payload.studentQuota)) : u.student_quota;
    run('UPDATE users SET plan_tier = ?, student_quota = ?, updated_at = ? WHERE id = ?', [nextTier, nextQuota, ts, targetUserId]);
  }
  const updated = users.findById(targetUserId);
  return { user: users.public(updated), entitlement: getEntitlement(targetUserId) };
}

function adminCreateRedeemCodes(adminUser, payload) {
  const plan = getCatalogPlan(payload.planCode || 'pro_monthly') || getCatalogPlan('pro_monthly');
  const count = Math.max(1, Math.min(50, Math.round(Number(payload.count) || 1)));
  const durationDays = Math.max(1, Math.min(3650, Math.round(Number(payload.durationDays) || plan.durationDays || 30)));
  const studentQuota = Math.max(1, Math.min(10000, Math.round(Number(payload.studentQuota) || plan.studentQuota || 200)));
  const maxUses = Math.max(1, Math.min(1000, Math.round(Number(payload.maxUses) || 1)));
  const expiresAt = payload.expiresDays ? new Date(Date.now() + Number(payload.expiresDays) * 86400000).toISOString() : null;
  const note = payload.note ? String(payload.note).slice(0, 120) : null;
  const ts = TS();

  const created = [];
  transaction(() => {
    for (let i = 0; i < count; i++) {
      const code = (count === 1 && payload.customCode)
        ? String(payload.customCode).trim().toUpperCase()
        : `PKB-${plan.tier.toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      if (!/^[A-Z0-9_-]{4,36}$/.test(code)) {
        throw new HttpError(422, 'INVALID_CODE', '兑换码仅允许大写字母/数字/短横线/下划线');
      }
      if (get('SELECT code FROM redeem_codes WHERE code = ?', [code])) {
        throw new HttpError(409, 'DUPLICATE_CODE', `兑换码已存在: ${code}`);
      }
      run(
        `INSERT INTO redeem_codes (code, plan_code, duration_days, student_quota, max_uses, used_count, expires_at, created_by, note, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [code, plan.code, durationDays, studentQuota, maxUses, expiresAt, adminUser.username, note, ts]
      );
      created.push(get('SELECT * FROM redeem_codes WHERE code = ?', [code]));
    }
  });
  return { items: created };
}

module.exports = {
  TRIAL_DAYS,
  TRIAL_QUOTA,
  SUBSCRIPTION_CATALOG,
  isPlatformAdmin,
  getEntitlement,
  assertCanWrite,
  getCoachBrandForUser,
  getMeSummary,
  updateMyProfile,
  createOrder,
  confirmOrderPaid,
  verifyPaymentWebhook,
  redeemCode,
  applyReferralBonus,
  getReferralSummary,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  getPublicSharedReport,
  renderPublicSharedReportHtml,
  renderPublicShareErrorHtml,
  exportCoachData,
  importCoachData,
  getPublicCoachCard,
  renderPublicCoachCardHtml,
  submitCoachLead,
  listCoachLeads,
  updateCoachLead,
  getAdminOverview,
  adminCreateUser,
  adminUpdateUser,
  adminCreateRedeemCodes
};
