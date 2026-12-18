'use strict';
const api = require('../../utils/api');
const CONST = require('../../utils/constants');
const { drawQrOnCanvas } = require('../../utils/qr');

const STATUS_MAP = CONST.LEAD_STATUS_LABELS;

Page({
  data: {
    subTab: 'promo',
    user: null,
    entitlement: null,
    quotaPct: 0,
    paidCatalog: [],
    redeemCode: '',
    activeOrderId: '',
    activeOrderPayUrl: '',
    referral: null,
    leads: [],
    newLeadsCount: 0,
    venueStats: [],
    selectedMonth: '',
    availableMonths: [],
    monthIdx: 0,
    savingProfile: false,
    profile: {
      displayName: '',
      brandTitle: '',
      certification: '',
      wechatId: '',
      promoHeadline: '',
      promoVenues: ''
    }
  },

  onShow() {
    if (!getApp().requireAuthOrRedirect()) return;
    this.loadAccount();
  },

  onPullDownRefresh() {
    this.loadAccount().finally(() => wx.stopPullDownRefresh());
  },

  setSubTab(e) {
    const t = e.currentTarget.dataset.t;
    this.setData({ subTab: t }, () => this.drawPromoQrIfVisible());
  },

  drawPromoQrIfVisible() {
    if (this.data.subTab === 'promo' && this.data.referral && this.data.referral.inviteCode) {
      const url = `${api.getBaseUrl()}/c/${this.data.referral.inviteCode}`;
      drawQrOnCanvas(this, 'promoQrCanvas', url, { size: 120 });
    }
  },

  async loadAccount() {
    try {
      const [meRes, leadsRes, refRes] = await Promise.all([
        api.saasMe(this.data.selectedMonth || undefined),
        api.listLeads().catch(() => ({ items: [] })),
        api.getReferral().catch(() => null)
      ]);
      const ent = meRes.entitlement || {};
      const u = ent.user || api.getSession().user || {};
      const quotaPct = ent.isAdmin ? 0 : Math.min(100, Math.round(((ent.activeStudents || 0) / Math.max(1, ent.studentQuota || 1)) * 100));
      const paidCatalog = (meRes.catalog || []).filter(p => p.priceCents > 0).map(p => ({
        ...p,
        priceText: `¥${(p.priceCents / 100).toFixed(0)}`
      }));
      const leads = ((leadsRes && leadsRes.items) || []).map(l => ({
        ...l,
        statusLabel: STATUS_MAP[l.status] || l.status
      }));
      const newLeadsCount = leads.filter(l => l.status === 'new').length;
      const avail = meRes.availableMonths && meRes.availableMonths.length ? meRes.availableMonths : [meRes.selectedMonth || '2026-11'];
      const selM = meRes.selectedMonth || avail[0];
      const mIdx = Math.max(0, avail.indexOf(selM));
      const referral = refRes || meRes.referralSummary || null;

      this.setData({
        user: u,
        entitlement: ent,
        quotaPct,
        paidCatalog,
        referral,
        leads,
        newLeadsCount,
        venueStats: meRes.venueStats || [],
        selectedMonth: selM,
        availableMonths: avail,
        monthIdx: mIdx,
        profile: {
          displayName: u.displayName || '',
          brandTitle: u.brandTitle || '',
          certification: u.certification || '',
          wechatId: u.wechatId || '',
          promoHeadline: u.promoHeadline || '',
          promoVenues: u.promoVenues || ''
        }
      }, () => this.drawPromoQrIfVisible());
    } catch (err) {
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onInput(e) {
    this.setData({ [e.currentTarget.dataset.k]: e.detail.value });
  },

  onProfileInput(e) {
    this.setData({ [`profile.${e.currentTarget.dataset.k}`]: e.detail.value });
  },

  onMonthChange(e) {
    const idx = Number(e.detail.value);
    const ym = this.data.availableMonths[idx];
    this.setData({ monthIdx: idx, selectedMonth: ym }, () => this.loadAccount());
  },

  async saveProfile() {
    this.setData({ savingProfile: true });
    try {
      await api.updateProfile(this.data.profile);
      await api.refreshMe();
      wx.showToast({ title: '个人名片已更新', icon: 'success' });
      this.loadAccount();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingProfile: false });
    }
  },

  async submitRedeem() {
    const code = String(this.data.redeemCode || '').trim().toUpperCase();
    if (!code) return wx.showToast({ title: '请输入兑换码', icon: 'none' });
    try {
      await api.redeemCode(code);
      this.setData({ redeemCode: '' });
      wx.showToast({ title: '权益已叠加开通！', icon: 'success' });
      this.loadAccount();
    } catch (err) {
      wx.showToast({ title: err.message || '兑换失败', icon: 'none' });
    }
  },

  async createOrder(e) {
    const planCode = e.currentTarget.dataset.code;
    try {
      const res = await api.createOrder(planCode, 'wechat_native');
      const ord = res.order || {};
      const payUrl = ord.payUrl || `${api.getBaseUrl()}/pay/${ord.id}`;
      this.setData({ activeOrderId: ord.id, activeOrderPayUrl: payUrl }, () => {
        drawQrOnCanvas(this, 'orderQrCanvas', payUrl, { size: 120 });
      });
      wx.showToast({ title: '订单已创建', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err.message || '下单失败', icon: 'none' });
    }
  },

  copyOrderUrl() {
    if (this.data.activeOrderPayUrl) wx.setClipboardData({ data: this.data.activeOrderPayUrl });
  },

  copyPromoUrl() {
    if (this.data.referral && this.data.referral.inviteCode) {
      wx.setClipboardData({ data: `${api.getBaseUrl()}/c/${this.data.referral.inviteCode}` });
    }
  },

  previewPromoCard() {
    if (this.data.referral && this.data.referral.inviteCode) {
      wx.navigateTo({ url: `/pages/promo-card/promo-card?coach=${encodeURIComponent(this.data.referral.inviteCode)}` });
    }
  },

  copyInviteCode() {
    if (this.data.referral && this.data.referral.inviteCode) {
      wx.setClipboardData({ data: this.data.referral.inviteCode });
    }
  },

  async markLeadContacted(e) {
    const id = e.currentTarget.dataset.id;
    try {
      await api.updateLead(id, { status: 'contacted' });
      wx.showToast({ title: '已更新状态', icon: 'success' });
      this.loadAccount();
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' });
    }
  },

  async convertLeadToStudent(e) {
    const id = e.currentTarget.dataset.id;
    try {
      await api.updateLead(id, { action: 'convert' });
      wx.showToast({ title: '已转为正式学员', icon: 'success' });
      this.loadAccount();
    } catch (err) {
      wx.showToast({ title: err.message || '转化失败', icon: 'none' });
    }
  },

  toggleWxBind() {
    const bound = this.data.user && this.data.user.wxBound;
    if (bound) {
      wx.showModal({
        title: '解绑当前微信',
        content: '解绑后将无法通过当前微信一键登录，仍可使用用户名密码登录。确认继续？',
        success: async (res) => {
          if (!res.confirm) return;
          try {
            await api.unbindWx();
            await api.refreshMe();
            wx.showToast({ title: '已解绑微信', icon: 'success' });
            this.loadAccount();
          } catch (err) {
            wx.showToast({ title: err.message || '解绑失败', icon: 'none' });
          }
        }
      });
      return;
    }
    wx.login({
      success: async (res) => {
        try {
          await api.bindWx({ code: res.code });
          await api.refreshMe();
          wx.showToast({ title: '微信绑定成功', icon: 'success' });
          this.loadAccount();
        } catch (err) {
          wx.showToast({ title: err.message || '绑定失败', icon: 'none' });
        }
      }
    });
  },

  handleLogout() {
    api.logout().then(() => wx.reLaunch({ url: '/pages/login/login' }));
  },

  onShareAppMessage(res) {
    const kind = (res && res.target && res.target.dataset && res.target.dataset.kind) || 'promo';
    const refCode = (this.data.referral && this.data.referral.inviteCode) || '';
    const coachName = (this.data.profile && this.data.profile.displayName) || '认证教练';
    if (kind === 'invite' && refCode) {
      return {
        title: `${coachName} 邀请您试用匹克球教练工作台（双方各得+7天）`,
        path: `/pages/login/login?mode=register&invite=${encodeURIComponent(refCode)}`
      };
    }
    return {
      title: `预约 ${coachName} 的匹克球体验与6维能力测评`,
      path: `/pages/promo-card/promo-card?coach=${encodeURIComponent(refCode)}`
    };
  }
});
