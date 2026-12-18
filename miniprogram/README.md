# 匹克球教练工作台 · 微信小程序原生项目 (`miniprogram/`)

零第三方框架依赖的原生微信小程序端，完整对接服务端 `REST API`（`/api/v1/*`），适合微信开发者工具直接打开、真机预览与提审发布。

## 目录结构

- `app.json` / `app.js` / `app.wxss`：全局主题（球场深色 + 莱姆高对比）、4 Tab 底部导航与全局配置缓存。
- `utils/api.js`：统一请求封装、`Bearer` JWT 鉴权、过期自动续期（`/api/v1/auth/refresh`）、可配置后端域名。
- `utils/radar.js`：基于微信小程序 `<canvas type="2d">` 的 7 维技术雷达与 6 维体能六边形绘制器。
- `utils/qr.js`：自包含零依赖 QR 码 Canvas 2D 渲染器，用于名片推广码与微信支付码展示。
- `pages/login/`：微信一键登录（`wx.login` + `wxBindTicket` 引导开启 14 天试用 / 绑定已有账号 / 同行邀请注册）及账密登录。
- `pages/today/`：今日待上课次看板、试用到期预警、新球友约课线索提醒。
- `pages/students/` & `pages/student-detail/`：学员建档（含历史场馆快速复用）、0–5 分单点/批量调分、6 维体能与球场 4 模式震动提醒秒表、一键转发只读报告卡片。
- `pages/plans/` & `pages/lesson/`：1v1/小班排课、未上课次整批顺延、60 分钟分段教案、轮转组织提示、课后逐人独立打分、缺席不扣课时、解锁重评与单课成长小报转发。
- `pages/account/`：会员配额与激活码兑换、选月跨场馆消课、个人品牌与推广语编辑、推广名片二维码、邀请同行激励、球友约课线索跟进与一键转化。
- `pages/promo-card/`：**免登录公开名片页**（`/pages/promo-card/promo-card?coach=INVITECODE`），供球友扫码或点开小程序卡片预约体验课。
- `pages/share-view/`：**免登录公开只读报告页**（`/pages/share-view/share-view?token=TOKEN`），支持单课成长小报、6 维体能与 7 大技术报告，并带教练名片转介绍入口。

## 微信开发者工具调试步骤

1. 在仓库根目录启动后端服务：
   - 本地开发默认已放行 `wx.login` 的测试模拟模式（无需真 `WX_SECRET` 即可走通绑定/注册/试用全流程）；
   - 生产环境请在 `.env` 中配置 `WX_APPID`、`WX_SECRET`，且不要开启 `WX_ALLOW_DEV_MOCK`。
2. 打开微信开发者工具 → 导入项目 → 选择 `miniprogram/` 目录（填入您自己的小程序 `AppID` 或使用测试号）。
3. 本地真机/模拟器调试时可在「详情 → 本地设置」勾选「不校验合法域名」，正式发布前将后端配置到微信公众平台 `request` 合法域名并在登录页底部的「切换后端服务地址」写入正式 `https://` 域名（或修改 `utils/api.js` 中 `DEFAULT_API_BASE`）。

## 三端同步护栏与 CI 自动上传

- 共享常量与 QR 矩阵编码的单一真源位于仓库根目录 `shared/{coach-constants,qr-core}.js`：
  - 修改 `shared/` 后执行 `npm run sync:shared`，会自动同步生成 `frontend/coach-constants.js`、`frontend/qr.js`、`miniprogram/utils/constants.js`、`miniprogram/utils/qr.js`。
  - 执行 `npm run check:sync`（已并入 `npm test`）会自动校验三端共享代码完全一致、小程序 9 页 36 文件齐全、WXML 无不支持表达式、事件处理器 100% 存在，以及后端/Web/小程序 API 路由契约对齐。
- 支持可选 CI 自动上传微信体验版（`npm run mp:upload` 或在 `scripts/ci-deploy.sh` 中开启 `CI_MP_UPLOAD=1`）：
  - 安装 `npm i -D miniprogram-ci`（无需安装在本仓库主依赖）并配置 `MP_APPID`、`MP_PRIVATE_KEY_PATH`（或 `MP_PRIVATE_KEY`）环境变量即可在每次发布后自动推体验版。

