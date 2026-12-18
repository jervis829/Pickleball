-- V3.1 SaaS 多租户教练隔离 + 订阅付费套餐 + 兑换码 + 个人品牌 + 跨场馆排课 + 报告只读分享链接

-- 1. 扩展 users 表：支持教练资料、个人品牌与订阅权益
ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN certification TEXT;
ALTER TABLE users ADD COLUMN wechat_id TEXT;
ALTER TABLE users ADD COLUMN home_city TEXT;
ALTER TABLE users ADD COLUMN brand_title TEXT;
ALTER TABLE users ADD COLUMN brand_footer TEXT;
ALTER TABLE users ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN plan_expires_at TEXT;
ALTER TABLE users ADD COLUMN student_quota INTEGER NOT NULL DEFAULT 3;

-- 存量管理员默认设为平台主理人无限权益
UPDATE users
SET plan_tier = 'admin',
    student_quota = 999999,
    display_name = COALESCE(display_name, username)
WHERE role = 'admin';

-- 2. 核心业务表增加租户归属（owner_user_id）及跨场馆字段（venue_name）
ALTER TABLE students ADD COLUMN owner_user_id TEXT REFERENCES users(id);
ALTER TABLE students ADD COLUMN venue_name TEXT;
ALTER TABLE training_plans ADD COLUMN owner_user_id TEXT REFERENCES users(id);
ALTER TABLE training_plans ADD COLUMN venue_name TEXT;
ALTER TABLE training_plans ADD COLUMN venue_address TEXT;
ALTER TABLE training_plan_lessons ADD COLUMN venue_name TEXT;

CREATE INDEX IF NOT EXISTS idx_students_owner ON students(owner_user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_tp_owner ON training_plans(owner_user_id, deleted_at);

-- 存量历史学员与计划归属到最早的管理员账号，保证老数据平滑迁移
UPDATE students
SET owner_user_id = (SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1)
WHERE owner_user_id IS NULL;

UPDATE training_plans
SET owner_user_id = (SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1)
WHERE owner_user_id IS NULL;

-- 3. 教练私有课程大纲配置表（与平台模板 curriculum_config_store 隔离）
CREATE TABLE IF NOT EXISTS tenant_curriculum_configs (
  owner_user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version       TEXT NOT NULL,
  config_json   TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- 4. 会员订单表（微信/支付宝/兑换码/后台人工开通）
CREATE TABLE IF NOT EXISTS subscription_orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_code         TEXT NOT NULL,
  amount_cents      INTEGER NOT NULL DEFAULT 0,
  duration_days     INTEGER NOT NULL DEFAULT 30,
  student_quota     INTEGER NOT NULL DEFAULT 200,
  payment_channel   TEXT NOT NULL DEFAULT 'wechat_native',
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','refunded')),
  external_trade_no TEXT,
  redeem_code       TEXT,
  note              TEXT,
  paid_at           TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_orders_user ON subscription_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_orders_status ON subscription_orders(status, created_at DESC);

-- 5. 兑换码 / 体验卡表
CREATE TABLE IF NOT EXISTS redeem_codes (
  code          TEXT PRIMARY KEY,
  plan_code     TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  student_quota INTEGER NOT NULL DEFAULT 200,
  max_uses      INTEGER NOT NULL DEFAULT 1,
  used_count    INTEGER NOT NULL DEFAULT 0,
  expires_at    TEXT,
  created_by    TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS redeem_code_usages (
  code     TEXT NOT NULL REFERENCES redeem_codes(code) ON DELETE CASCADE,
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id TEXT,
  used_at  TEXT NOT NULL,
  PRIMARY KEY (code, user_id)
);

-- 6. 报告只读分享短链（学员免登录手机直接查看，不含学员敏感隐私字段）
CREATE TABLE IF NOT EXISTS report_share_links (
  token         TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id    TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  report_type   TEXT NOT NULL CHECK (report_type IN ('tech','fitness')),
  snapshot_id   TEXT,
  expires_at    TEXT,
  is_revoked    INTEGER NOT NULL DEFAULT 0,
  view_count    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rsl_owner_student ON report_share_links(owner_user_id, student_id, created_at DESC);
