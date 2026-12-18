/* AUTO-GENERATED FROM shared/ — 修改请编辑 shared/ 后运行 node scripts/sync-shared.js */
/* Single Source of Truth for Coach UI constants across Web & Mini Program */
(function (root) {
  'use strict';

  var constants = {
    SCHEMA_VERSION: '3.4.0',

    AGE_GROUPS: [
      { id: 'u12', name: '青少儿 (<12岁)' },
      { id: 'u17', name: '青少年 (12-17岁)' },
      { id: 'a18', name: '青年成人 (18-34岁)' },
      { id: 'a35', name: '中青年 (35-49岁)' },
      { id: 'a50', name: '中年 (50-64岁)' },
      { id: 'a65', name: '常青组 (65+岁)' }
    ],

    SCORE_SCALE: [
      { score: 0, label: '不会', desc: '完全未接触或尚未成形' },
      { score: 1, label: '初识', desc: '理解动作概念，需大幅减速配合' },
      { score: 2, label: '基础', desc: '标准喂球下可基本完成动作' },
      { score: 3, label: '稳定', desc: '对拉与轻实战中稳定输出' },
      { score: 4, label: '熟练', desc: '具备落点控制与变速调节' },
      { score: 5, label: '灵活', desc: '高对抗实战中主动变线运用' }
    ],

    STOPWATCH_MODES: [
      {
        id: 'power',
        key: 'power',
        shortLabel: '10次半蹲',
        label: '10次半蹲计时',
        kind: 'countup',
        targetMs: 0,
        halfAlertMs: 0,
        dim: 'power',
        dimKey: 'power',
        cue: '正向计时 · 10次半蹲秒数 → 填入爆发力'
      },
      {
        id: 'mobility',
        key: 'mobility',
        shortLabel: '20s滑步',
        label: '20s滑步摸线',
        kind: 'countdown',
        targetMs: 20000,
        halfAlertMs: 0,
        dim: 'mobility',
        dimKey: 'mobility',
        cue: '20s 倒计时响铃 · 可点右侧 +1 计次'
      },
      {
        id: 'balance',
        key: 'balance',
        shortLabel: '60s平衡',
        label: '60s单腿平衡',
        kind: 'countup_cap',
        targetMs: 60000,
        halfAlertMs: 0,
        dim: 'balance',
        dimKey: 'balance',
        cue: '正向计时 · 达 60s 自动封顶提示 → 填入平衡'
      },
      {
        id: 'endurance',
        key: 'endurance',
        shortLabel: '90s往返',
        label: '90s边线往返',
        kind: 'countdown',
        targetMs: 90000,
        halfAlertMs: 45000,
        dim: 'endurance',
        dimKey: 'endurance',
        cue: '90s 倒计时响铃 · 半程提示 · 可点 +1 计次'
      }
    ],

    QUICK_FEEDBACK_TAGS: [
      '动作标准 · 脚步到位',
      '第三拍衔接顺畅',
      '网前截击手感明显提升',
      '注意非持拍手平衡与随挥',
      '底线击球提前引拍准备',
      '轻吊（Drop）弧线落点稳定'
    ],

    QUICK_HOMEWORK_TAGS: [
      '对墙颠球正反手各 50 次',
      '空挥定型慢动作 30 次',
      '侧向滑步摸线 3 组×20秒',
      '发球落点深区目标练习 20 球'
    ],

    INTERVAL_OPTS: [
      { value: 7, label: '每 7 天（每周 1 练）' },
      { value: 3, label: '每 3 天（每周约 2 练）' },
      { value: 2, label: '每 2 天（每周约 3 练）' },
      { value: 1, label: '每天 1 节（假期集训）' },
      { value: 14, label: '每 14 天（双周 1 练）' }
    ],

    INTEREST_TYPES: [
      { id: 'trial', label: '首次体验评估课（能力测评 + 6维体能）' },
      { id: 'small_group', label: '2–4人同伴小班系统课' },
      { id: 'solo', label: '1v1 私教定制课' },
      { id: 'fitness', label: '专项 6 维球场体能测评' }
    ],

    LEAD_STATUS_LABELS: {
      new: '待跟进',
      contacted: '已联系',
      converted: '已转学员',
      archived: '已归档'
    }
  };

  root.PKB_CONSTANTS = constants;
  if (typeof module !== 'undefined' && module.exports) module.exports = constants;
})(typeof window !== 'undefined' ? window : globalThis);
