#!/usr/bin/env node
'use strict';
/* 三端同步护栏检查：校验 shared 单源一致性、小程序结构/WXML表达式/事件绑定完整性，以及与后端路由契约一致性 */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) pass++;
  else { fail++; console.error('  FAIL:', name, detail === undefined ? '' : detail); }
}

/* 1. 单源共享文件一致性 */
const sharedConst = require(path.join(ROOT, 'shared/coach-constants.js'));
const feConst = require(path.join(ROOT, 'frontend/coach-constants.js'));
const mpConst = require(path.join(ROOT, 'miniprogram/utils/constants.js'));
ok('coach-constants 在 shared / frontend / miniprogram 完全一致',
  JSON.stringify(sharedConst) === JSON.stringify(feConst)
  && JSON.stringify(sharedConst) === JSON.stringify(mpConst)
);

const usedConstKeys = new Set();
for (const p of fs.readdirSync(path.join(ROOT, 'miniprogram/pages'))) {
  const f = path.join(ROOT, 'miniprogram/pages', p, p + '.js');
  if (!fs.existsSync(f)) continue;
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bCONST\.([A-Z0-9_]+)/g)) usedConstKeys.add(m[1]);
}
const missingConstKeys = [...usedConstKeys].filter(k => sharedConst[k] == null);
const swFieldsOk = Array.isArray(sharedConst.STOPWATCH_MODES)
  && sharedConst.STOPWATCH_MODES.every(m => m.id && m.dim && m.shortLabel && m.kind);
ok('小程序引用到的全部 CONST.* 键与秒表字段在 shared 中均非空定义',
  missingConstKeys.length === 0 && swFieldsOk,
  { missingConstKeys, swFieldsOk }
);

const noRpeText = [
  'shared/coach-constants.js',
  'frontend/index.html',
  'frontend/report-pdf.js',
  'miniprogram/pages/lesson/lesson.wxml',
  'miniprogram/pages/lesson/lesson.js'
].every(rel => !/\bRPE\b/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
ok('教练/学员可见界面与报告中已完全去除晦涩 RPE 术语', noRpeText);

const sharedQr = require(path.join(ROOT, 'shared/qr-core.js'));
const feQr = require(path.join(ROOT, 'frontend/qr.js'));
const mpQr = require(path.join(ROOT, 'miniprogram/utils/qr.js'));
const sampleUrl = 'https://coach.example.com/c/PKB123456';
const m1 = sharedQr.encodeMatrix(sampleUrl);
const m2 = feQr.encodeMatrix(sampleUrl);
const m3 = mpQr.encodeMatrix(sampleUrl);
ok('QR 矩阵编码器在 shared / frontend / miniprogram 三处输出完全一致',
  JSON.stringify(m1.modules) === JSON.stringify(m2.modules)
  && JSON.stringify(m1.modules) === JSON.stringify(m3.modules)
  && /^<svg /.test(feQr.renderSvg(sampleUrl))
);

/* 2. 小程序页面完整性、WXML 不支持表达式与事件绑定函数校验 */
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/app.json'), 'utf8'));
const pages = appJson.pages || [];
let allPagesComplete = pages.length >= 9;
let wxmlClean = true;
let missingHandlers = [];
let syntaxOk = true;

for (const p of pages) {
  for (const ext of ['.json', '.wxml', '.wxss', '.js']) {
    const f = path.join(ROOT, 'miniprogram', p + ext);
    if (!fs.existsSync(f)) {
      allPagesComplete = false;
      console.error('  MISSING FILE:', f);
    }
  }
  const wxmlPath = path.join(ROOT, 'miniprogram', p + '.wxml');
  const jsPath = path.join(ROOT, 'miniprogram', p + '.js');
  if (fs.existsSync(wxmlPath) && fs.existsSync(jsPath)) {
    const wxml = fs.readFileSync(wxmlPath, 'utf8');
    const js = fs.readFileSync(jsPath, 'utf8');
    if (/\{\{[^}]*\.(toFixed|join|slice|includes|map|filter|trim)\(/.test(wxml)) {
      wxmlClean = false;
      console.error('  WXML UNSUPPORTED EXPR in', p);
    }
    const evs = [...wxml.matchAll(/\b(?:bindtap|bindinput|bindchange|bindsubmit|catchtap)="([a-zA-Z0-9_]+)"/g)].map(m => m[1]);
    for (const h of new Set(evs)) {
      const re = new RegExp(`(?:async\\s+)?${h}\\s*\\(`);
      if (!re.test(js)) missingHandlers.push(`${p}:${h}`);
    }
  }
}

function walkCheck(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkCheck(full);
    else if (ent.name.endsWith('.json')) JSON.parse(fs.readFileSync(full, 'utf8'));
    else if (ent.name.endsWith('.js')) {
      try { execSync('node --check ' + JSON.stringify(full), { stdio: 'pipe' }); }
      catch (e) { syntaxOk = false; console.error('  JS SYNTAX ERROR:', full, e.message); }
    }
  }
}
walkCheck(path.join(ROOT, 'miniprogram'));

ok('微信小程序 9 个页面文件齐全且 TabBar 引用有效',
  allPagesComplete && (appJson.tabBar.list || []).every(t => pages.includes(t.pagePath))
);
ok('微信小程序全部 JSON/JS 语法合法且 WXML 无不支持方法调用', syntaxOk && wxmlClean);
ok('微信小程序 WXML 事件绑定函数 100% 在对应 Page JS 中定义', missingHandlers.length === 0, missingHandlers);

/* 3. 后端路由与 Web/小程序 API 接口契约检查 */
const routesSrc = fs.readFileSync(path.join(ROOT, 'backend/src/routes/index.js'), 'utf8');
const mpApiSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/utils/api.js'), 'utf8');
const feApiSrc = fs.readFileSync(path.join(ROOT, 'frontend/api.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'frontend/index.html'), 'utf8');

const requiredRoutes = [
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/wx-login',
  '/api/v1/auth/wx-bind',
  '/api/v1/auth/refresh',
  '/api/v1/v3/students',
  '/api/v1/v3/plans',
  '/api/v1/saas/me',
  '/api/v1/saas/profile',
  '/api/v1/saas/leads',
  '/api/v1/saas/share-links',
  '/api/v1/public/coaches/',
  '/api/v1/public/reports/'
];
const missingBackend = requiredRoutes.filter(r => !routesSrc.includes(r.replace(/\/$/, '')));
const missingMp = requiredRoutes.filter(r => !mpApiSrc.includes(r));
const feMustHave = ['/auth/login', '/auth/register', '/saas/me', '/saas/profile', '/saas/leads', '/saas/share-links', '/v3/plans', '/v3/students'];
const missingFe = feMustHave.filter(r => !feApiSrc.includes(r));

ok('后端路由、Web 端与微信小程序核心 API 契约对齐',
  missingBackend.length === 0 && missingMp.length === 0 && missingFe.length === 0,
  { missingBackend, missingMp, missingFe }
);

console.log(`[check:sync] pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
