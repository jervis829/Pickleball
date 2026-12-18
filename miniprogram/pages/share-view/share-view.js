'use strict';
const api = require('../../utils/api');
const { drawPolygonRadar } = require('../../utils/radar');

Page({
  data: {
    token: '',
    loading: true,
    error: '',
    report: null,
    overallText: '0.0',
    categories: []
  },

  onLoad(options) {
    const token = decodeURIComponent((options && options.token) || '');
    this.setData({ token });
    if (token) this.loadReport();
    else this.setData({ loading: false, error: '无效的报告分享凭证' });
  },

  async loadReport() {
    this.setData({ loading: true, error: '' });
    try {
      const rpt = await api.getPublicSharedReport(this.data.token);
      const snap = rpt.latestSnapshot || {};
      const cats = (snap.categories || []).map(c => ({
        ...c,
        scoreText: Number(c.score || 0).toFixed(1),
        pct: Math.min(100, Math.round((Number(c.score) || 0) * 10))
      }));
      const ov = rpt.lessonCard ? rpt.lessonCard.overallScore : (snap.overallScore || 0);
      this.setData({
        loading: false,
        report: rpt,
        overallText: Number(ov || 0).toFixed(1),
        categories: cats
      }, () => {
        if (rpt.reportType === 'fitness' && rpt.latestFitness) {
          const dims = rpt.latestFitness.dimensions || [];
          drawPolygonRadar(this, 'shareFitRadar', dims.map(d => ({ label: d.name })), dims.map(d => d.score), null, { maxVal: 100, refVal: 60 });
        } else if (rpt.reportType === 'tech' && cats.length) {
          drawPolygonRadar(this, 'shareTechRadar', cats.map(c => ({ label: c.name.slice(0, 4) })), cats.map(c => c.score), null, { maxVal: 10, refVal: 6 });
        }
      });
    } catch (err) {
      this.setData({ loading: false, error: err.message || '报告不存在或已过期' });
    }
  },

  goPromoCard() {
    const code = this.data.report && this.data.report.coachBrand && this.data.report.coachBrand.inviteCode;
    if (!code) return;
    wx.navigateTo({ url: `/pages/promo-card/promo-card?coach=${encodeURIComponent(code)}` });
  },

  onShareAppMessage() {
    const name = (this.data.report && this.data.report.student && this.data.report.student.name) || '学员';
    return {
      title: `${name} 的匹克球成长报告`,
      path: `/pages/share-view/share-view?token=${encodeURIComponent(this.data.token)}`
    };
  }
});
