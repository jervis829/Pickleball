-- V3.2 教练场边执教全流程体验优化 + 微信小程序登录/推广/转介绍/课后小报分享

-- 1. users 表增加微信小程序绑定、同行邀请码、推广名片字段
ALTER TABLE users ADD COLUMN wx_openid TEXT;
ALTER TABLE users ADD COLUMN wx_unionid TEXT;
ALTER TABLE users ADD COLUMN invite_code TEXT;
ALTER TABLE users ADD COLUMN invited_by_user_id TEXT REFERENCES users(id);
ALTER TABLE users ADD COLUMN promo_headline TEXT;
ALTER TABLE users ADD COLUMN promo_venues TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_wx_openid ON users(wx_openid) WHERE wx_openid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code) WHERE invite_code IS NOT NULL;

-- 2. 教学计划与课次支持默认时间段、排课间隔天数、单节上课时间及课前分数回滚记录
ALTER TABLE training_plans ADD COLUMN default_start_time TEXT;
ALTER TABLE training_plans ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE training_plan_lessons ADD COLUMN start_time TEXT;
ALTER TABLE training_lesson_reviews ADD COLUMN prev_scores_json TEXT;

-- 3. 扩展报告只读分享短链：支持 'lesson'（课后成长小报）及关联 plan_id / plan_lesson_id
CREATE TABLE report_share_links_v2 (
  token          TEXT PRIMARY KEY,
  owner_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id     TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  report_type    TEXT NOT NULL CHECK (report_type IN ('tech','fitness','lesson')),
  snapshot_id    TEXT,
  plan_id        TEXT,
  plan_lesson_id TEXT,
  expires_at     TEXT,
  is_revoked     INTEGER NOT NULL DEFAULT 0,
  view_count     INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL
);

INSERT INTO report_share_links_v2 (token, owner_user_id, student_id, report_type, snapshot_id, expires_at, is_revoked, view_count, created_at)
SELECT token, owner_user_id, student_id, report_type, snapshot_id, expires_at, is_revoked, view_count, created_at
FROM report_share_links;

DROP TABLE report_share_links;
ALTER TABLE report_share_links_v2 RENAME TO report_share_links;
CREATE INDEX IF NOT EXISTS idx_rsl_owner_student ON report_share_links(owner_user_id, student_id, created_at DESC);

-- 4. 教练推广预约线索表（球友通过微信小程序/H5名片提交体验课或体能测评预约）
CREATE TABLE IF NOT EXISTS coach_leads (
  id                   TEXT PRIMARY KEY,
  owner_user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  contact              TEXT NOT NULL,
  venue_name           TEXT,
  racket_bg            TEXT,
  interest_type        TEXT NOT NULL DEFAULT 'trial' CHECK (interest_type IN ('trial','fitness','small_group','solo')),
  note                 TEXT,
  source               TEXT NOT NULL DEFAULT 'mp_promo',
  status               TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','converted','archived')),
  converted_student_id TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coach_leads_owner ON coach_leads(owner_user_id, status, created_at DESC);
