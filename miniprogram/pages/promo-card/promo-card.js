'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');

Page({
  data: {
    coachRef: '',
    loading: true,
    error: '',
    card: null,
    submitting: false,
    submitted: false,
    interestOpts: CONST.INTEREST_TYPES,
    interestIdx: 0,
    form: { name: '', contact: '', racketBg: '', note: '' }
  },

  onLoad(options) {
    const coachRef = decodeURIComponent((options && (options.coach || options.scene)) || '');
    this.setData({ coachRef });
    if (coachRef) this.loadCard();
    else this.setData({ loading: false, error: '未提供教练名片编号' });
  },

  async loadCard() {
    this.setData({ loading: true, error: '' });
    try {
      const card = await api.getPublicCoachCard(this.data.coachRef);
      this.setData({ loading: false, card });
    } catch (err) {
      this.setData({ loading: false, error: err.message || '名片加载失败' });
    }
  },

  onInput(e) {
    this.setData({ [`form.${e.currentTarget.dataset.k}`]: e.detail.value });
  },

  onInterestChange(e) {
    this.setData({ interestIdx: Number(e.detail.value) });
  },

  copyWechat() {
    if (this.data.card && this.data.card.wechatId) {
      wx.setClipboardData({ data: this.data.card.wechatId });
    }
  },

  async submitLead() {
    const f = this.data.form;
    if (!f.name.trim() || !f.contact.trim()) {
      return wx.showToast({ title: '请填写称呼和联系方式', icon: 'none' });
    }
    this.setData({ submitting: true });
    try {
      await api.submitCoachLead(this.data.coachRef, {
        name: f.name.trim(),
        contact: f.contact.trim(),
        interestType: this.data.interestOpts[this.data.interestIdx].id,
        racketBg: f.racketBg.trim(),
        note: f.note.trim(),
        source: 'mp_promo'
      });
      this.setData({ submitted: true });
      wx.showToast({ title: '预约已发送', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err.message || '提交失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  resetForm() {
    this.setData({ submitted: false, form: { name: '', contact: '', racketBg: '', note: '' } });
  },

  onShareAppMessage() {
    const c = this.data.card;
    return {
      title: c ? `${c.coachName} · 匹克球体验与6维能力测评预约` : '认证匹克球教练名片',
      path: `/pages/promo-card/promo-card?coach=${encodeURIComponent(this.data.coachRef)}`
    };
  }
});
