'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

Page({
  data: {
    loading: true,
    creating: false,
    showCreate: false,
    plans: [],
    activePlan: null,
    students: [],
    selectedStudentIds: [],
    knownVenues: [],
    minuteOpts: [
      { value: 60, label: '60 分钟（标准）' },
      { value: 90, label: '90 分钟（强化）' }
    ],
    minIdx: 0,
    intervalOpts: CONST.INTERVAL_OPTS,
    intervalIdx: 0,
    editLesson: null,
    modeOpts: [
      { value: 'basic_first', label: '初阶顺排 + 进阶顺延' },
      { value: 'advanced_only', label: '进阶选修专练' }
    ],
    modeIdx: 0,
    form: { name: '', totalLessons: '12', startDate: todayIso(), startTime: '', venueName: '' }
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    this.loadData();
  },

  onPullDownRefresh() {
    this.loadData().finally(() => wx.stopPullDownRefresh());
  },

  async loadData() {
    this.setData({ loading: true });
    try {
      const [planRes, stuRes, saasRes] = await Promise.all([
        api.listPlans(),
        api.listStudents(),
        api.saasMe().catch(() => null)
      ]);
      const plans = ((planRes && planRes.items) || []).map(p => ({
        ...p,
        packageLabel: p.packageType === 'solo' ? '1v1私教' : `小班(${(p.students || []).length}人)`,
        progressPct: p.totalLessons ? Math.min(100, Math.round((p.usedLessons / p.totalLessons) * 100)) : 0,
        studentSummary: (p.students || []).map(s => `${s.name}(${s.usedLessonsInPlan || 0}/${p.totalLessons})`).join('、')
      }));
      const students = ((stuRes && stuRes.items) || []).map((s, idx) => ({
        ...s,
        checked: idx === 0
      }));
      const curId = this.data.activePlan && this.data.activePlan.id;
      const activePlan = plans.find(p => p.id === curId) || plans[0] || null;
      this.setData({
        loading: false,
        plans,
        activePlan,
        students,
        selectedStudentIds: students.length ? [students[0].id] : [],
        knownVenues: (saasRes && saasRes.knownVenues) || []
      });
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载计划失败', icon: 'none' });
    }
  },

  toggleCreate() {
    this.setData({ showCreate: !this.data.showCreate });
  },

  onSelectStudents(e) {
    this.setData({ selectedStudentIds: e.detail.value || [] });
  },

  onFormInput(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [`form.${k}`]: e.detail.value });
  },

  pickVenue(e) { this.setData({ 'form.venueName': e.currentTarget.dataset.v }); },
  onMinChange(e) { this.setData({ minIdx: Number(e.detail.value) }); },
  onIntervalChange(e) { this.setData({ intervalIdx: Number(e.detail.value) }); },
  onModeChange(e) { this.setData({ modeIdx: Number(e.detail.value) }); },
  onStartDateChange(e) { this.setData({ 'form.startDate': e.detail.value }); },
  onStartTimeChange(e) { this.setData({ 'form.startTime': e.detail.value }); },

  async submitCreatePlan() {
    if (!this.data.selectedStudentIds.length) {
      return wx.showToast({ title: '请至少选择 1 名学员', icon: 'none' });
    }
    this.setData({ creating: true });
    try {
      const f = this.data.form;
      const plan = await api.createPlan({
        studentIds: this.data.selectedStudentIds,
        name: f.name.trim(),
        totalLessons: Number(f.totalLessons) || 12,
        defaultMinutes: this.data.minuteOpts[this.data.minIdx].value,
        intervalDays: this.data.intervalOpts[this.data.intervalIdx].value,
        startDate: f.startDate || todayIso(),
        startTime: f.startTime || undefined,
        venueName: f.venueName.trim(),
        trackMode: this.data.modeOpts[this.data.modeIdx].value
      });
      this.setData({ showCreate: false });
      wx.showToast({ title: `已生成 ${plan.totalLessons} 节计划`, icon: 'success' });
      await this.loadData();
      this.setData({ activePlan: this.data.plans.find(x => x.id === plan.id) || this.data.plans[0] });
    } catch (err) {
      wx.showToast({ title: err.message || '创建计划失败', icon: 'none' });
    } finally {
      this.setData({ creating: false });
    }
  },

  selectPlan(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.data.plans.find(p => p.id === id) || null;
    this.setData({ activePlan: found });
  },

  shiftPendingDates() {
    const plan = this.data.activePlan;
    if (!plan) return;
    const firstPending = (plan.lessons || []).find(l => l.status !== 'completed');
    if (!firstPending) return wx.showToast({ title: '暂无待上课次', icon: 'none' });
    wx.showModal({
      title: '批量顺延未上课次',
      content: `从第 ${firstPending.seq} 节起，将所有待上课次整体顺延 7 天？（已完课次不受影响）`,
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const out = await api.shiftPlanDates(plan.id, { fromLessonId: firstPending.id, shiftDays: 7 });
          wx.showToast({ title: `已顺延 ${out.shiftedCount || 0} 节课`, icon: 'success' });
          this.loadData();
        } catch (err) {
          wx.showToast({ title: err.message || '顺延失败', icon: 'none' });
        }
      }
    });
  },

  openLesson(e) {
    const { plan, lesson } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/lesson/lesson?planId=${encodeURIComponent(plan)}&lessonId=${encodeURIComponent(lesson)}` });
  },

  startEditLesson(e) {
    const id = e.currentTarget.dataset.lesson;
    const plan = this.data.activePlan;
    if (!plan) return;
    const found = (plan.lessons || []).find(l => l.id === id);
    if (!found) return;
    this.setData({
      editLesson: {
        id: found.id,
        seq: found.seq,
        moduleTitle: found.moduleTitle,
        plannedDate: found.plannedDate || todayIso(),
        startTime: found.startTime || plan.defaultStartTime || '',
        venueName: found.venueName || plan.venueName || ''
      }
    });
  },

  closeEditLesson() { this.setData({ editLesson: null }); },
  onEditLesDate(e) { this.setData({ 'editLesson.plannedDate': e.detail.value }); },
  onEditLesTime(e) { this.setData({ 'editLesson.startTime': e.detail.value }); },
  onEditLesVenue(e) { this.setData({ 'editLesson.venueName': e.detail.value }); },

  async saveEditLesson() {
    const el = this.data.editLesson;
    const plan = this.data.activePlan;
    if (!el || !plan) return;
    try {
      await api.patchPlanLesson(plan.id, el.id, {
        plannedDate: el.plannedDate,
        startTime: el.startTime,
        venueName: String(el.venueName || '').trim()
      });
      this.setData({ editLesson: null });
      wx.showToast({ title: '已保存单节调整', icon: 'success' });
      this.loadData();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  openPlanMenu() {
    const plan = this.data.activePlan;
    if (!plan) return;
    wx.showActionSheet({
      itemList: ['未上课次顺延 7 天', '删除整个教学计划'],
      success: (res) => {
        if (res.tapIndex === 0) return this.shiftPendingDates();
        if (res.tapIndex === 1) {
          wx.showModal({
            title: '确认删除计划',
            content: `确认删除「${plan.name}」？已完课历史学员评分会保留，但计划课表将被删除。`,
            confirmColor: '#ef4444',
            success: async (mr) => {
              if (!mr.confirm) return;
              try {
                await api.deletePlan(plan.id);
                this.setData({ activePlan: null });
                wx.showToast({ title: '已删除计划', icon: 'success' });
                this.loadData();
              } catch (err) {
                wx.showToast({ title: err.message || '删除失败', icon: 'none' });
              }
            }
          });
        }
      }
    });
  }
});
