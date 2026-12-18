/* ============================================================
   糖心91资源站 —— 站点配置与内容数据
   ★ 日常维护只改这个文件，不用碰 HTML/CSS/JS ★
   ============================================================ */

window.SITE_CONFIG = {
  /* 站名与标语（显示在顶部和浏览器标签页） */
  name: "糖心91资源站",
  slogan: "高清无码 · 每日更新 · 永久免费",
  /* 站名右侧的绿色小字 */
  topTip: "本站已通过安全认证 请放心浏览 每日更新 永久免费",

  /* 顶部"在线人数"里的固定基数（每次访问再随机 +1~+9） */
  onlineBase: 1386,
  /* 建站日期（用于"本站已运行天数"，格式 YYYY-MM-DD） */
  startDate: "2025-01-01",
  /* 防走丢提示里的"最新网址"（虚构占位，纯玩梗） */
  latestUrl: "tx91.memoryuki.cn",

  /* ============================================================
     后端固定使用当前网站同源地址。不要填写跨站地址。
     资源清单、会话和上传都来自真实后端；服务不可用时不展示虚构资源。
     部署方法见 backend/README.md。
     ============================================================ */
  apiBase: "",

  /* 跑马灯公告，数组里每条之间自动加 ★ 分隔 */
  announcement: [
    // "欢迎各位组员常回家看看",
    // "本站资料每日更新，请认准唯一网址，谨防假冒",
    // "所有资源仅供内部学习交流，请于下载后24小时内删除",
  ],

  /* ============================================================
     资源分区（显示在导航栏和首页分区标题上）
     ★ 分区名就是这个味儿的精髓，推荐保留恶搞风格 ★
     想混搭真实分类也行，如："高清无码 · 文档"、"亚洲有码 · 代码"
     ============================================================ */
  categories: ["高清无码", "亚洲有码", "欧美无码", "动漫无码"],

  /* ============================================================
     资源列表 —— 字段说明：
     （配置了 apiBase 后，此列表仅作为后端离线时的兜底缓存；
       后端在线时首页显示后端数据，以下内容可留空）
     id        唯一编号（随意，不重复即可）
     title     资源标题（可带【高清】这种前缀，更有内味）
     category  所属分区，需与上方 categories 中某一项一致
     desc      一句话简介（搜索时会匹配它）
     size      文件大小（随便写，如 "128KB" / "2.4GB"）
     date      上传日期，格式 YYYY-MM-DD（等于今天的会算进"今日更新 N 部"）
     downloads 播放/下载次数（用于排行榜，随便写）
     stars     星级评分，1~5
     hd        画质角标（如 "HD" / "高清" / "4K"，不想要就删掉）
     dur       时长角标（如 "45:12"，显示在缩略图右下角）
     badge     角标：new / hot / rec / urgent，不想要就删掉这一行
     url       下载链接；后端模式下自动生成，静态模式填真实链接
     emoji     缩略图大图标（如 📜 🧾 💾 🎨 🔧 📁）
     color     缩略图背景渐变（可不写，用默认）

     示例（删掉下面每行开头的 // 即可启用）：
  // { id: 1, title: "【高清】小组章程 v1.2（附分工表）", category: "高清无码",
  //   desc: "组规、分工与奖惩细则", size: "128KB",
  //   date: "2025-01-05", downloads: 233, stars: 5, badge: "hot",
  //   hd: "HD", dur: "45:12", url: "", emoji: "📜" },
  // { id: 2, title: "【合集】组会记录 2024-2025", category: "高清无码",
  //   desc: "历次组会纪要打包", size: "3.1MB",
  //   date: "2025-02-14", downloads: 89, stars: 4, badge: "new",
  //   hd: "高清", dur: "1:23:45", url: "", emoji: "🧾" },
  // { id: 3, title: "公共代码仓库整理", category: "亚洲有码",
  //   desc: "常用脚本与工具链", size: "45MB",
  //   date: "2025-03-01", downloads: 512, stars: 5, badge: "rec",
  //   hd: "4K", dur: "08:30", url: "", emoji: "💾" },
  // { id: 4, title: "活动海报素材包", category: "欧美无码",
  //   desc: "海报与封面模板", size: "210MB",
  //   date: "2025-03-20", downloads: 156, stars: 3,
  //   hd: "HD", dur: "15:00", url: "", emoji: "🎨" },
  ============================================================ */
  resources: [],

  /* 公告列表：date 日期 / title 标题 / content 正文（点击展开） */
  notices: [
    // { date: "2025-03-01", title: "本站正式上线公告",
    //   content: "经过组长连夜赶工，本小组资料站正式上线。\n欢迎各位组员测试并提交建议。" },
  ],

  /* 成员列表：name 姓名/花名 / title 职务 / role leader|member / motto 一句话介绍
     color 头像渐变（可不写） */
  members: [
    // { name: "张三", title: "组长", role: "leader", motto: "资料不全，誓不睡觉", color: "linear-gradient(135deg,#7a1f1f,#1f1f3d)" },
    // { name: "李四", title: "组员", role: "member", motto: "日常划水，偶尔出力" },
  ],

  /* 友情链接 */
  links: [
    // { name: "GitHub", url: "https://github.com" },
  ],

  /* ============================================================
     广告位（全部是虚构恶搞的占位广告，没有任何真实链接；
     点击会打开站内的动图广告弹窗页 ad.html，纯玩梗、零导流）
     ============================================================ */
  ads: {
    /* 站标右侧的两条小广告（headAdImg/headAd2Img 是本地文生图生成的广告图，
       删掉 img 字段即回退为纯文字样式） */
    headAd: "澳门新葡京娱乐城",
    headAdImg: "assets/ads/xinpujing.png",
    headAd2: "棋牌 · 捕鱼 · 彩票 · 电子游艺",
    headAd2Img: "assets/ads/dice.png",
    /* 顶部两条文字小广告，roll: true 表示带跑马灯效果 */
    topBar: [
      { text: "【澳门新葡京】首存送彩金 美女荷官在线发牌 点击进入", roll: false },
      { text: "棋牌 捕鱼 彩票 电子游艺 真人视讯 一应俱全 点击即送88元 提现秒到账", roll: true }
    ],
    /* 大通栏广告图（bannerImg 优先；删掉则回退为下面的多帧动画） */
    bannerImg: "assets/ads/banner.png",
    bannerFrames: [
      { text: "澳门新葡京娱乐城 首存送彩金", emoji: "🎰" },
      { text: "美女荷官 在线发牌", emoji: "💃" },
      { text: "提现秒到账 大额无忧", emoji: "💰" },
      { text: "点击进入 立即领取88元", emoji: "🎁" }
    ],
    /* 正文分区之间插播的横条广告 */
    midBanner: "★ 澳门新葡京娱乐城 首存送彩金 美女荷官 点击进入 ★",
    /* 左侧竖条广告（text 文案 / img 背景图，多条自动铺开） */
    leftColumn: [
      { text: "【新葡京】真人视讯 美女荷官 在线发牌 首存送100%", img: "assets/ads/roulette.png" },
      { text: "澳门威尼斯人 电子游艺 一夜暴富不是梦", img: "assets/ads/dice.png" }
    ],
    /* 右侧竖条广告 */
    rightColumn: [
      { text: "【银河娱乐】棋牌捕鱼 真人荷官 提现秒到账", img: "assets/ads/qipai.png" },
      { text: "太阳城集团 彩票时时彩 一分钟一开奖", img: "assets/ads/chuanqi.png" }
    ],
    /* 左右两侧对联广告（竖排文字；coupletLImg/coupletRImg 为竖图背景，删掉则纯文字） */
    coupletL: "真人视讯",
    coupletLImg: "assets/ads/live.png",
    coupletR: "美女荷官",
    coupletRImg: "assets/ads/dealer.png",
    /* 右下角漂浮广告（floatImg 为本地生成的广告图） */
    floatTitle: "🔞 澳门新葡京",
    floatText: "首存送彩金 美女荷官在线发牌",
    floatBtn: "立即领取 88 元",
    floatImg: "assets/ads/float.png",
    /* 弹窗小广告队列：进入页面后按 delay（相对上一个的秒数）依次弹出，
       可拖动、可关闭；"关一个弹一个"。img 为广告图，删掉 img 则回退为帧动画。
       想少弹就删条目，全部不想要就清空数组 */
    popups: [
      { title: "🎰 澳门新葡京娱乐城", delay: 3, img: "assets/ads/xinpujing.png",
        frames: [
          { text: "首存送彩金", emoji: "🎰" },
          { text: "美女荷官 在线发牌", emoji: "💃" },
          { text: "提现秒到账", emoji: "💰" },
          { text: "立即领取 88 元", emoji: "🎁" }
        ],
        btn: "立即进入官网" },
      { title: "💋 同城交友", delay: 5, img: "assets/ads/dating.png",
        frames: [
          { text: "附近的人 等你来聊", emoji: "💋" },
          { text: "真人认证 秒速配对", emoji: "❤️" },
          { text: "同城单身 火热征集中", emoji: "🔥" },
          { text: "点击立即匹配", emoji: "📱" }
        ],
        btn: "立即匹配" },
      { title: "♠ 棋牌游戏中心", delay: 5, img: "assets/ads/qipai.png",
        frames: [
          { text: "斗地主 炸金花 捕鱼", emoji: "♠️" },
          { text: "真人同桌 一秒开局", emoji: "🃏" },
          { text: "注册送 88 金币", emoji: "💰" },
          { text: "点击即玩", emoji: "🎮" }
        ],
        btn: "点击即玩" },
      { title: "🔧 传奇私服 一刀999", delay: 5, img: "assets/ads/chuanqi.png",
        frames: [
          { text: "开局一把刀 装备全靠爆", emoji: "⚔️" },
          { text: "兄弟砍我 我在沙城等你", emoji: "🛡️" },
          { text: "上线送 VIP 12", emoji: "👑" },
          { text: "点击进入游戏", emoji: "🎯" }
        ],
        btn: "进入游戏" }
    ],
    /* 页面中央"恭喜中奖"弹窗（进入 delay 秒后弹出一次，带倒计时） */
    winPopup: {
      delay: 10,
      title: "恭 喜 您 中 奖 啦",
      text: "您已被系统抽选为今日幸运访客，<br>获得【澳门新葡京】新手大礼包一份！",
      countdown: 600,
      btn: "立即领取",
      btnNo: "残忍拒绝"
    },
    /* 鼠标移出页面顶部时的"挽留"弹窗（每次会话一次） */
    exitPopup: {
      title: "真 的 要 走 吗",
      text: "您的今日福利还未领取，<br>确定要离开本站吗？",
      btn: "留下领取福利",
      btnNo: "狠心离开"
    },
    /* 首次点击页面任意位置弹出 ad.html 新窗口（true/false） */
    clickPopup: true,
    /* 客服区文案 */
    service: {
      title: "【在线客服】",
      lines: [
        "客服QQ：88888888",
        "客服微信：xinpujing888",
        "官方网址：tx91.memoryuki.cn（谨防假冒）",
        "收藏本站，永不迷路"
      ]
    }
  },

  /* 年龄验证弹窗里"未满18岁 离开"按钮跳转的网址（正经网站） */
  leaveUrl: "https://www.bilibili.com"
};
