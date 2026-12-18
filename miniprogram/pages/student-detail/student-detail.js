'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');
const { drawPolygonRadar } = require('../../utils/radar');

function formatSw(ms) {
  const clamped = Math.max(0, ms);
  const tenths = Math.floor(clamped / 100);
  const sTot = Math.floor(tenths / 10);
  return `${String(Math.floor(sTot / 60)).padStart(2, '0')}:${String(sTot % 60).padStart(2, '0')}.${tenths % 10}`;
}

Page({
  data: {
    studentId: '',
    tab: 'tech',
    modFilter: 'all',
    practicedModCount: 0,
    pendingModCount: 0,
    editing: false,
    batchMode: false,
    batchMap: {},
    batchCount: 0,
    savingFit: false,
    student: null,
    genderLabel: '男',
    overallScoreText: '0.0',
    categories: [],
    modules: [],
    visibleModules: [],
    latestFitness: null,
    shareToken: '',
    shareUrl: '',
    shareType: 'tech',
    editForm: { name: '', venueName: '', target: '', injury: '' },
    fitForm: { power: '', reaction: '', mobility: '', balance: '', bendLevel: '3', endurance: '' },
    fitSkip: { power: false, reaction: false, mobility: false, balance: false, flexibility: false, endurance: false },
    swModes: CONST.STOPWATCH_MODES,
    swMode: 'power',
    swModeDesc: '正计时：测 10 次半蹲用时',
    swIsCount: false,
    swRunning: false,
    swElapsedMs: 0,
    swCount: 0,
    swDisplay: '00:00.0'
  },

  _swTimer: null,
  _swLastTick: 0,
  _swHalfAlerted: false,
  _swDoneAlerted: false,
  _didInitModFilter: false,

  onLoad(options) {
    const id = decodeURIComponent((options && options.id) || '');
    const tab = (options && options.tab === 'fitness') ? 'fitness' : 'tech';
    this.setData({ studentId: id, tab });
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    if (this.data.studentId) this.loadReport();
  },

  onUnload() {
    this.clearSwTimer();
  },

  onPullDownRefresh() {
    this.loadReport().finally(() => wx.stopPullDownRefresh());
  },

  async loadReport() {
    try {
      const rpt = await api.getStudentReport(this.data.studentId);
      const stu = rpt.student;
      const live = rpt.liveAssessment || { categories: [], modules: [], overallScore: 0 };
      const cats = (live.categories || []).map(c => ({
        ...c,
        scoreText: Number(c.score || 0).toFixed(1),
        pct: Math.min(100, Math.round((Number(c.score) || 0) * 10))
      }));
      const batch = this.data.batchMap || {};
      const mods = (live.modules || []).map(m => ({
        ...m,
        displayScore: batch[m.code] !== undefined ? batch[m.code] : m.score
      }));
      const practiced = mods.filter(m => m.practiceCount > 0).length;
      const pending = mods.length - practiced;
      let modFilter = this.data.modFilter;
      if (!this._didInitModFilter) {
        this._didInitModFilter = true;
        modFilter = (practiced >= 1 && practiced <= 12) ? 'practiced' : 'all';
      }
      const latestFit = rpt.latestFitness || null;
      this.setData({
        student: stu,
        genderLabel: stu.gender === 'female' ? '女' : '男',
        overallScoreText: Number(live.overallScore || 0).toFixed(1),
        categories: cats,
        modules: mods,
        practicedModCount: practiced,
        pendingModCount: pending,
        modFilter,
        latestFitness: latestFit,
        editForm: {
          name: stu.name || '',
          venueName: stu.venueName || '',
          target: stu.target || '3.0',
          injury: stu.injury || ''
        }
      }, () => {
        this.applyModFilter();
        this.drawActiveRadar();
      });
    } catch (err) {
      wx.showToast({ title: err.message || '加载报告失败', icon: 'none' });
    }
  },

  applyModFilter() {
    const f = this.data.modFilter;
    const all = this.data.modules || [];
    const vis = f === 'practiced'
      ? all.filter(m => m.practiceCount > 0)
      : (f === 'pending' ? all.filter(m => !m.practiceCount) : all);
    this.setData({ visibleModules: vis });
  },

  setModFilter(e) {
    this.setData({ modFilter: e.currentTarget.dataset.f }, () => this.applyModFilter());
  },

  drawActiveRadar() {
    if (this.data.tab === 'tech' && this.data.categories.length) {
      drawPolygonRadar(
        this,
        'techRadar',
        this.data.categories.map(c => ({ label: c.name.slice(0, 4) })),
        this.data.categories.map(c => c.score),
        null,
        { maxVal: 10, refVal: 6 }
      );
    } else if (this.data.tab === 'fitness' && this.data.latestFitness) {
      const dims = this.data.latestFitness.dimensions || [];
      drawPolygonRadar(
        this,
        'fitRadar',
        dims.map(d => ({ label: d.name })),
        dims.map(d => d.score),
        null,
        { maxVal: 100, refVal: 60 }
      );
    }
  },

  setTab(e) {
    this.setData({ tab: e.currentTarget.dataset.t }, () => this.drawActiveRadar());
  },

  toggleEdit() { this.setData({ editing: !this.data.editing }); },

  onEditInput(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [`editForm.${k}`]: e.detail.value });
  },

  async saveEditStudent() {
    const f = this.data.editForm;
    if (!String(f.name || '').trim()) return wx.showToast({ title: '姓名不能为空', icon: 'none' });
    try {
      await api.updateStudent(this.data.studentId, {
        name: f.name.trim(),
        venueName: f.venueName.trim(),
        target: f.target.trim() || '3.0',
        injury: f.injury.trim()
      });
      this.setData({ editing: false });
      wx.showToast({ title: '档案已更新', icon: 'success' });
      this.loadReport();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  deleteStudent() {
    wx.showModal({
      title: '删除学员档案',
      content: '确认删除该学员档案？删除后将不再显示。',
      confirmColor: '#ef4444',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await api.deleteStudent(this.data.studentId);
          wx.showToast({ title: '已删除', icon: 'success' });
          wx.navigateBack();
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' });
        }
      }
    });
  },

  toggleBatchMode() {
    const next = !this.data.batchMode;
    this.setData({ batchMode: next, batchMap: {}, batchCount: 0 }, () => this.loadReport());
  },

  async tapModuleScore(e) {
    const code = e.currentTarget.dataset.code;
    const val = Number(e.currentTarget.dataset.val);
    if (this.data.batchMode) {
      const nextMap = { ...this.data.batchMap, [code]: val };
      const mods = this.data.modules.map(m => m.code === code ? { ...m, displayScore: val } : m);
      this.setData({ batchMap: nextMap, batchCount: Object.keys(nextMap).length, modules: mods }, () => this.applyModFilter());
      return;
    }
    try {
      await api.updateStudentScores(this.data.studentId, { [code]: val }, { createSnapshot: false });
      wx.showToast({ title: `${code} 已更新为 ${val} 分`, icon: 'success' });
      this.loadReport();
    } catch (err) {
      wx.showToast({ title: err.message || '改分失败', icon: 'none' });
    }
  },

  async commitBatchScores() {
    const map = this.data.batchMap;
    if (!Object.keys(map).length) return;
    try {
      await api.updateStudentScores(this.data.studentId, map, { createSnapshot: false });
      this.setData({ batchMode: false, batchMap: {}, batchCount: 0 });
      wx.showToast({ title: '批量评分已保存', icon: 'success' });
      this.loadReport();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  async createAndCopyShare(e) {
    const reportType = e.currentTarget.dataset.type || 'tech';
    try {
      const res = await api.createShareLink({ studentId: this.data.studentId, reportType, expiresDays: 30 });
      const url = `${api.getBaseUrl()}${res.sharePath || ('/s/' + res.token)}`;
      this.setData({ shareToken: res.token, shareUrl: url, shareType: reportType });
      wx.showToast({ title: '分享链接已生成', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err.message || '生成分享失败', icon: 'none' });
    }
  },

  copyShareUrl() {
    if (!this.data.shareUrl) return;
    wx.setClipboardData({ data: this.data.shareUrl });
  },

  onShareAppMessage() {
    const stuName = (this.data.student && this.data.student.name) || '学员';
    if (this.data.shareToken) {
      return {
        title: `${stuName} 的匹克球专属成长报告`,
        path: `/pages/share-view/share-view?token=${encodeURIComponent(this.data.shareToken)}`
      };
    }
    return { title: `${stuName} · 匹克球评估报告` };
  },

  /* ---------- 4 模式球场秒表 ---------- */
  clearSwTimer() {
    if (this._swTimer) { clearInterval(this._swTimer); this._swTimer = null; }
  },

  getCurrentModeMeta() {
    return CONST.STOPWATCH_MODES.find(m => m.id === this.data.swMode) || CONST.STOPWATCH_MODES[0];
  },

  updateSwDisplay(ms) {
    const meta = this.getCurrentModeMeta();
    const target = meta.targetMs || 0;
    const showMs = meta.kind === 'countdown'
      ? Math.max(0, target - ms)
      : (target > 0 ? Math.min(target, ms) : ms);
    this.setData({ swElapsedMs: ms, swDisplay: formatSw(showMs) });
  },

  setSwMode(e) {
    const id = e.currentTarget.dataset.m;
    const meta = CONST.STOPWATCH_MODES.find(m => m.id === id) || CONST.STOPWATCH_MODES[0];
    this.setData({
      swMode: id,
      swModeDesc: meta.kind === 'countdown' ? `倒计时 ${Math.round(meta.targetMs / 1000)}s · 边看边点 +1` : (meta.targetMs ? '正计时（60s封顶）' : '正计时：测 10 次半蹲用时'),
      swIsCount: meta.kind === 'countdown'
    }, () => this.resetSw());
  },

  resetSw() {
    this.clearSwTimer();
    this._swHalfAlerted = false;
    this._swDoneAlerted = false;
    this.setData({ swRunning: false, swCount: 0 });
    this.updateSwDisplay(0);
  },

  toggleSw() {
    if (this.data.swRunning) {
      this.clearSwTimer();
      this.setData({ swRunning: false });
      return;
    }
    this._swLastTick = Date.now();
    this.setData({ swRunning: true });
    this._swTimer = setInterval(() => {
      const now = Date.now();
      const nextMs = this.data.swElapsedMs + (now - this._swLastTick);
      this._swLastTick = now;
      const meta = this.getCurrentModeMeta();
      const target = meta.targetMs || 0;
      if (meta.halfAlertMs && nextMs >= meta.halfAlertMs && !this._swHalfAlerted) {
        this._swHalfAlerted = true;
        wx.vibrateShort({ type: 'medium' });
      }
      if (target > 0 && nextMs >= target && !this._swDoneAlerted) {
        this._swDoneAlerted = true;
        this.clearSwTimer();
        this.setData({ swRunning: false });
        this.updateSwDisplay(target);
        wx.vibrateLong();
        wx.showToast({ title: meta.kind === 'countdown' ? '计时结束！点填入即可' : '已达 60s 封顶', icon: 'none' });
        return;
      }
      this.updateSwDisplay(nextMs);
    }, 100);
  },

  bumpSwCount(e) {
    const d = Number(e.currentTarget.dataset.d || 0);
    const next = Math.max(0, (this.data.swCount || 0) + d);
    this.setData({ swCount: next });
    if (d > 0) wx.vibrateShort({ type: 'light' });
  },

  applySwValue() {
    const meta = this.getCurrentModeMeta();
    const dim = meta.dim;
    if (meta.kind === 'countdown') {
      const cnt = this.data.swCount || 0;
      this.setData({ [`fitForm.${dim}`]: String(cnt), [`fitSkip.${dim}`]: false });
      return wx.showToast({ title: `已写入 ${cnt} 次`, icon: 'success' });
    }
    let secs = Math.round((this.data.swElapsedMs / 1000) * 10) / 10;
    if (dim === 'balance') secs = Math.min(60, secs);
    if (secs <= 0) return wx.showToast({ title: '请先启动秒表计时', icon: 'none' });
    this.setData({ [`fitForm.${dim}`]: String(secs), [`fitSkip.${dim}`]: false });
    wx.showToast({ title: `已写入 ${secs} 秒`, icon: 'success' });
  },

  onFitInput(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [`fitForm.${k}`]: e.detail.value });
  },

  pickFitPill(e) {
    const { k, v } = e.currentTarget.dataset;
    this.setData({ [`fitForm.${k}`]: String(v) });
  },

  toggleSkip(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [`fitSkip.${k}`]: !this.data.fitSkip[k] });
  },

  async submitFitness() {
    const f = this.data.fitForm;
    const sk = this.data.fitSkip;
    const raw = {};
    if (sk.power) raw.power = { skipped: true, reason: '伤病保护' };
    else if (f.power !== '') raw.power = { value: Number(f.power) };

    if (sk.reaction) raw.reaction = { skipped: true, reason: '伤病保护' };
    else if (f.reaction !== '') raw.reaction = { value: Number(f.reaction) };

    if (sk.mobility) raw.mobility = { skipped: true, reason: '伤病保护' };
    else if (f.mobility !== '') raw.mobility = { value: Number(f.mobility) };

    if (sk.balance) raw.balance = { skipped: true, reason: '伤病保护' };
    else if (f.balance !== '') raw.balance = { value: Number(f.balance) };

    if (sk.flexibility) raw.flexibility = { skipped: true, reason: '伤病保护' };
    else if (f.bendLevel !== '') raw.flexibility = { bendLevel: Number(f.bendLevel), shoulderLevel: Number(f.bendLevel) };

    if (sk.endurance) raw.endurance = { skipped: true, reason: '伤病保护' };
    else if (f.endurance !== '') raw.endurance = { value: Number(f.endurance) };

    this.setData({ savingFit: true });
    try {
      await api.saveFitnessReport(this.data.studentId, {
        gender: this.data.student.gender,
        ageGroup: this.data.student.fitnessAgeGroup,
        raw,
        createSnapshot: true
      });
      wx.showToast({ title: '体能报告已保存', icon: 'success' });
      this.loadReport();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingFit: false });
    }
  }
});
