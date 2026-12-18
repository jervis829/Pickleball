'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');

const DEFAULT_AGE_GROUPS = CONST.AGE_GROUPS;

Page({
  data: {
    loading: true,
    creating: false,
    showCreate: false,
    keyword: '',
    filterTag: 'all',
    students: [],
    filtered: [],
    knownVenues: [],
    entitlement: null,
    genders: [
      { id: 'male', label: '男' },
      { id: 'female', label: '女' }
    ],
    genderIdx: 0,
    ageGroups: DEFAULT_AGE_GROUPS,
    ageIdx: 2,
    form: { name: '', phone: '', venueName: '', racketBg: '', target: '3.0', injury: '' }
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    if (wx.getStorageSync('pkb_mp_open_create_stu')) {
      wx.removeStorageSync('pkb_mp_open_create_stu');
      this.setData({ showCreate: true });
    }
    this.loadList();
  },

  onPullDownRefresh() {
    this.loadList().finally(() => wx.stopPullDownRefresh());
  },

  async loadList() {
    this.setData({ loading: true });
    try {
      const cfgData = await getApp().ensureConfigLoaded();
      const bat = cfgData && cfgData.battery;
      const ageGroups = (bat && bat.ageGroups && bat.ageGroups.length) ? bat.ageGroups : DEFAULT_AGE_GROUPS;
      const [stuRes, saasRes] = await Promise.all([
        api.listStudents(),
        api.saasMe().catch(() => null)
      ]);
      const items = ((stuRes && stuRes.items) || []).map(s => ({
        ...s,
        genderLabel: s.gender === 'female' ? '女' : '男',
        overallScoreText: Number(s.overallScore || 0).toFixed(1),
        latestFitnessText: s.latestFitnessIndex != null ? String(s.latestFitnessIndex) : ''
      }));
      const ent = (saasRes && saasRes.entitlement) || api.getSession().entitlement;
      const knownVenues = (saasRes && saasRes.knownVenues) || [];
      this.setData({
        loading: false,
        students: items,
        ageGroups,
        entitlement: ent,
        knownVenues
      }, () => this.applyFilter());
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载学员失败', icon: 'none' });
    }
  },

  applyFilter() {
    const q = String(this.data.keyword || '').trim().toLowerCase();
    const tag = this.data.filterTag || 'all';
    const list = this.data.students.filter(s => {
      if (q) {
        const hit = (s.name || '').toLowerCase().includes(q)
          || (s.venueName || '').toLowerCase().includes(q)
          || (s.racketBg || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (tag === 'youth') return s.fitnessAgeGroup === 'u12' || s.fitnessAgeGroup === 'u17';
      if (tag === 'adult') return s.fitnessAgeGroup !== 'u12' && s.fitnessAgeGroup !== 'u17';
      if (tag === 'need_fit') return s.latestFitnessIndex == null;
      return true;
    });
    this.setData({ filtered: list });
  },

  setFilterTag(e) {
    this.setData({ filterTag: e.currentTarget.dataset.tag }, () => this.applyFilter());
  },

  onSearchInput(e) {
    this.setData({ keyword: e.detail.value }, () => this.applyFilter());
  },

  toggleCreateForm() {
    this.setData({ showCreate: !this.data.showCreate });
  },

  onFormInput(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [`form.${k}`]: e.detail.value });
  },

  pickVenue(e) {
    this.setData({ 'form.venueName': e.currentTarget.dataset.v });
  },

  onGenderChange(e) { this.setData({ genderIdx: Number(e.detail.value) }); },
  onAgeChange(e) { this.setData({ ageIdx: Number(e.detail.value) }); },

  async submitCreate() {
    const f = this.data.form;
    if (!String(f.name || '').trim()) {
      return wx.showToast({ title: '请填写学员姓名', icon: 'none' });
    }
    this.setData({ creating: true });
    try {
      const gender = this.data.genders[this.data.genderIdx].id;
      const fitnessAgeGroup = this.data.ageGroups[this.data.ageIdx].id;
      const res = await api.createStudent({
        name: f.name.trim(),
        gender,
        fitnessAgeGroup,
        phone: f.phone.trim(),
        venueName: f.venueName.trim(),
        racketBg: f.racketBg.trim(),
        target: f.target.trim() || '3.0',
        injury: f.injury.trim()
      });
      this.setData({
        showCreate: false,
        form: { name: '', phone: '', venueName: '', racketBg: '', target: '3.0', injury: '' }
      });
      wx.showToast({ title: '建档成功', icon: 'success' });
      await this.loadList();
      if (res && res.student && res.student.id) {
        wx.navigateTo({ url: `/pages/student-detail/student-detail?id=${encodeURIComponent(res.student.id)}` });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '建档失败', icon: 'none' });
    } finally {
      this.setData({ creating: false });
    }
  },

  openDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/student-detail/student-detail?id=${encodeURIComponent(id)}` });
  }
});
