'use strict';

function drawPolygonRadar(page, canvasId, axes, currentVals, prevVals, opts = {}) {
  const maxVal = opts.maxVal || 10;
  const refVal = opts.refVal != null ? opts.refVal : null;
  const n = (axes || []).length;
  if (!n || !page || typeof wx === 'undefined') return;

  const query = wx.createSelectorQuery().in(page);
  query.select(`#${canvasId}`).fields({ node: true, size: true }).exec((res) => {
    const item = res && res[0];
    if (!item || !item.node) return;
    const canvas = item.node;
    const ctx = canvas.getContext('2d');
    const winInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const dpr = winInfo.pixelRatio || 2;
    const width = item.width || 300;
    const height = item.height || 260;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2;
    const r = Math.min(width, height) * 0.34;
    const step = (Math.PI * 2) / n;
    const pt = (i, val) => {
      const ang = -Math.PI / 2 + i * step;
      const ratio = Math.max(0, Math.min(1, Number(val || 0) / maxVal));
      return [cx + Math.cos(ang) * r * ratio, cy + Math.sin(ang) * r * ratio];
    };

    // 背景蛛网环
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    [0.25, 0.5, 0.75, 1].forEach((lv) => {
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const [x, y] = pt(i, lv * maxVal);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    });

    // 轴线与中文标签
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#cbd5e1';
    for (let i = 0; i < n; i++) {
      const [x, y] = pt(i, maxVal);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.stroke();

      const ang = -Math.PI / 2 + i * step;
      const lx = cx + Math.cos(ang) * (r + 22);
      const ly = cy + Math.sin(ang) * (r + 18);
      ctx.textAlign = Math.cos(ang) > 0.25 ? 'left' : (Math.cos(ang) < -0.25 ? 'right' : 'center');
      ctx.textBaseline = 'middle';
      ctx.fillText(String(axes[i].label || '').slice(0, 5), lx, ly);
    }

    // 基准参考虚线
    if (refVal != null) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const [x, y] = pt(i, refVal);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 历史对比虚线
    if (Array.isArray(prevVals) && prevVals.length === n) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const [x, y] = pt(i, prevVals[i] == null ? 0 : prevVals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 当前实线多边形
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const [x, y] = pt(i, currentVals[i] == null ? 0 : currentVals[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(163, 230, 53, 0.24)';
    ctx.fill();
    ctx.strokeStyle = '#a3e635';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    for (let i = 0; i < n; i++) {
      if (currentVals[i] == null) continue;
      const [x, y] = pt(i, currentVals[i]);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#bef264';
      ctx.fill();
    }
  });
}

module.exports = { drawPolygonRadar };
