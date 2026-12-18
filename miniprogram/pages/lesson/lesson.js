'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');

Page({
  data: {
    planId: '',
    lessonId: '',
    plan: null,
    detail: null,
    segments: [],
    allSegOpen: false,
    safetyAlertText: '',
    coachNote: '',
    reviewForms: [],
    lockedReviews: [],
    submitting: false,
    lessonShareToken: '',
    lessonShareStudentName: '',
    feedbackTags: CONST.QUICK_FEEDBACK_TAGS,
    homeworkTags: CONST.QUICK_HOMEWORK_TAGS
  },

  onLoad(options) {
    this.setData({
      planId: decodeURIComponent((options && options.planId) || ''),
      lessonId: decodeURIComponent((options && options.lessonId) || '')
    });
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    if (this.data.planId && this.data.lessonId) this.loadDetail();
  },

  onPullDownRefresh() {
    this.loadDetail().finally(() => wx.stopPullDownRefresh());
  },

  async loadDetail(prefillReviews) {
    try {
      const [plan, detail] = await Promise.all([
        api.getPlan(this.data.planId),
        api.getLessonDetail(this.data.planId, this.data.lessonId)
      ]);
      const pc = detail.planContent || {};
      const segs = (pc.segments || []).map((seg, i) => ({
        ...seg,
        open: i === 2 || i === 3 || (pc.segments || []).length <= 2,
        fitnessLinkText: (seg.fitnessLink || []).join('｜'),
        homeText: (seg.homePrescriptions || []).join('｜')
      }));
      const planLes = (plan.lessons || []).find(l => l.id === this.data.lessonId);
      const rawRevs = (planLes && planLes.reviews) || [];
      const pfList = Array.isArray(prefillReviews) ? prefillReviews : null;
      const students = detail.students || [];

      const reviewForms = students.map(st => {
        const pf = pfList ? pfList.find(x => x.studentId === st.id) : null;
        const sc = pf && pf.moduleScores && pf.moduleScores[pc.moduleCode] !== undefined
          ? Number(pf.moduleScores[pc.moduleCode])
          : (st.currentModuleScore > 0 ? st.currentModuleScore : null);
        return {
          studentId: st.id,
          studentName: st.name,
          currentScore: st.currentModuleScore || 0,
          attend: pf ? pf.attend : 'present',
          score: sc,
          feedback: pf ? (pf.feedback || '') : '',
          homework: pf ? (pf.homework || '') : ''
        };
      });

      const lockedReviews = rawRevs.map(rv => {
        const st = students.find(x => x.id === rv.studentId);
        return {
          ...rv,
          studentName: st ? st.name : rv.studentId,
          scoreSummary: rv.attend === 'present' && rv.moduleScores
            ? Object.entries(rv.moduleScores).map(([k, v]) => `${k}:${v}分`).join(' · ')
            : ''
        };
      });

      this.setData({
        plan,
        detail,
        segments: segs,
        allSegOpen: segs.every(s => s.open),
        safetyAlertText: (pc.safetyAlerts || []).join('；'),
        coachNote: (detail.lesson && detail.lesson.coachNote) || '',
        reviewForms,
        lockedReviews
      });
    } catch (err) {
      wx.showToast({ title: err.message || '加载教案失败', icon: 'none' });
    }
  },

  toggleSeg(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const cur = this.data.segments[idx].open;
    this.setData({ [`segments[${idx}].open`]: !cur });
  },

  toggleAllSegments() {
    const next = !this.data.allSegOpen;
    const segs = (this.data.segments || []).map(s => ({ ...s, open: next }));
    this.setData({ segments: segs, allSegOpen: next });
  },

  scrollToReview() {
    wx.pageScrollTo({ selector: '#reviewAnchor', duration: 250 });
  },

  onCoachNote(e) { this.setData({ coachNote: e.detail.value }); },

  toggleAttend(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const cur = this.data.reviewForms[idx].attend;
    this.setData({ [`reviewForms[${idx}].attend`]: cur === 'present' ? 'absent' : 'present' });
  },

  pickScore(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const val = Number(e.currentTarget.dataset.val);
    this.setData({ [`reviewForms[${idx}].score`]: val });
  },

  appendTag(e) {
    const { idx, k, tag } = e.currentTarget.dataset;
    const i = Number(idx);
    const cur = String(this.data.reviewForms[i][k] || '').trim();
    if (cur.includes(tag)) return;
    const next = cur ? `${cur}；${tag}` : tag;
    this.setData({ [`reviewForms[${i}].${k}`]: next });
  },

  onRevInput(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const k = e.currentTarget.dataset.k;
    this.setData({ [`reviewForms[${idx}].${k}`]: e.detail.value });
  },

  async submitComplete() {
    this.setData({ submitting: true });
    try {
      const studentReviews = this.data.reviewForms.map(r => ({
        studentId: r.studentId,
        attend: r.attend,
        score: r.attend === 'present' && r.score != null ? Number(r.score) : undefined,
        feedback: r.feedback.trim(),
        homework: r.attend === 'present' ? r.homework.trim() : ''
      }));
      await api.completeLesson(this.data.planId, this.data.lessonId, {
        coachNote: this.data.coachNote.trim(),
        studentReviews
      });
      wx.showToast({ title: '课次已结算并锁定', icon: 'success' });
      this.loadDetail();
    } catch (err) {
      wx.showToast({ title: err.message || '结算失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  reopenLesson() {
    wx.showModal({
      title: '解锁重评本课',
      content: '将无损撤回本课生成的加分、练习次数、个人扣课与课后记录，方便重新核对保存。确认继续？',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const out = await api.reopenLesson(this.data.planId, this.data.lessonId);
          wx.showToast({ title: '已解锁并回填原评', icon: 'success' });
          this.loadDetail(out.previousReviews || []);
        } catch (err) {
          wx.showToast({ title: err.message || '解锁失败', icon: 'none' });
        }
      }
    });
  },

  async shareLessonReport(e) {
    const stuId = e.currentTarget.dataset.stu;
    const stu = (this.data.detail.students || []).find(s => s.id === stuId);
    try {
      const res = await api.createShareLink({
        studentId: stuId,
        reportType: 'lesson',
        planId: this.data.planId,
        planLessonId: this.data.lessonId,
        expiresDays: 30
      });
      this.setData({
        lessonShareToken: res.token,
        lessonShareStudentName: stu ? stu.name : '学员'
      });
      wx.setClipboardData({ data: `${api.getBaseUrl()}${res.sharePath}` });
    } catch (err) {
      wx.showToast({ title: err.message || '生成小报失败', icon: 'none' });
    }
  },

  previewShareReport() {
    if (!this.data.lessonShareToken) return;
    wx.navigateTo({ url: `/pages/share-view/share-view?token=${encodeURIComponent(this.data.lessonShareToken)}` });
  },

  onShareAppMessage() {
    if (this.data.lessonShareToken) {
      return {
        title: `${this.data.lessonShareStudentName || '学员'} 今日匹克球课后成长小报`,
        path: `/pages/share-view/share-view?token=${encodeURIComponent(this.data.lessonShareToken)}`
      };
    }
    return { title: '匹克球 60 分钟系统教案' };
  }
});
