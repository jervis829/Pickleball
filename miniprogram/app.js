'use strict';
const api = require('./utils/api');

App({
  globalData: {
    user: null,
    entitlement: null,
    curriculumConfig: null,
    fitnessBattery: null
  },

  onLaunch() {
    const sess = api.getSession();
    if (sess && sess.user) {
      this.globalData.user = sess.user;
      this.globalData.entitlement = sess.entitlement || null;
    }
  },

  async ensureConfigLoaded() {
    if (!this.globalData.curriculumConfig) {
      try {
        this.globalData.curriculumConfig = await api.getCurriculumConfig();
      } catch (_) {}
    }
    if (!this.globalData.fitnessBattery) {
      try {
        this.globalData.fitnessBattery = await api.getFitnessBattery();
      } catch (_) {}
    }
    return {
      config: this.globalData.curriculumConfig,
      battery: this.globalData.fitnessBattery
    };
  },

  requireAuthOrRedirect() {
    if (!api.isAuthenticated()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return false;
    }
    return true;
  }
});
