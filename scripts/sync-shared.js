#!/usr/bin/env node
'use strict';
/* 单一真源同步脚本：把 shared/ 下的常量与 QR 矩阵核心同步到 Web (frontend/) 与原生微信小程序 (miniprogram/) */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HEADER = '/* AUTO-GENERATED FROM shared/ — 修改请编辑 shared/ 后运行 node scripts/sync-shared.js */\n';

const constSrc = fs.readFileSync(path.join(ROOT, 'shared/coach-constants.js'), 'utf8');
const qrSrc = fs.readFileSync(path.join(ROOT, 'shared/qr-core.js'), 'utf8');

fs.writeFileSync(path.join(ROOT, 'frontend/coach-constants.js'), HEADER + constSrc);
fs.writeFileSync(path.join(ROOT, 'miniprogram/utils/constants.js'), HEADER + constSrc);

const webQr = `${HEADER}${qrSrc}
(function (root) {
  'use strict';
  var core = root.PKB_QR_CORE;
  function renderSvg(text, opts) {
    var o = opts || {};
    var px = Math.max(80, Number(o.size) || 168);
    var dark = o.color || '#0F172A';
    var bg = o.bg || '#FFFFFF';
    var q = core.encodeMatrix(text);
    var margin = 2;
    var dim = q.size + margin * 2;
    var paths = [];
    for (var r = 0; r < q.size; r++) {
      for (var c = 0; c < q.size; c++) {
        if (q.modules[r][c]) paths.push('M' + (c + margin) + ',' + (r + margin) + 'h1v1h-1z');
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" width="' + px + '" height="' + px + '" shape-rendering="crispEdges" role="img" aria-label="二维码">'
      + '<rect width="' + dim + '" height="' + dim + '" fill="' + bg + '"/>'
      + '<path d="' + paths.join('') + '" fill="' + dark + '"/></svg>';
  }
  var api = { encodeMatrix: core.encodeMatrix, renderSvg: renderSvg };
  root.PKB_QR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
`;

const mpQr = `${HEADER}${qrSrc}
(function (root) {
  'use strict';
  var core = root.PKB_QR_CORE;
  function drawQrOnCanvas(page, canvasId, text, opts) {
    var o = opts || {};
    if (!text || !page || typeof wx === 'undefined') return;
    var q = core.encodeMatrix(text);
    var query = wx.createSelectorQuery().in(page);
    query.select('#' + canvasId).fields({ node: true, size: true }).exec(function (res) {
      var item = res && res[0];
      if (!item || !item.node) return;
      var canvas = item.node;
      var ctx = canvas.getContext('2d');
      var winInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      var dpr = winInfo.pixelRatio || 2;
      var px = item.width || o.size || 180;
      canvas.width = px * dpr;
      canvas.height = px * dpr;
      ctx.scale(dpr, dpr);

      ctx.fillStyle = o.bg || '#ffffff';
      ctx.fillRect(0, 0, px, px);

      var quiet = 2;
      var total = q.size + quiet * 2;
      var cell = px / total;
      ctx.fillStyle = o.fg || '#0f172a';
      for (var r = 0; r < q.size; r++) {
        for (var c = 0; c < q.size; c++) {
          if (q.modules[r][c]) {
            ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
          }
        }
      }
    });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { encodeMatrix: core.encodeMatrix, drawQrOnCanvas: drawQrOnCanvas };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
`;

fs.writeFileSync(path.join(ROOT, 'frontend/qr.js'), webQr);
fs.writeFileSync(path.join(ROOT, 'miniprogram/utils/qr.js'), mpQr);

console.log('[sync:shared] 已同步 shared/{coach-constants,qr-core}.js -> frontend/ & miniprogram/utils/');
