/* AUTO-GENERATED FROM shared/ — 修改请编辑 shared/ 后运行 node scripts/sync-shared.js */
/* Single Source of Truth QR Matrix Encoder (ISO/IEC 18004 Versions 1-10, Byte Mode, EC Level M) */
(function (root) {
  'use strict';

  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenPoly(deg) {
    var p = [1];
    for (var i = 0; i < deg; i++) {
      var next = new Array(p.length + 1).fill(0);
      var factor = GF_EXP[i];
      for (var j = 0; j < p.length; j++) {
        next[j] ^= p[j];
        next[j + 1] ^= gfMul(p[j], factor);
      }
      p = next;
    }
    return p;
  }

  function rsEncode(data, ecLen) {
    var gen = rsGenPoly(ecLen);
    var res = data.slice();
    for (var i = 0; i < ecLen; i++) res.push(0);
    for (var j = 0; j < data.length; j++) {
      var coef = res[j];
      if (coef !== 0) {
        for (var k = 0; k < gen.length; k++) res[j + k] ^= gfMul(gen[k], coef);
      }
    }
    return res.slice(data.length);
  }

  var VERSIONS = [
    null,
    { size: 21, dataBytes: 16, ecPerBlock: 10, blocks: [[1, 16]], align: [] },
    { size: 25, dataBytes: 28, ecPerBlock: 16, blocks: [[1, 28]], align: [6, 18] },
    { size: 29, dataBytes: 44, ecPerBlock: 26, blocks: [[1, 44]], align: [6, 22] },
    { size: 33, dataBytes: 64, ecPerBlock: 18, blocks: [[2, 32]], align: [6, 26] },
    { size: 37, dataBytes: 86, ecPerBlock: 24, blocks: [[2, 43]], align: [6, 30] },
    { size: 41, dataBytes: 108, ecPerBlock: 16, blocks: [[4, 27]], align: [6, 34] },
    { size: 45, dataBytes: 124, ecPerBlock: 18, blocks: [[4, 31]], align: [6, 22, 38] },
    { size: 49, dataBytes: 154, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], align: [6, 24, 42] },
    { size: 53, dataBytes: 182, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], align: [6, 26, 46] },
    { size: 57, dataBytes: 216, ecPerBlock: 26, blocks: [[4, 43], [1, 44]], align: [6, 28, 50] }
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(String(str || '')));
    var s = unescape(encodeURIComponent(String(str || '')));
    var out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function pickVersion(byteLen) {
    for (var v = 1; v < VERSIONS.length; v++) {
      var ccBits = v <= 9 ? 8 : 16;
      var maxBytes = Math.floor((VERSIONS[v].dataBytes * 8 - 4 - ccBits) / 8);
      if (byteLen <= maxBytes) return v;
    }
    return 10;
  }

  function buildCodewords(bytes, version) {
    var info = VERSIONS[version];
    var ccBits = version <= 9 ? 8 : 16;
    var maxBytes = Math.floor((info.dataBytes * 8 - 4 - ccBits) / 8);
    var payload = bytes.slice(0, maxBytes);
    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }
    pushBits(4, 4);
    pushBits(payload.length, ccBits);
    for (var i = 0; i < payload.length; i++) pushBits(payload[i], 8);
    var capBits = info.dataBytes * 8;
    var term = Math.min(4, capBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);
    var padToggle = 0;
    while (bits.length < capBits) {
      pushBits(padToggle === 0 ? 0xec : 0x11, 8);
      padToggle ^= 1;
    }

    var data = [];
    for (var b = 0; b < bits.length; b += 8) {
      var v = 0;
      for (var k = 0; k < 8; k++) v = (v << 1) | bits[b + k];
      data.push(v);
    }

    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;
    for (var g = 0; g < info.blocks.length; g++) {
      var cnt = info.blocks[g][0];
      var dLen = info.blocks[g][1];
      for (var r = 0; r < cnt; r++) {
        var blk = data.slice(offset, offset + dLen);
        offset += dLen;
        dataBlocks.push(blk);
        ecBlocks.push(rsEncode(blk, info.ecPerBlock));
      }
    }

    var out = [];
    var maxD = 0;
    for (var d = 0; d < dataBlocks.length; d++) if (dataBlocks[d].length > maxD) maxD = dataBlocks[d].length;
    for (var col = 0; col < maxD; col++) {
      for (var row = 0; row < dataBlocks.length; row++) {
        if (col < dataBlocks[row].length) out.push(dataBlocks[row][col]);
      }
    }
    for (var ecol = 0; ecol < info.ecPerBlock; ecol++) {
      for (var erow = 0; erow < ecBlocks.length; erow++) out.push(ecBlocks[erow][ecol]);
    }
    return out;
  }

  function makeMatrix(version) {
    var size = VERSIONS[version].size;
    var mat = new Array(size);
    var fn = new Array(size);
    for (var r = 0; r < size; r++) {
      mat[r] = new Array(size).fill(0);
      fn[r] = new Array(size).fill(false);
    }
    function setFn(r, c, v) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mat[r][c] = v ? 1 : 0;
        fn[r][c] = true;
      }
    }
    function finder(r0, c0) {
      for (var dr = -1; dr <= 7; dr++) {
        for (var dc = -1; dc <= 7; dc++) {
          var r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          var isSep = dr === -1 || dr === 7 || dc === -1 || dc === 7;
          var inBox = (dr === 0 || dr === 6 || dc === 0 || dc === 6) || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          setFn(r, c, !isSep && inBox);
        }
      }
    }
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);

    var align = VERSIONS[version].align;
    for (var i = 0; i < align.length; i++) {
      for (var j = 0; j < align.length; j++) {
        var ar = align[i], ac = align[j];
        if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8)) continue;
        for (var dr = -2; dr <= 2; dr++) {
          for (var dc = -2; dc <= 2; dc++) setFn(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }

    for (var t = 8; t < size - 8; t++) { setFn(6, t, t % 2 === 0); setFn(t, 6, t % 2 === 0); }
    setFn(size - 8, 8, 1);
    for (var f = 0; f <= 8; f++) { if (f !== 6) { fn[8][f] = true; fn[f][8] = true; } }
    for (var f2 = 0; f2 < 8; f2++) { fn[8][size - 1 - f2] = true; if (f2 < 7) fn[size - 1 - f2][8] = true; }

    if (version >= 7) {
      var rem = version;
      for (var b = 0; b < 12; b++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var verBits = (version << 12) | rem;
      for (var vi = 0; vi < 18; vi++) {
        var bit = (verBits >>> vi) & 1;
        var vr = Math.floor(vi / 3), vc = size - 11 + (vi % 3);
        setFn(vr, vc, bit); setFn(vc, vr, bit);
      }
    }
    return { size: size, mat: mat, fn: fn };
  }

  function applyFormat(mat, size, mask) {
    var data = (0 << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var fmt = ((data << 10) | rem) ^ 0x5412;
    for (var k = 0; k < 15; k++) {
      var bit = (fmt >>> k) & 1;
      if (k < 6) mat[k][8] = bit;
      else if (k < 8) mat[k + 1][8] = bit;
      else mat[size - 15 + k][8] = bit;
      if (k < 8) mat[8][size - 1 - k] = bit;
      else if (k < 9) mat[8][15 - k] = bit;
      else mat[8][14 - k] = bit;
    }
  }

  function maskCond(m, r, c) {
    if (m === 0) return (r + c) % 2 === 0;
    if (m === 1) return r % 2 === 0;
    if (m === 2) return c % 3 === 0;
    if (m === 3) return (r + c) % 3 === 0;
    if (m === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    if (m === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
    if (m === 6) return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
    return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
  }

  function penaltyScore(mat, size) {
    var pen = 0, dark = 0;
    for (var r = 0; r < size; r++) {
      var runColor = mat[r][0], runLen = 1;
      for (var c = 1; c < size; c++) {
        if (mat[r][c] === runColor) runLen++;
        else { if (runLen >= 5) pen += runLen - 2; runColor = mat[r][c]; runLen = 1; }
      }
      if (runLen >= 5) pen += runLen - 2;
      for (var c2 = 0; c2 < size; c2++) if (mat[r][c2]) dark++;
    }
    for (var c3 = 0; c3 < size; c3++) {
      var runC = mat[0][c3], runL = 1;
      for (var r3 = 1; r3 < size; r3++) {
        if (mat[r3][c3] === runC) runL++;
        else { if (runL >= 5) pen += runL - 2; runC = mat[r3][c3]; runL = 1; }
      }
      if (runL >= 5) pen += runL - 2;
    }
    for (var r2 = 0; r2 < size - 1; r2++) {
      for (var c4 = 0; c4 < size - 1; c4++) {
        var s = mat[r2][c4] + mat[r2][c4 + 1] + mat[r2 + 1][c4] + mat[r2 + 1][c4 + 1];
        if (s === 0 || s === 4) pen += 3;
      }
    }
    pen += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
    return pen;
  }

  function encodeMatrix(text) {
    var bytes = toUtf8Bytes(text || '');
    var version = pickVersion(bytes.length);
    var codewords = buildCodewords(bytes, version);
    var base = makeMatrix(version);
    var size = base.size;
    var rawMat = base.mat.map(function (row) { return row.slice(); });
    var bitIdx = 0;
    var totalBits = codewords.length * 8;
    var up = true;
    for (var col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (var step = 0; step < size; step++) {
        var r = up ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = col - dx;
          if (!base.fn[r][c]) {
            var bit = 0;
            if (bitIdx < totalBits) {
              bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            rawMat[r][c] = bit;
          }
        }
      }
      up = !up;
    }
    var bestMask = 0, bestPen = Infinity, bestMat = null;
    for (var m = 0; m < 8; m++) {
      var cand = rawMat.map(function (row) { return row.slice(); });
      for (var mr = 0; mr < size; mr++) {
        for (var mc = 0; mc < size; mc++) {
          if (!base.fn[mr][mc] && maskCond(m, mr, mc)) cand[mr][mc] ^= 1;
        }
      }
      applyFormat(cand, size, m);
      var p = penaltyScore(cand, size);
      if (p < bestPen) { bestPen = p; bestMask = m; bestMat = cand; }
    }
    return { size: size, version: version, mask: bestMask, modules: bestMat };
  }

  root.PKB_QR_CORE = { encodeMatrix: encodeMatrix };
  if (typeof module !== 'undefined' && module.exports) module.exports = { encodeMatrix: encodeMatrix };
})(typeof window !== 'undefined' ? window : globalThis);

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
