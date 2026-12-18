'use strict';
const api = require('../../utils/api');

Page({
  data: {
    tab: 'login',
    username: '',
    password: '',
    displayName: '',
    homeCity: '',
    inviteCode: '',
    agreedTerms: true,
    wxBindTicket: '',
    wxChoice: 'quick_trial',
    trialDays: 14,
    trialQuota: 15,
    loading: false,
    wxLoading: false,
    editingServer: false,
    apiBase: api.getBaseUrl(),
    draftApiBase: api.getBaseUrl()
  },

  onLoad(options) {
    if (options && options.mode === 'register') {
      this.setData({ tab: 'register' });
    }
    if (options && options.invite) {
      this.setData({ inviteCode: decodeURIComponent(options.invite), tab: 'register' });
    }
    if (api.isAuthenticated()) {
      wx.switchTab({ url: '/pages/today/today' });
    }
  },

  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.t });
  },

  setWxChoice(e) {
    this.setData({ wxChoice: e.currentTarget.dataset.v });
  },

  onInput(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [k]: e.detail.value });
  },

  onAgreeChange(e) {
    this.setData({ agreedTerms: (e.detail.value || []).includes('yes') });
  },

  toggleServerEdit() {
    this.setData({ editingServer: !this.data.editingServer });
  },

  saveApiBase() {
    api.setBaseUrl(this.data.draftApiBase);
    this.setData({ apiBase: api.getBaseUrl(), editingServer: false });
    wx.showToast({ title: '服务地址已更新', icon: 'success' });
  },

  cancelWxBind() {
    this.setData({ wxBindTicket: '' });
  },

  handleWxOneTap() {
    this.setData({ wxLoading: true });
    wx.login({
      success: async (res) => {
        try {
          const out = await api.wxLogin({ code: res.code });
          if (out && out.bound && out.token) {
            wx.showToast({ title: '微信登录成功', icon: 'success' });
            wx.switchTab({ url: '/pages/today/today' });
            return;
          }
          if (out && out.wxBindTicket) {
            this.setData({
              wxBindTicket: out.wxBindTicket,
              trialDays: out.trialDays || 14,
              trialQuota: out.trialQuota || 15
            });
          }
        } catch (err) {
          wx.showToast({ title: err.message || '微信登录失败', icon: 'none' });
        } finally {
          this.setData({ wxLoading: false });
        }
      },
      fail: () => {
        this.setData({ wxLoading: false });
        wx.showToast({ title: '获取微信登录凭证失败', icon: 'none' });
      }
    });
  },

  async submitWxChoice() {
    const d = this.data;
    if ((d.wxChoice === 'quick_trial' || d.wxChoice === 'register_bind') && !d.agreedTerms) {
      return wx.showToast({ title: '请先同意服务协议与隐私条款', icon: 'none' });
    }
    this.setData({ loading: true });
    try {
      const payload = {
        wxBindTicket: d.wxBindTicket,
        mode: d.wxChoice,
        username: d.username.trim(),
        password: d.password,
        displayName: d.displayName.trim(),
        homeCity: d.homeCity.trim(),
        inviteCode: d.inviteCode.trim(),
        agreedTerms: d.agreedTerms
      };
      const out = await api.wxLogin(payload);
      if (out && out.token) {
        wx.showToast({ title: '登录成功', icon: 'success' });
        wx.switchTab({ url: '/pages/today/today' });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  async submitPasswordAuth() {
    const d = this.data;
    if (!d.username.trim() || !d.password) {
      return wx.showToast({ title: '请填写用户名和密码', icon: 'none' });
    }
    this.setData({ loading: true });
    try {
      if (d.tab === 'register') {
        if (!d.agreedTerms) throw new Error('请先阅读并勾选同意服务协议');
        await api.registerCoach({
          username: d.username.trim(),
          password: d.password,
          displayName: d.displayName.trim() || d.username.trim(),
          inviteCode: d.inviteCode.trim() || undefined,
          agreedTerms: true
        });
      } else {
        await api.login(d.username.trim(), d.password);
      }
      wx.showToast({ title: d.tab === 'register' ? '注册成功，已开启14天试用' : '欢迎回来', icon: 'success' });
      wx.switchTab({ url: '/pages/today/today' });
    } catch (err) {
      wx.showToast({ title: err.message || '登录失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  }
});
