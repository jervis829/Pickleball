'use strict';
const api = require('../../utils/api');

function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

Page({
  data: {
    todayStr: todayIso(),
    loading: true,
    entitlement: null,
    inviteCode: '',
    firstStudentId: '',
    studentCount: 0,
    planCount: 0,
    newLeadsCount: 0,
    todayLessons: [],
    laterLessons: [],
    recentDoneLessons: []
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    this.loadBoard();
  },

  onPullDownRefresh() {
    this.loadBoard().finally(() => wx.stopPullDownRefresh());
  },

  async loadBoard() {
    this.setData({ loading: true });
    try {
      await getApp().ensureConfigLoaded();
      const [stuRes, planRes, saasRes] = await Promise.all([
        api.listStudents(),
        api.listPlans(),
        api.saasMe().catch(() => null)
      ]);
      const students = (stuRes && stuRes.items) || [];
      const plans = (planRes && planRes.items) || [];
      const today = todayIso();
      const todayLessons = [];
      const laterLessons = [];
      const doneLessons = [];

      for (const p of plans) {
        const names = (p.students || []).map(s => s.name).join('、') || '未选学员';
        for (const l of (p.lessons || [])) {
          const item = {
            planId: p.id,
            planName: p.name,
            lessonId: l.id,
            seq: l.seq,
            moduleCode: l.moduleCode,
            moduleTitle: l.moduleTitle,
            plannedDate: l.plannedDate || '9999-99-99',
            dateLabel: l.plannedDate || '待定日期',
            startTime: l.startTime || p.defaultStartTime || '',
            venueName: l.venueName || p.venueName || '',
            minutes: l.minutes || 60,
            studentNames: names
          };
          if (l.status === 'completed') {
            doneLessons.push(item);
          } else if (item.plannedDate === today) {
            todayLessons.push(item);
          } else {
            laterLessons.push(item);
          }
        }
      }

      todayLessons.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || '') || a.seq - b.seq);
      laterLessons.sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.seq - b.seq);
      doneLessons.sort((a, b) => b.plannedDate.localeCompare(a.plannedDate) || b.seq - a.seq);

      const ent = (saasRes && saasRes.entitlement) || api.getSession().entitlement;
      const u = (ent && ent.user) || api.getSession().user || {};
      const inviteCode = u.inviteCode || (saasRes && saasRes.referralSummary && saasRes.referralSummary.inviteCode) || '';
      const newLeadsCount = (saasRes && saasRes.leadsSummary && saasRes.leadsSummary.newCount) || 0;

      this.setData({
        loading: false,
        todayStr: today,
        entitlement: ent,
        inviteCode,
        firstStudentId: students[0] ? students[0].id : '',
        studentCount: students.length,
        planCount: plans.length,
        newLeadsCount,
        todayLessons,
        laterLessons: laterLessons.slice(0, 15),
        recentDoneLessons: doneLessons.slice(0, 5)
      });
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  openLesson(e) {
    const { plan, lesson } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/lesson/lesson?planId=${encodeURIComponent(plan)}&lessonId=${encodeURIComponent(lesson)}` });
  },

  goQuickAddStudent() {
    wx.setStorageSync('pkb_mp_open_create_stu', '1');
    wx.switchTab({ url: '/pages/students/students' });
  },

  goQuickStopwatch() {
    if (this.data.firstStudentId) {
      wx.navigateTo({ url: `/pages/student-detail/student-detail?id=${encodeURIComponent(this.data.firstStudentId)}&tab=fitness` });
    } else {
      wx.switchTab({ url: '/pages/students/students' });
    }
  },

  goMyPromoCard() {
    if (this.data.inviteCode) {
      wx.navigateTo({ url: `/pages/promo-card/promo-card?coach=${encodeURIComponent(this.data.inviteCode)}` });
    } else {
      wx.switchTab({ url: '/pages/account/account' });
    }
  },

  goStudents() { wx.switchTab({ url: '/pages/students/students' }); },
  goPlans() { wx.switchTab({ url: '/pages/plans/plans' }); },
  goAccountLeads() { wx.switchTab({ url: '/pages/account/account' }); }
});
