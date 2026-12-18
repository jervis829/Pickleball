#!/usr/bin/env node
'use strict';
/* 微信小程序 CI 自动上传脚本（配合 scripts/ci-deploy.sh 或独立执行 npm run mp:upload）
   需预先在服务器或 CI Secrets 中配置：
     WX_APPID            微信小程序 AppID
     WX_PRIVATE_KEY_PATH 代码上传私钥文件路径（微信公众平台 -> 开发管理 -> 小程序代码上传生成）
   以及安装官方 CLI 包：npm i -g miniprogram-ci
*/
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const appid = process.env.WX_APPID || '';
const keyPath = process.env.WX_PRIVATE_KEY_PATH || '';
const robot = process.env.MP_ROBOT || '1';

if (!appid || !keyPath || !fs.existsSync(keyPath)) {
  console.log('[mp:upload] 未配置 WX_APPID 或 WX_PRIVATE_KEY_PATH，跳过小程序体验版上传。');
  console.log('[mp:upload] 配置方式：设置环境变量 WX_APPID、WX_PRIVATE_KEY_PATH 并全局安装 miniprogram-ci 即可与 Web 发版同步自动推送体验版。');
  process.exit(0);
}

let shortSha = 'local';
try { shortSha = execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (_) {}
const version = process.env.MP_VERSION || `${pkg.version || '1.0.0'}-${shortSha}`;
const desc = process.env.MP_DESC || `Synced with backend/web ${shortSha}`;

console.log(`[mp:upload] 正在校验三端同步并上传小程序体验版: appid=${appid} version=${version}`);
execFileSync('node', [path.join(ROOT, 'scripts/check-sync.js')], { stdio: 'inherit' });
execFileSync('miniprogram-ci', [
  'upload',
  '--pp', path.join(ROOT, 'miniprogram'),
  '--pkp', keyPath,
  '--appid', appid,
  '--uv', version,
  '--ud', desc,
  '-r', robot,
  '--enable-es6', 'true',
  '--enable-es7', 'true',
  '--enable-minify', 'true'
], { stdio: 'inherit' });
console.log('[mp:upload] 体验版上传完成！请前往微信公众平台提交审核或设为体验版。');
