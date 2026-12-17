/**
 * dsh-git-push v2 设置侧边栏（settings.section 独立页）
 * 分片顺序锚点：第 1/14 片（顺序唯一权威 = scripts/build-client.mjs 的 PART_ORDER）
 * ============================================================================
 * 重写（三选项卡版）：
 *   - 纯中文：删 zh/en 键值对字典，用户可见文案直接硬编码中文（产品设计）。
 *   - 三选项卡（对齐插件市场 .tabs/.tab/.on 样式，参考 skill 记分板）：
 *       ① 账号信息（纯展示）：token/SSH 公钥检测 → GitHub 登录态/用户名/套餐
 *       ② 审计：审计开关 + 10 维度权重 + 规则包列表（上下调次序、下覆盖上、
 *          动态加载全部 yml（模板不显示）、规则名后直接显示 描述/作者/拦截/警告/通过 数量、
 *          单击整行切换禁用/启用（auditDisabledSlots，nodejs/private 安全红线不可禁用））
 *       ③ 设置：token / sshkey / 邮箱 + 一键生成（保存按钮在标题右侧、放弃已删）
 *   - 只保留 settings.section 注册；settings.plugin.item（插件配置卡）已删除。
 *
 * ⛔ 形态铁律（client-modules 聚合 bundle 兼容）：
 *   1. window.__ModuleLoader__.load 必须在文件第 1 行。
 *   2. 全部代码在 factory 函数体内，文件顶层【零声明】（防 combo 拼接撞名）。
 *   3. 内部命名专属前缀 dshgp_（防与其他插件同名声明撞名）。
 *   4. 手写 jsx-runtime（jsx/jsxs），禁止 JSX 构建步骤；零外部资源。
 * ============================================================================
 */
window.__ModuleLoader__.load({
  id: 'dsh-git-push',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    const jsx = require('react/jsx-runtime');
    const react = require('react');
    const store = require('@deepseek-ai/dsh-client-store');

    const NS = 'git-push';
    const SETTINGS_NS = 'git-push';

    /* ─── 第 2/14 片 · 常量区（NS/维度表/样式串） ─────────────────── */
    // 面板「忙碌中」状态键的前缀（clone / vis / push 三类操作共用**同一出处**）。
    //   此前这三个字面量散落在组件与类方法里各写一遍，改一处不会同步另一处；
    //   命名带 dshgp_ 前缀，符合本文件的形态铁律（防 combo 拼接撞名）。
    const dshgp_BUSY_CLONE = 'clone:';
    const dshgp_BUSY_VIS = 'vis:';
    const dshgp_BUSY_PUSH = 'push:';
    /** 10 维度质量评分权重（合计 100；与 lib/score/index.js DEFAULT_WEIGHTS 一致）。 */
    const dshgp_DIMENSIONS = [
      { key: '可读性', def: 15 },
      { key: '可维护性', def: 15 },
      { key: '健壮性', def: 15 },
      { key: '安全性', def: 18 },
      { key: '性能', def: 10 },
      { key: '测试覆盖', def: 10 },
      { key: '可观测性', def: 5 },
      { key: '可部署性', def: 5 },
      { key: '文档', def: 4 },
      { key: '开发者体验', def: 3 },
    ];

    // 逻辑类常量（fetch 超时 / 扫描循环上限 / 提示时长 / 日志截断长度）
    const dshgp_FETCH_TIMEOUT_MS = 30_000;        // fetch 超时（same-origin）
    // 本地仓库列表的专用上限（不走默认 30s）。为什么它要单独放宽：
    //   · 列表要读索引并可能触发索引重建，工作区是 CIFS 挂载、仓库数十个，首屏（插件刚初始化）尤其慢；
    //   · 这个上限同时用于**两层**——uiState 的资源超时与 fetch 本身的超时。
    //     两层必须同值：只放宽 uiState 而 fetch 仍是 30s，先被 fetch 打断，界面上看到的仍是失败；
    //     只放宽 fetch 而 uiState 是 15s，则是 uiState 先判超时。
    //   · 失败后不做无限等待：uiState 自带退避重试（见 controller 里 register 的 retry），
    //     连续失败才落到 error 状态，符合「首屏自动重试一次」的预期。
    const dshgp_UI_REPOS_TIMEOUT_MS = 60_000;
    // 克隆后台化：原先 clone 用 30 分钟长超时（请求一直阻塞到克隆结束，
    //   而带 tools/ffmpeg-lib 的仓库可达 154MB，默认 30s 必然超时）。
    //   现在 repo-clone 提交即返回 202、下载在服务端后台跑，提交本身是快操作，
    //   故该长超时常量已删除——提交用下面的短超时，进度与终态由轮询接管。
    const dshgp_SCAN_WAIT_MAX_ROUNDS = 600;       // 后台扫描等待循环上限（每次挂起等新进度）
    // 扫描长轮询的**单个请求**超时：必须**大于**服务端单次挂起上限（SCAN_WAIT_TIMEOUT_MS=20s，
    //   服务端到点返回 {timeout:true} 而非失败），又**不超过**默认 fetch 超时（30s）。
    //   三层关系（服务端挂起 < 本值 ≤ 默认超时）由 test/test-repos-live-budget.mjs 断言守着：
    //   任一层漂移都会让长轮询变成「客户端先 abort」的假失败（实测就是这么踩到的）。
    const dshgp_SCAN_WAIT_FETCH_MS = 25_000;
    const dshgp_SAVED_MSG_MS = 4000;              // 「已保存」提示显示时长
    const dshgp_LOG_TRUNCATE = 40;                // 调试日志 value 截断长度

    /**
     * 设置类字段的默认值 —— **客户端分片内的唯一来源**（§五）。
     *
     * 为什么收在这里：这些值此前在 controller 构造函数里逐行手写（maxCloneFileMB=10、
     *   cloneConcurrency=6、pushMethod='ssh'…），而 lib/client/index.js 的 SETTINGS_SCHEMA
     *   里还有一份，两处靠人眼保持一致。改一处漏另一处就会出现「首帧显示 10、读回变 20」
     *   这种谁也说不清的现象。现在 controller 直接 Object.assign 这份，
     *   测试再断言它与 SETTINGS_SCHEMA 逐键一致（两处都要有，缺一即红）。
     */
    const dshgp_DEFAULT_SETTINGS = {
      preCommitEnabled: true,    // 提交前预处理开关（默认开）
      injectSystemPrompt: true,  // 注入总开关（默认开）
      maxCloneFileMB: 10,        // clone 单文件体积上限(MB)；0=不限
      cloneConcurrency: 6,       // clone 并发下载数
      pushMethod: 'ssh',         // 推送通道：ssh | api | auto
      pushGate: false,           // 推送门禁（开启后 push 需显式放行）
      // 任务完成自动推送（SETTINGS_SCHEMA 里声明了，首帧也必须给值 ——
      //   否则勾选框/文本框读到 undefined，显示为空而不是默认值）
      autoPushEnabled: false,
      autoPushTriggerText: '✅任务完成',
      autoPushScope: 'session',
    };

    const dshgp_css = [
      // 选项卡条（对齐插件市场）
      '.dshgp_tabs{display:flex;align-items:flex-end;gap:2px;border-bottom:1px solid var(--dsw-alias-border-l2);margin:0 0 12px}',
      '.dshgp_tab{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;background:0 0;border:none;border-bottom:2px solid transparent;padding:7px 12px;font-size:13px}',
      '.dshgp_tab:hover{color:var(--dsw-alias-label-primary)}',
      '.dshgp_tabOn{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}',
      // 区块
      '.dshgp_section{display:flex;flex-direction:column;gap:10px}',
      '.dshgp_block{border:.5px solid var(--dsw-alias-border-l4);border-radius:16px;background:var(--dsw-alias-bg-layer-3);padding:12px 14px}',
      '.dshgp_h2{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dshgp_desc{margin:0;font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.6;white-space:pre-wrap}',
      '.dshgp_ok{color:var(--dsw-alias-label-primary)}',
      '.dshgp_err{color:var(--dsw-alias-label-error)}',
 // v1 账号块（完全移植 v1 GitPushAccountTop 显示）
      '.dshgp_top{display:flex;flex-direction:column;gap:6px}',
      '.dshgp_toplabel{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.dshgp_acctblock{white-space:pre-wrap;margin:0;font-size:12px;line-height:1.6;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}',
      '.dshgp_keybtn{padding:3px 10px;font-size:12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}',
      '.dshgp_keybtn:disabled{opacity:.5;cursor:not-allowed}',
      // 滑动切换视图（顶部账号区 GitHub↔NPM、子标签 本地/GitHub/NPM 共用）：靠 key 变化重挂载触发一次入场动画
      '.dshgp_supview{animation:dshgp_slidein .18s ease-out}',
      '@keyframes dshgp_slidein{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:translateX(0)}}',
 // 账号信息美化面板（设计稿落地：渐变卡片 + GitHub 图标 + 状态徽标 + 凭据状态标签）
      '.dshgp_acctpanel{position:relative;overflow:hidden;border:.5px solid var(--dsw-alias-border-l4);border-radius:16px;background:linear-gradient(160deg,var(--dsw-alias-bg-layer-3),var(--dsw-alias-bg-layer-2));padding:14px 14px 12px}',
      '.dshgp_acctpanel::before{content:"";position:absolute;inset:0;background:radial-gradient(420px 140px at 15% -20%,color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent),transparent 70%),radial-gradient(300px 120px at 95% 115%,color-mix(in srgb,var(--dsw-alias-label-success) 10%,transparent),transparent 70%);pointer-events:none}',
      '.dshgp_accthead{position:relative;display:flex;align-items:center;gap:10px}',
      '.dshgp_acctic{width:38px;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;flex-shrink:0;background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent),color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent));border:.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 25%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.dshgp_accttitle{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dshgp_acctsub{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.dshgp_acctstat{margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:600;padding:3px 10px;border-radius:999px;white-space:nowrap}',
      '.dshgp_acctstat_ok{background:color-mix(in srgb,var(--dsw-alias-label-success) 14%,transparent);color:var(--dsw-alias-label-success)}',
      '.dshgp_acctstat_warn{background:color-mix(in srgb,var(--dsw-alias-label-warning) 14%,transparent);color:var(--dsw-alias-label-warning)}',
      '.dshgp_acctstat_err{background:color-mix(in srgb,var(--dsw-alias-label-error) 14%,transparent);color:var(--dsw-alias-label-error)}',
      '.dshgp_acctdot{width:6px;height:6px;border-radius:50%;background:currentColor}',
      '.dshgp_acctblock2{position:relative;margin:12px 0 0;padding:11px 13px;border-radius:12px;font-size:12px;line-height:1.7;white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;border:.5px solid var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dshgp_acctblock2_ok{border-color:color-mix(in srgb,var(--dsw-alias-label-success) 30%,transparent)}',
      '.dshgp_acctblock2_err{border-color:color-mix(in srgb,var(--dsw-alias-label-error) 30%,transparent);color:var(--dsw-alias-label-error)}',
      '.dshgp_acctblock2_loading{color:var(--dsw-alias-label-secondary)}',
      '.dshgp_pill{display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;padding:2px 8px;border-radius:999px}',
      '.dshgp_pill_on{background:color-mix(in srgb,var(--dsw-alias-label-success) 14%,transparent);color:var(--dsw-alias-label-success)}',
      '.dshgp_pill_off{background:color-mix(in srgb,var(--dsw-alias-label-tertiary) 14%,transparent);color:var(--dsw-alias-label-secondary)}',
      // 凭据行「徽标 + 各自有效时间」的容器与时间小字；两用户提示行
      '.dshgp_credwrap{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.dshgp_credtime{font-size:10px;color:var(--dsw-alias-label-tertiary)}',
      '.dshgp_acctnote{margin-top:6px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
      '.dshgp_acctfoot{position:relative;display:flex;align-items:center;justify-content:space-between;margin-top:10px}',
      '.dshgp_accthint{font-size:10px;color:var(--dsw-alias-label-tertiary)}',
      // 已填写徽标（token/SSH 配置后提示，不显示内容）
      '.dshgp_configured{margin-left:6px;border-radius:999px;padding:1px 8px;font-size:10px;background:color-mix(in srgb,var(--dsw-alias-label-success) 14%,transparent);color:var(--dsw-alias-label-success);white-space:nowrap}',
      // 开关行
      '.dshgp_switchrow{display:flex;align-items:center;justify-content:space-between;gap:10px}',
      '.dshgp_switchlabel{font-size:13px;color:var(--dsw-alias-label-primary)}',
      /* 子开关：缩进显示从属关系；父开关关闭时整体置灰且不可点 */
      '.dshgp_subswitch{padding-left:18px;margin-top:2px}',
      '.dshgp_subswitchOff{opacity:.45}',
      '.dshgp_subswitchOff .dshgp_switchlabel{cursor:not-allowed}',
      '.dshgp_subswitchOff input{cursor:not-allowed}',
      // 克隆预览框新增的两处元素（此前用浏览器默认样式，能显示但与面板风格不一致）：
      //   · 勾选项行：复选框与说明文字横向对齐、字号与小字提示一致；
      //   · 不完整克隆提示：独立一行、留出行距便于阅读。
      '.dshgp_previewopt{display:flex;align-items:center;gap:6px;margin:6px 0 2px;font-size:12px;opacity:.9}',
      '.dshgp_previewopt input{margin:0;cursor:pointer}',
      '.dshgp_previewpartial{margin:4px 0 2px;font-size:12px;opacity:.85;line-height:1.5}',
      // 输入
      '.dshgp_input{border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);height:32px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 10px;font-size:13px;width:100%;box-sizing:border-box}',
      '.dshgp_textarea{border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:8px 10px;font-size:12px;width:100%;box-sizing:border-box;resize:vertical;min-height:56px}',
      '.dshgp_field{margin:0 0 8px}',
      '.dshgp_label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary);display:block;margin-bottom:4px}',
      '.dshgp_hint{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      // 按钮
      '.dshgp_btn{font:inherit;font-size:12px;border-radius:8px;padding:5px 10px;cursor:pointer;border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dshgp_btn:disabled{opacity:.45;cursor:default}',
      // 可见性切换独立确认弹窗（1.5.4 改版）：mask/dialog 复用 browse modal 样式，
      //   按钮行 + 风险提示
      '.dshgp_previewbtns{display:flex;gap:8px;justify-content:flex-end;margin-top:4px}',
      '.dshgp_viswarn{font-size:12px;line-height:1.6;padding:7px 9px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-label-warning) 11%,transparent);border:.5px solid color-mix(in srgb,var(--dsw-alias-label-warning) 30%,transparent);color:var(--dsw-alias-label-warning)}',
      '.dshgp_btnPrimary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}',
 // 审计扫描范围单按钮：一个按钮单击切换 diff/full，状态体现在标题 + 颜色
      '.dshgp_scanbtn{font:inherit;font-size:12px;border-radius:8px;padding:5px 12px;cursor:pointer;border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);display:inline-flex;align-items:center;gap:6px;transition:border-color .15s,color .15s,background-color .15s}',
      '.dshgp_scanbtn:hover{border-color:var(--dsw-alias-brand-primary)}',
      '.dshgp_scanbtnDiff{color:var(--dsw-alias-label-success);border-color:color-mix(in srgb,var(--dsw-alias-label-success) 55%,transparent)}',
      '.dshgp_scanbtnFull{border-color:color-mix(in srgb,var(--dsw-alias-label-warning) 55%,transparent);color:var(--dsw-alias-label-warning);background:color-mix(in srgb,var(--dsw-alias-label-warning) 8%,transparent)}',
      '.dshgp_scanbtnOff{opacity:.45;cursor:not-allowed}',
      '.dshgp_foot{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}',
      // 权重
      '.dshgp_weightrow{display:flex;align-items:center;gap:8px;margin:3px 0}',
      '.dshgp_weightkey{flex:1;font-size:12px;color:var(--dsw-alias-label-primary)}',
      '.dshgp_weightinput{width:64px;border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);height:26px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:6px;padding:0 6px;font-size:12px;text-align:right}',
      '.dshgp_weighttotal{margin:6px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      // 规则包列表
 // 规则包列表（榜单样式：模仿 skill 记分榜 表头行 + 定宽右对齐列 + hover）
      '.dshgp_rulenext{list-style:none;margin:0;padding:0;border:.5px solid var(--dsw-alias-border-l4);border-radius:12px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}',
      '.dshgp_ruleheadrow{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary);border-bottom:.5px solid var(--dsw-alias-border-l2)}',
      '.dshgp_rulerow{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:13px;border-bottom:.5px solid var(--dsw-alias-border-l1)}',
      '.dshgp_rulerow:last-child{border-bottom:0}',
      '.dshgp_rulerow:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dshgp_mini{font:inherit;font-size:12px;border:0;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:1px 5px;border-radius:4px}',
      '.dshgp_mini:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dshgp_mini:disabled{opacity:.3;cursor:default}',
      '.dshgp_ruleinfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.dshgp_ruleheadrowinfo{flex:1;min-width:0}',
      '.dshgp_rulename{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
      '.dshgp_rulemeta{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.dshgp_rulecount{flex-shrink:0;width:56px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}',
      '.dshgp_rulecountRed{flex-shrink:0;width:56px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-error)}',
      '.dshgp_rulecountYellow{flex-shrink:0;width:56px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-warning)}',
      '.dshgp_rulecountGreen{flex-shrink:0;width:56px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-success)}',
      '.dshgp_rulebadge{flex-shrink:0;width:48px;text-align:right}',
      '.dshgp_badge{border-radius:999px;padding:1px 8px;font-size:10px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.dshgp_badgeRed{background:color-mix(in srgb,var(--dsw-alias-label-error) 14%,transparent);color:var(--dsw-alias-label-error)}',
      '.dshgp_badgeYellow{background:color-mix(in srgb,var(--dsw-alias-label-warning) 14%,transparent);color:var(--dsw-alias-label-warning)}',
      '.dshgp_badgeGreen{background:color-mix(in srgb,var(--dsw-alias-label-success) 14%,transparent);color:var(--dsw-alias-label-success)}',
      // 规则明细表格（对齐记分榜表格）
      '.dshgp_table{width:100%;border-collapse:collapse;font-size:12px;margin-top:4px}',
      '.dshgp_table th{text-align:left;font-weight:600;color:var(--dsw-alias-label-secondary);padding:4px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);font-size:11px}',
      '.dshgp_table td{padding:5px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);vertical-align:top}',
      '.dshgp_table tr:last-child td{border-bottom:none}',
      '.dshgp_tdname{font-weight:500}',
      '.dshgp_tddesc{color:var(--dsw-alias-label-secondary)}',
      '.dshgp_tdsev{white-space:nowrap}',
      // 统计条
      '.dshgp_stats{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 4px}',
      '.dshgp_loading{padding:12px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary)}',
      // 启用/禁用底色加强 + 左侧色条，状态一眼可辨。
      //   启用 = 绿底 + 绿左条；禁用 = 红底 + 红左条（禁用行不再整体降透明度，保持可读）。
      '.dshgp_rowOn{background:color-mix(in srgb,var(--dsw-alias-label-success) 13%,transparent);border-left:3px solid var(--dsw-alias-label-success)}',
      '.dshgp_rowOff{background:color-mix(in srgb,var(--dsw-alias-label-error) 15%,transparent);border-left:3px solid var(--dsw-alias-label-error)}',
      // 行内浮层 tooltip（悬停显示详细信息：描述/作者/统计口径）——不占布局、不推挤下方行。
      '.dshgp_ruleinfo{position:relative}',
      '.dshgp_hovercard{display:none;position:absolute;left:0;top:100%;z-index:40;min-width:260px;max-width:420px;margin-top:6px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-3);box-shadow:0 6px 20px rgba(0,0,0,.18);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:normal}',
      '.dshgp_ruleinfo:hover .dshgp_hovercard{display:block}',
      '.dshgp_hoverTitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:2px}',
      '.dshgp_hoverRow{margin-top:2px}',
      // 启停按钮（行内唯一可点击切换状态的位置）——绿/红实色胶囊，一眼看出点它会切到哪一侧
      '.dshgp_powerBtn{flex-shrink:0;font:inherit;font-size:11px;border:.5px solid transparent;border-radius:999px;padding:2px 10px;cursor:pointer;white-space:nowrap}',
      '.dshgp_powerOn{background:var(--dsw-alias-label-success);color:#fff}',
      '.dshgp_powerOff{background:var(--dsw-alias-label-error);color:#fff}',
      '.dshgp_powerBtn:disabled{opacity:.45;cursor:default}',
      '.dshgp_powerBtn:hover:not(:disabled){filter:brightness(1.08)}',
      '.dshgp_error{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-error)}',
      '.dshgp_saved{margin:6px 0 0;font-size:12px;color:var(--dsw-alias-label-success)}',
      // 账号卡片：本地/云端（仓库管理）
      '.dshgp_repocard{position:relative;border:.5px solid var(--dsw-alias-border-l4);border-radius:16px;background:var(--dsw-alias-bg-layer-3);padding:10px 12px 12px}',
      '.dshgp_suptabs{display:flex;gap:2px;border-bottom:.5px solid var(--dsw-alias-border-l2);margin:0 0 10px}',
      '.dshgp_suptab{font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;border-bottom:2px solid transparent;padding:5px 14px}',
      '.dshgp_suptabOn{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.dshgp_repanepane{display:flex;flex-direction:column;gap:8px}',
      '.dshgp_repobar{display:flex;align-items:center;gap:8px}',
      '.dshgp_pickinput{flex:1;min-width:0;font:inherit;font-size:12px;padding:5px 9px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.dshgp_repohint{font-size:12px;color:var(--dsw-alias-label-tertiary)}',
      '.dshgp_repomsg{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.5}',
      '.dshgp_pushcol{display:flex;flex-direction:column;align-items:flex-end;gap:3px;max-width:46%;min-width:100px}',
      '.dshgp_fb{font-size:11px;line-height:1.35;word-break:break-all;text-align:right}',
      '.dshgp_fbok{color:#2fa84f}',
      '.dshgp_fbfail{color:#d64545}',
      '.dshgp_replist{display:flex;flex-direction:column;gap:6px;max-height:320px;overflow-y:auto}',
      '.dshgp_reprow{display:flex;align-items:center;gap:8px;padding:7px 10px;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent)}',
      '.dshgp_reprowinfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.dshgp_reprowpath{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}',
      '.dshgp_reprowmeta{font-size:11px;color:var(--dsw-alias-label-tertiary);word-break:break-all}',
      '.dshgp_browsebtn{flex-shrink:0;font-size:12px;padding:4px 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-2);cursor:pointer}',
      // 目录选择弹窗（移植 gbmd path-picker：一行接入 📂 按钮）
      '.dshgp_browsemask{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4)}',
      '.dshgp_browsedialog{width:min(480px,88vw);max-height:70vh;min-height:0;display:flex;flex-direction:column;gap:8px;padding:14px;border:.5px solid var(--dsw-alias-border-l4);border-radius:14px;background:var(--dsw-alias-bg-layer-3);box-shadow:0 12px 40px rgba(0,0,0,.35)}',
      '.dshgp_browsehead{display:flex;align-items:center;justify-content:space-between}',
      '.dshgp_browsetitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dshgp_browseclose{font:inherit;font-size:13px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:none;padding:2px 6px}',
      '.dshgp_browsepath{font-size:11px;color:var(--dsw-alias-label-secondary);padding:6px 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0}',
      '.dshgp_browseup{font-size:12px;color:var(--dsw-alias-brand-primary);cursor:pointer;padding:3px 2px}',
      // list 本身是纵向 flex 容器 ⇒ 每个目录行是 flex 子项。子项默认 flex-shrink:1，
      //   而行上又写了 overflow:hidden（为省略号截断），overflow:hidden 会让它的
      //   automatic minimum size 变成 0 ⇒ 内容超出容器时行被**无限压扁**而不是滚动。
      //   实测（73 条、1080px 视口）：行高从应有的 27px 被压到 10px，文字几乎不可读，
      //   即「列表非常多时才积压」的现象。修法：flex:0 0 auto 禁止收缩，
      //   让溢出交给容器的 overflow-y:auto 滚动。
      '.dshgp_browselist{flex:1;min-height:0;max-height:38vh;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:2px}',
      '.dshgp_browsedir{flex:0 0 auto;font-size:12px;color:var(--dsw-alias-label-primary);cursor:pointer;padding:5px 8px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dshgp_browsedir:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}',
      '.dshgp_browsehint{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:8px}',
      '.dshgp_browsefoot{display:flex;justify-content:flex-end}',
      // 首屏骨架（R2 门禁等待期）+ 资源状态条（读取中/失败可重试/过期同步中）
      '.dshgp_skel{display:flex;flex-direction:column;gap:10px;padding:4px 2px}',
      '.dshgp_skelblock{border-radius:10px;padding:14px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}',
      '.dshgp_skelline{height:10px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 13%,transparent);margin:6px 0}',
      '.dshgp_skelline_s{width:38%}',
      '.dshgp_skelline_m{width:62%}',
      '.dshgp_resstatus{font-size:12px;padding:6px 10px;border-radius:8px;margin:6px 0}',
      '.dshgp_resstatus_err{background:color-mix(in srgb,var(--dsw-alias-label-danger,#d33) 12%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dshgp_resstatus_stale{background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);color:var(--dsw-alias-label-secondary)}',
    ].join('');

    /* ─── 第 3/14 片 · 工具区（ensureCss/getJson/postJson/tokenConfigured/copyText） ─────────────────── */
    function dshgp_ensureCss() {
      if (typeof document === 'undefined') return;
      if (document.querySelector('style[data-plugin-css="dsh-git-push"]')) return;
      const tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-git-push';
      tag.dataset.pluginCss = 'dsh-git-push';
      tag.textContent = dshgp_css;
      document.head.appendChild(tag);
    }

    /** fetch 封装：GET JSON（same-origin）。 */
    /**
     * fetch 封装：GET JSON（same-origin）。
     * @param {string} url
     * @param {number} [timeoutMs] 覆盖默认 fetch 超时；调用方若在 uiState 层放宽了资源超时，
     *   这里必须传同一个值，否则请求会先在默认超时处被 abort、界面照样报失败。
     */
    async function dshgp_getJson(url, timeoutMs) {
      const effectiveTimeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : dshgp_FETCH_TIMEOUT_MS;
      const resp = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(effectiveTimeoutMs) });
      return resp.json();
    }
    /** fetch 封装：POST JSON（same-origin）。 */
    async function dshgp_postJson(url, payload, timeoutMs) {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        credentials: 'same-origin',
        signal: AbortSignal.timeout((timeoutMs || dshgp_FETCH_TIMEOUT_MS)),
      });
      return resp.json();
    }

    /**
     * token 是否已配置：优先用 host 派生的布尔位。
     * githubToken 标了 role('secret')，远端读不下发明文 → 设置快照里该字段为空，
     *   旧写法（看 githubToken 真值）会永远判成「未配置」。故改为优先读 status 给的
     *   tokenConfigured，明文仍在时（旧 host / 未脱敏环境）沿用旧判断兜底。
     */
    function dshgp_tokenConfigured(value) {
      var v = value || {};
      if (v.tokenConfigured === true) return true;
      return !!(v.githubToken && String(v.githubToken).trim());
    }

    /**
     * 安全 localStorage 读（sandbox iframe 缺 allow-same-origin 时访问即抛 SecurityError，
     *   `window.localStorage` 存在性判断拦不住 getItem 抛错——必须 try/catch 兜底）。
     * @returns {string} 值或 ''（不可用/抛错时静默返回空）
     */
    function dshgp_localGet(key) {
      try { return window.localStorage.getItem(key); } catch { return ''; }
    }

    /** 安全 localStorage 写（同上，不可用/抛错静默忽略）。 */
    function dshgp_localSet(key, value) {
      try { if (value) window.localStorage.setItem(key, value); } catch { /* localStorage 不可用 */ }
    }

    /** 复制文本到剪贴板（优先 Clipboard API，兜底 execCommand）。 */
    function dshgp_copyText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(String(text || ''));
      }
      return Promise.resolve();
    }

    /* ─── 第 4/14 片 · UI 状态工厂（单一真相源 + 读回早于首帧 + 重建重放） ─────────────────── */
    // 这一层存在的原因：数据读取此前散在各处各写一份状态（controller 字段 + 组件 useState），
    //   于是「没读到」与「读到了但是空」在界面上无法区分（实测：npm 从未被请求，界面却显示
    //   「未配置 npm token」）；读取还都是一次性 fire-and-forget，面板重建后既不重读也不重放。
    //
    // 六条契约（对齐 ui-state 参考实现）：
    //   R1 单一真相源：一个资源只存这里一份；控制器字段是**派生投影**，组件只读投影，禁止各留副本
    //   R2 读回早于首次渲染：loadAll() 完成前 UI 只渲染骨架（由 uiReady 门禁），不渲染"像数据的空值"
    //   R3 apply/render 分离：renderer 只把当前值刷到已挂载的显示态，幂等、可重放
    //   §三 面板重建后：markRebuilt() → 所有 renderer 按当前值重放一次
    //   §四 读失败/不支持 ⇒ **保留上次值**并标 stale/error，绝不回落默认值
    //   §五 默认值唯一来源 = SETTINGS_SCHEMA / 后端返回；本模块只派生，不另写一份
    const dshgp_UI_DEFAULT_TIMEOUT_MS = 10_000;   // 单资源读超时（列表另有预算，由后端保证）
    const dshgp_UI_RETRY_BACKOFF_MS = 800;        // 失败重试退避（一次就够：网络抖动可救，真坏不硬耗）
    const dshgp_UI_DEFAULT_RETRY = 1;

    /**
     * 工厂内部上下文（不对外：调用方只拿 api 对象）。
     * @param {Function} onChange 任一资源状态/值变化时回调（用于 publish）
     * @returns {{onChange: Function, resources: Map, renderers: Map, inflight: Map}}
     */
    function dshgp_uiCtx(onChange) {
      return {
        onChange: onChange || function () {},
        resources: new Map(),   // name → {load, timeoutMs, retry, staleAfterMs, value, at, state, error}
        renderers: new Map(),   // name → 幂等渲染函数
        inflight: new Map(),    // name → 进行中的 Promise（单飞）
      };
    }

    /** 取资源声明；未注册立即抛（拼错的资源名必须当场可见，不能静默无数据）。 */
    function dshgp_uiEnsure(ctx, name) {
      const res = ctx.resources.get(String(name));
      if (!res) throw new Error('未注册的 UI 资源：' + name);
      return res;
    }

    /** 通知订阅者（订阅者异常不得打断状态机）。 */
    function dshgp_uiEmit(ctx) {
      try { ctx.onChange(); } catch (e) { /* 订阅者异常忽略 */ }
    }

    /**
     * 某资源的状态快照。界面**必须按 state 分支渲染**，不能只看 value 真假：
     *   idle/loading ⇒ 还没读到（渲染占位，别说"未配置"）
     *   ready        ⇒ 有值且新鲜
     *   stale        ⇒ 有值但过期（照常显示 + 标"同步中"）
     *   error        ⇒ 读失败；value 可能是上一次成功值（§四：不清空）
     */
    function dshgp_uiStatusOf(ctx, name) {
      const r = ctx.resources.get(String(name));
      if (!r) return { state: 'idle', loading: false, error: '', at: 0, hasValue: false };
      let state = r.state;
      if (state === 'ready' && r.staleAfterMs > 0 && r.at && (Date.now() - r.at) > r.staleAfterMs) state = 'stale';
      return { state: state, loading: state === 'loading', error: r.error, at: r.at, hasValue: r.value !== undefined };
    }

    /** 把某个资源的当前值刷到显示态（R3；渲染异常不影响状态位）。 */
    function dshgp_uiRenderOne(ctx, name, payload) {
      const fn = ctx.renderers.get(String(name));
      if (!fn) return false;
      try { fn(payload); return true; } catch (e) { return false; }
    }

    /**
     * 按当前值重放渲染（R3/§三），幂等。面板重建后反复调是安全的。
     * @returns {{rendered: string[], skipped: string[]}}
     */
    function dshgp_uiApplyAll(ctx, names) {
      const only = Array.isArray(names) ? new Set(names.map(String)) : null;
      const rendered = [];
      const skipped = [];
      for (const [name, r] of ctx.resources) {
        if (only && !only.has(name)) continue;
        if (r.value === undefined || !ctx.renderers.has(name)) { skipped.push(name); continue; }
        if (dshgp_uiRenderOne(ctx, name, r.value)) rendered.push(name); else skipped.push(name);
      }
      return { rendered: rendered, skipped: skipped };
    }

    /** 带超时的单次读取（超时用 Promise.race，不依赖 fetch 自身的 signal 语义）。 */
    function dshgp_uiReadOnce(resource, arg) {
      return Promise.race([
        Promise.resolve(resource.load(arg)),
        new Promise((_, reject) => setTimeout(
          () => reject(new Error('超时（>' + resource.timeoutMs + 'ms）')), resource.timeoutMs,
        )),
      ]);
    }

    /**
     * 读一个资源（含一次退避重试）。失败**保留旧值**，只改状态位（§四）。
     * @returns {Promise<{ok: boolean, name: string, value?: unknown, error?: string}>}
     */
    async function dshgp_uiLoadOne(ctx, name, arg, attempt) {
      const r = dshgp_uiEnsure(ctx, name);
      const tries = Number.isFinite(attempt) ? attempt : 0;
      r.state = 'loading';
      r.error = '';
      dshgp_uiEmit(ctx);
      try {
        const payload = await dshgp_uiReadOnce(r, arg);
        r.value = payload;
        r.at = Date.now();
        r.state = 'ready';
        r.error = '';
        dshgp_uiRenderOne(ctx, name, payload);   // 读到就立刻刷一次显示（与重放同一条路径）
        dshgp_uiEmit(ctx);
        return { ok: true, name: String(name), value: payload };
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (tries < r.retry) {
          await new Promise((resolve) => setTimeout(resolve, dshgp_UI_RETRY_BACKOFF_MS));
          ctx.inflight.delete(String(name));
          return dshgp_uiLoadOne(ctx, name, arg, tries + 1);
        }
        // §四：不清空 value —— 有上一次成功值就继续显示，仅状态降级
        r.state = 'error';
        r.error = msg;
        dshgp_uiEmit(ctx);
        return { ok: false, name: String(name), error: msg };
      } finally {
        ctx.inflight.delete(String(name));
      }
    }

    /** 单飞重读：进行中则复用同一个 Promise（防切 tab/多组件同时触发造成请求风暴）。 */
    function dshgp_uiReload(ctx, name, arg) {
      const key = String(name);
      if (ctx.inflight.has(key)) return ctx.inflight.get(key);
      const p = dshgp_uiLoadOne(ctx, key, arg).finally(() => { ctx.inflight.delete(key); });
      ctx.inflight.set(key, p);
      return p;
    }

    /**
     * 并发读多个资源（R2 的落点：调用方在首帧前等它读完，再放开渲染门禁）。
     * @returns {Promise<{ok: boolean, failed: string[], loaded: string[]}>}
     */
    async function dshgp_uiLoadAll(ctx, opts) {
      const o = opts || {};
      const names = Array.isArray(o.names) ? o.names.map(String) : [...ctx.resources.keys()];
      const results = await Promise.all(names.map((name) => {
        const r = ctx.resources.get(name);
        if (!r) return Promise.resolve({ ok: false, name: name, error: '未注册' });
        if (!o.force && r.state === 'ready' && r.value !== undefined) return Promise.resolve({ ok: true, name: name, cached: true });
        return dshgp_uiReload(ctx, name);
      }));
      return {
        ok: results.every((x) => x.ok),
        failed: results.filter((x) => !x.ok).map((x) => x.name),
        loaded: results.filter((x) => x.ok).map((x) => x.name),
      };
    }

    /**
     * 按需补读（面板挂载/切 tab 用）：只读「没读过」或「已过期/上次失败」的资源。
     * 幂等且不制造请求风暴 —— 这正是"切 tab 就重挂载"场景需要的语义。
     */
    function dshgp_uiEnsureFresh(ctx, names) {
      const list = Array.isArray(names) ? names.map(String) : [String(names)];
      const todo = list.filter((name) => {
        const r = ctx.resources.get(name);
        if (!r) return false;
        if (r.state === 'ready' && r.value !== undefined) return false;   // 有新鲜值：不读
        return !ctx.inflight.has(name);
      });
      if (!todo.length) return Promise.resolve({ ok: true, failed: [], loaded: [] });
      return dshgp_uiLoadAll(ctx, { names: todo, force: true });
    }

    /** 是否所有指定资源都已"有值可用"（ready/stale/error 但留有旧值都算）。 */
    function dshgp_uiAllReady(ctx, names) {
      const list = Array.isArray(names) ? names.map(String) : [...ctx.resources.keys()];
      return list.every((name) => {
        const r = ctx.resources.get(name);
        return !!r && r.value !== undefined;
      });
    }

    /** 是否还有资源在首次读取中（骨架期判断）。 */
    function dshgp_uiAnyLoading(ctx) {
      for (const r of ctx.resources.values()) if (r.state === 'loading') return true;
      return false;
    }

    /**
     * 建一个 UI 状态仓库（对外唯一入口）。
     *
     * 用法（装配期注册资源，运行期读）：
     *   const ui = dshgp_createUiState({ onChange: () => this.publish() });
     *   ui.register('npm', { load: () => dshgp_getJson('/api/git-push/npm-account') });
     *   ui.setRenderer('npm', (payload) => this.applyNpmPayload(payload));
     *   await ui.loadAll();          // R2：读完再放开首帧
     *   ui.markRebuilt();            // §三：面板重建后重放
     *
     * @param {{onChange?: Function}} [options] onChange：任一资源状态/值变化时回调（用于 publish）
     * @returns {object} 仓库实例
     */
    function dshgp_createUiState(options) {
      const ctx = dshgp_uiCtx(options && options.onChange);
      const api = {
        register: function (name, spec) {
          if (typeof (spec && spec.load) !== 'function') throw new Error('资源 ' + name + ' 缺少 load()');
          ctx.resources.set(String(name), {
            name: String(name),
            load: spec.load,
            timeoutMs: Number(spec.timeoutMs) > 0 ? Number(spec.timeoutMs) : dshgp_UI_DEFAULT_TIMEOUT_MS,
            retry: Number.isFinite(Number(spec.retry)) ? Number(spec.retry) : dshgp_UI_DEFAULT_RETRY,
            staleAfterMs: Number(spec.staleAfterMs) > 0 ? Number(spec.staleAfterMs) : 0,
            value: undefined,
            at: 0,
            state: 'idle',
            error: '',
          });
          return api;
        },
        setRenderer: function (name, render) {
          if (typeof render !== 'function') throw new Error('renderer 必须是函数：' + name);
          ctx.renderers.set(String(name), render);
          return api;
        },
        value: function (name) { return ctx.resources.has(String(name)) ? ctx.resources.get(String(name)).value : undefined; },
        values: function () { const out = {}; for (const [k, r] of ctx.resources) out[k] = r.value; return out; },
        status: function (name) { return dshgp_uiStatusOf(ctx, name); },
        reload: function (name, arg) { return dshgp_uiReload(ctx, name, arg); },
        loadAll: function (opts) { return dshgp_uiLoadAll(ctx, opts); },
        ensureFresh: function (names) { return dshgp_uiEnsureFresh(ctx, names); },
        applyAll: function (opts) { return dshgp_uiApplyAll(ctx, opts && opts.names); },
        // §三：面板重建完成 ⇒ 按当前值重放全部显示态（不触发任何请求）
        markRebuilt: function () { const r = dshgp_uiApplyAll(ctx, null); dshgp_uiEmit(ctx); return r; },
        allReady: function (names) { return dshgp_uiAllReady(ctx, names); },
        anyLoading: function () { return dshgp_uiAnyLoading(ctx); },
        has: function (name) { return ctx.resources.has(String(name)); },
      };
      return api;
    }
    /* ─── 第 5/14 片 · 图标区（ghIcon/refreshIcon） ─────────────────── */
 /* ═══════════════════ 选项卡一：账号信息（美化版：渐变卡片 + GitHub 图标 + 状态徽标） ═══════════════════ */
    const dshgp_ghIcon = jsx.jsx('svg', {
      width: '22', height: '22', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round',
      children: jsx.jsx('path', { d: 'M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22' }),
    });
    const dshgp_refreshIcon = jsx.jsx('svg', {
      width: '13', height: '13', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round',
      children: jsx.jsx('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6' }),
    });
    /* ─── 第 6/14 片 · 账号信息 Tab（AcctHead/AuthSourceBadge/DeviceAuthPanel/AccountCard/AccountTab） ─────────────────── */
    /** 账号卡片头部：GitHub 图标 + 标题 + 状态徽标。 */
    function dshgp_AcctHead(props) {
      return jsx.jsxs('div', {
        className: 'dshgp_accthead',
        children: [
          jsx.jsx('div', { className: 'dshgp_acctic', children: dshgp_ghIcon }),
          jsx.jsxs('div', {
            children: [
              jsx.jsx('p', { className: 'dshgp_accttitle', children: 'GitHub 账号' }),
              jsx.jsx('p', { className: 'dshgp_acctsub', children: 'Token / SSH 公钥检测结果 · 进入设置自动检测' }),
            ],
          }),
          jsx.jsxs('span', { className: 'dshgp_acctstat ' + props.statCls, children: [jsx.jsx('span', { className: 'dshgp_acctdot' }), props.statTxt] }),
        ],
      });
    }

    /* ── GitHub 授权（Device Flow）· 常量与纯函数 ────────────────────────────────
     * 为什么节奏常量放在本片：面板（渲染）在 account.js、轮询排期在 controller.js，
     *   两处要认同一组边界；本片在 PART_ORDER 里先于 controller.js，const（不提升）
     *   声明先于使用。样式同理写内联对象——样式串在 const.js，不在本次改动范围。
     */

    // 轮询节奏三边界。服务端 normally 会回 nextPollAtEpochMs，这里是它缺席/异常时的兜底：
    //   缺字段 → 按 GitHub 默认 interval 5s 走；下限挡掉 0/负值（否则变成忙等，把上游打成 429）；
    //   上限让「人走开但面板没关」的会话不会挂到超出设备码有效期太久。
    const dshgp_AUTH_POLL_FALLBACK_MS = 5_000;
    const dshgp_AUTH_POLL_MIN_MS = 1_000;
    const dshgp_AUTH_POLL_MAX_MS = 60_000;
    // 倒计时显示粒度是秒，按秒重渲染足够；更密只是白烧 CPU
    const dshgp_AUTH_TICK_MS = 1_000;
    // 「已复制」提示停留时长：够看清，又不至于挡着下一次点击
    const dshgp_AUTH_COPIED_MS = 1_600;
    // 撤销凭据是不可逆动作，按钮做成两步确认；超时未二次点击就复原成初始文案
    const dshgp_AUTH_CONFIRM_RESET_MS = 4_000;
    // 短码要人眼抄一遍（另一台设备上输入）：大字号 + 等宽 + 加宽字距，且允许整段选中
    const dshgp_AUTH_CODE_STYLE = {
      fontFamily: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      fontSize: '24px',
      fontWeight: 600,
      letterSpacing: '3px',
      padding: '6px 12px',
      borderRadius: '10px',
      border: '.5px solid var(--dsw-alias-border-l2)',
      background: 'color-mix(in srgb,var(--dsw-alias-bg-base) 60%,transparent)',
      color: 'var(--dsw-alias-label-primary)',
      userSelect: 'all',
    };
    const dshgp_AUTH_ROW_STYLE = { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', flexWrap: 'wrap' };
    const dshgp_AUTH_LINK_STYLE = { textDecoration: 'none', display: 'inline-block' };

    /**
     * 服务端授权视图 → 面板用的归一形状。
     *
     * 为什么必须归一：面板要按「阶段」分支渲染，而服务端 state 是协议值
     *   （idle/awaiting_user/authorized/denied/expired/failed）；字段还可能整个缺席
     *   （后端未落地/老版本）。这里把两者都收成一条 phase，**缺失一律降级为空/0，绝不抛**——
     *   降级的正确表现是「少显示一块」，不是白屏。
     * @param {object} view 服务端响应（start/poll 同结构）
     * @returns {object} 面板用的扁平视图
     */
    function dshgp_normalizeAuthView(view) {
      const v = (view && typeof view === 'object') ? view : {};
      const state = String(v.state || '');
      let phase = 'unknown';
      if (v.tokenGranted === true || state === 'authorized') phase = 'granted';
      else if (state === 'denied') phase = 'denied';
      else if (state === 'expired') phase = 'expired';
      else if (state === 'failed') phase = 'failed';
      else if (state === 'awaiting_user') phase = 'waiting';
      return {
        phase,
        // 协议值原样留一份：将来服务端多一个状态，面板不至于因为归一表没跟上而显示错阶段
        state,
        reason: String(v.reason || ''),
        userCode: String(v.userCode || ''),
        verificationUri: String(v.verificationUri || ''),
        verificationUriComplete: String(v.verificationUriComplete || ''),
        expiresAtEpochMs: Number(v.expiresAtEpochMs) || 0,
        intervalMs: Number(v.intervalMs) || 0,
        nextPollAtEpochMs: Number(v.nextPollAtEpochMs) || 0,
        throttled: v.throttled === true,
        tokenGranted: v.tokenGranted === true,
        warning: String(v.warning || ''),
        code: String(v.code || ''),
      };
    }

    /**
     * 剩余有效期 → 「mm:ss」。
     * 只吃毫秒数，**不接受 expiresInMs 重新起算**：起算点必须是服务端给的绝对时刻
     *   expiresAtEpochMs，否则刷新页面后倒计时会回到「刚发出时的有效期」，与服务端判断打架。
     * @param {number} remainingMs 剩余毫秒（可为负）
     * @returns {string} 固定宽度的时间文本，非法值回落 '00:00'
     */
    function dshgp_formatAuthCountdown(remainingMs) {
      const numeric = Number(remainingMs);
      const safeMs = Number.isFinite(numeric) ? Math.max(0, numeric) : 0;
      const totalSeconds = Math.ceil(safeMs / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
    }

    /** ISO 时间 → 本地可读时间；空值/非法值返回空串（调用方据此整段省略，不显示「Invalid Date」）。 */
    function dshgp_formatAuthTime(iso) {
      const text = String(iso || '').trim();
      if (!text) return '';
      const at = new Date(text);
      if (Number.isNaN(at.getTime())) return '';
      return at.toLocaleString();
    }

    /**
     * 把「授权请求失败」翻译成人话。
     *
     * 为什么需要：后端未部署/版本旧时返回的是 HTML 404，`resp.json()` 抛的是
     *   「Unexpected token '<' … is not valid JSON」——原样显示等于把调试信息丢给使用者，
     *   既看不出是版本问题，也不知道该不该重试。
     * @param {unknown} error 捕获到的异常
     * @returns {string} 面向使用者的失败原因
     */
    function dshgp_describeAuthError(error) {
      const text = String((error && (error.message || error)) || '').trim();
      if (/not valid JSON|Unexpected token|JSON/i.test(text)) {
        return '服务端未提供 GitHub 授权接口（插件版本可能过旧，升级后重试）';
      }
      if (/Failed to fetch|NetworkError|network error/i.test(text)) {
        return '网络异常，连不上插件服务（检查连接后重试）';
      }
      if (/timeout|超时/i.test(text)) return '请求超时（插件服务无响应，稍后重试）';
      return text || '未知错误';
    }

    /**
     * 按授权阶段给出一句人话标题（面板第一行）。
     * 抽成纯函数而不是组件里的嵌套三元：嵌套三元改一处就要数括号（实际踩过一次括号少一个直接语法错）。
     * @param {object} view 归一后的授权视图
     * @param {string} phase 阶段（starting/waiting/granted/denied/expired/failed/unknown）
     * @returns {string} 标题文案
     */
    function dshgp_authHeadline(view, phase) {
      if (phase === 'starting') return '正在申请授权码…';
      if (phase === 'waiting') return '在 GitHub 上输入下面的短码完成授权';
      if (phase === 'granted') return '✅ 授权成功，凭据已保存';
      if (phase === 'denied') return '你拒绝了这次授权';
      if (phase === 'expired') return '授权已超时：短码失效了';
      if (phase === 'unknown') {
        // 字段全缺 = 服务端没给授权视图（多半是插件版本旧），比「授权未完成」更能指向原因
        return (view && view.reason) || '服务端未返回授权信息（插件版本可能过旧）';
      }
      return (view && view.reason) || '授权未完成';
    }

    /**
     * 凭据来源徽标：手工 PAT 还是 GitHub 授权流程。
     *
     * authMode 缺席（老后端 / 字段还没落地）⇒ **整体不渲染**：宁可少一行，
     *   也不写「未知来源」这种把「不知道」说成结论的文案。
     * @param {{state: object}} props state = controller 快照（读 authMode/authLogin/authorizedAt）
     */
    function dshgp_AuthSourceBadge(props) {
      const state = props.state || {};
      const mode = String(state.authMode || '');
      const login = String(state.authLogin || '');
      const authorizedAt = dshgp_formatAuthTime(state.authorizedAt);
      const hint = String(state.authHint || '');
      const actions = state.deviceAuthActions || {};
      // 两步确认：撤销会清掉本地凭据（不可逆），第一次点击只换成确认文案
      const [confirming, setConfirming] = react.useState(false);
      react.useEffect(() => {
        if (!confirming) return undefined;
        const timer = setTimeout(() => setConfirming(false), dshgp_AUTH_CONFIRM_RESET_MS);
        return () => clearTimeout(timer);
      }, [confirming]);
      // hooks 之后再早退：条件渲染前面的 hook 数量变化会让 React 报错
      if (mode !== 'pat' && mode !== 'device-flow') return null;
      const isDeviceFlow = mode === 'device-flow';
      const metaParts = [];
      if (login) metaParts.push('登录名 ' + login);
      if (authorizedAt) metaParts.push('授权于 ' + authorizedAt);
      return jsx.jsxs('div', {
        className: 'dshgp_credwrap',
        style: { marginTop: '8px' },
        children: [
          jsx.jsx('span', {
            className: 'dshgp_pill ' + (isDeviceFlow ? 'dshgp_pill_on' : 'dshgp_pill_off'),
            children: isDeviceFlow ? 'GitHub 授权' : '手工 PAT',
          }),
          metaParts.length
            ? jsx.jsx('span', { className: 'dshgp_credtime', children: metaParts.join(' · ') })
            : null,
          // 手工 PAT 的引导语：告诉用户还有「不用自己建 token」的路径
          !isDeviceFlow
            ? jsx.jsx('span', { className: 'dshgp_credtime', children: hint || '可改用 GitHub 授权，不必手工创建 token' })
            : null,
          isDeviceFlow
            ? jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_mini',
                onClick: confirming ? actions.revoke : () => setConfirming(true),
                children: confirming ? '确认撤销？（会清掉本地凭据）' : '撤销本地授权',
              })
            : null,
        ],
      });
    }

    /**
     * 授权面板的操作区：① 打开授权页 ② 输入短码 + 倒计时。
     *
     * 为什么单独成组件：倒计时与复制提示是**视图内状态**，把它们收在这一层后，
     *   面板主体只按阶段分支渲染，不必为了刷新一个秒数把整块面板一起重渲染。
     * @param {{view: object}} props view = 归一后的授权视图
     */
    function dshgp_DeviceAuthSteps(props) {
      const view = props.view || {};
      const expiresAtEpochMs = Number(view.expiresAtEpochMs) || 0;
      const [remainingMs, setRemainingMs] = react.useState(() => (expiresAtEpochMs ? expiresAtEpochMs - Date.now() : 0));
      const [copied, setCopied] = react.useState(false);
      // 剪贴板可能被拒（无权限 / 非安全上下文 / 无头环境）：如实说「请手动选中」，
      //   而不是让点击看起来毫无反应（短码本身已设 userSelect:all，手抄一直可用）
      const [copyFailed, setCopyFailed] = react.useState(false);
      // 倒计时基准 = 服务端给的绝对时刻（不是 expiresInMs 现算）：刷新/切 tab 后都能接着走；
      //   卸载时清 interval，避免面板关掉后每秒 setState。
      react.useEffect(() => {
        if (!expiresAtEpochMs) { setRemainingMs(0); return undefined; }
        const tick = () => setRemainingMs(expiresAtEpochMs - Date.now());
        tick();
        const timer = setInterval(tick, dshgp_AUTH_TICK_MS);
        return () => clearInterval(timer);
      }, [expiresAtEpochMs]);
      // 「已复制」靠状态翻转触发一次定时复原：卸载时 clear，不留悬挂定时器
      react.useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), dshgp_AUTH_COPIED_MS);
        return () => clearTimeout(timer);
      }, [copied]);
      const openUri = view.verificationUriComplete || view.verificationUri;
      const copyLabel = copied ? '已复制' : (copyFailed ? '复制失败，请手动选中' : '复制短码');
      const onCopyCode = () => {
        // 必须把 rejection 收干净：未处理的 promise rejection 会在控制台响，
        //   而使用者那边只是「点了没反应」——两种观感都不对。
        Promise.resolve()
          .then(() => dshgp_copyText(view.userCode))
          .then(() => { setCopyFailed(false); setCopied(true); })
          .catch(() => { setCopied(false); setCopyFailed(true); });
      };
      return jsx.jsxs('div', {
        children: [
          jsx.jsxs('div', { style: dshgp_AUTH_ROW_STYLE, children: [
            jsx.jsx('span', { className: 'dshgp_label', style: { margin: 0 }, children: '① 打开授权页' }),
            openUri
              // verificationUriComplete 自带预填短码，优先用它；没有就退回「打开首页 + 手抄」
              ? jsx.jsx('a', {
                  href: openUri,
                  target: '_blank',
                  rel: 'noreferrer noopener',
                  className: 'dshgp_keybtn dshgp_btnPrimary',
                  style: dshgp_AUTH_LINK_STYLE,
                  children: view.verificationUriComplete ? '一键打开（已预填短码）' : '打开 GitHub 授权页',
                })
              : jsx.jsx('span', { className: 'dshgp_err', children: '服务端未返回授权地址，请重试' }),
          ] }),
          // 没有预填地址时把裸地址也给出：使用者可能要在另一台设备上打开
          !view.verificationUriComplete && view.verificationUri
            ? jsx.jsx('p', { className: 'dshgp_hint', style: { wordBreak: 'break-all' }, children: view.verificationUri })
            : null,
          jsx.jsxs('div', { style: dshgp_AUTH_ROW_STYLE, children: [
            jsx.jsx('span', { className: 'dshgp_label', style: { margin: 0 }, children: '② 输入短码' }),
            view.userCode
              ? jsx.jsx('span', { style: dshgp_AUTH_CODE_STYLE, children: view.userCode })
              : jsx.jsx('span', { className: 'dshgp_err', children: '服务端未返回短码，请重试' }),
            view.userCode
              ? jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', onClick: onCopyCode, children: copyLabel })
              : null,
          ] }),
          jsx.jsx('p', {
            className: 'dshgp_hint',
            children: expiresAtEpochMs
              ? '有效期剩余 ' + dshgp_formatAuthCountdown(remainingMs) + '（到期后需重新开始授权）'
              : '有效期以服务端为准（未返回到期时刻）',
          }),
        ],
      });
    }

    /**
     * GitHub 授权面板（Device Flow）外壳：标题 + 阶段标题 + 取消/关闭 + 操作区 + 重试。
     *
     * 组件不做任何 fetch、不排轮询——动作与节奏都归 controller（见 controller.startDeviceAuth /
     *   scheduleDeviceAuthPoll）；面板只按快照里的 phase 分支渲染。
     * @param {{state: object}} props state = controller 快照（读 deviceAuth / deviceAuthActions）
     */
    function dshgp_DeviceAuthPanel(props) {
      const state = props.state || {};
      const view = state.deviceAuth || null;
      const actions = state.deviceAuthActions || {};
      if (!view) return null;
      const phase = String(view.phase || 'unknown');
      const waiting = phase === 'waiting';
      const granted = phase === 'granted';
      const showRetry = !waiting && phase !== 'starting' && !granted;
      const headline = dshgp_authHeadline(view, phase);
      // 服务端 reason 比固定文案更具体（如「授权页上没有点 Authorize」）：与标题不重复才补一行，
      //   既给出「为什么」，也避免同一句话显示两遍。
      const detail = view.reason && view.reason !== headline ? view.reason : '';
      return jsx.jsxs('div', {
        className: 'dshgp_block',
        children: [
          jsx.jsxs('div', { style: dshgp_AUTH_ROW_STYLE, children: [
            jsx.jsx('span', { className: 'dshgp_h2', style: { margin: 0 }, children: 'GitHub 授权（Device Flow）' }),
            jsx.jsx('span', { style: { marginLeft: 'auto' } }),
            jsx.jsx('button', {
              type: 'button',
              className: 'dshgp_keybtn',
              // 终态下按钮语义变成「关闭」：面板不自己消失，让使用者看清结果再走
              onClick: actions.cancel,
              children: granted || showRetry ? '关闭' : '取消',
            }),
          ] }),
          jsx.jsx('p', {
            className: granted ? 'dshgp_ok' : (showRetry ? 'dshgp_err' : 'dshgp_desc'),
            style: { margin: '8px 0 0' },
            children: headline,
          }),
          // 具体失败原因 + 服务端补充提示（如凭据落盘告警）：有才显示，没有就不占位
          detail ? jsx.jsx('p', { className: 'dshgp_hint', style: { margin: '4px 0 0' }, children: detail }) : null,
          view.warning ? jsx.jsx('p', { className: 'dshgp_hint', children: view.warning }) : null,
          waiting ? jsx.jsx(dshgp_DeviceAuthSteps, { view }) : null,
          showRetry
            ? jsx.jsxs('div', { style: dshgp_AUTH_ROW_STYLE, children: [
                jsx.jsx('button', {
                  type: 'button',
                  className: 'dshgp_keybtn dshgp_btnPrimary',
                  onClick: actions.start,
                  children: '重新开始授权',
                }),
                jsx.jsx('span', { className: 'dshgp_hint', children: '会申请一个新的短码（旧短码随即作废）' }),
              ] })
            : null,
        ],
      });
    }

    /** 账号卡片（渐变面板）渲染：头部 + 状态块 + 凭据标签 + 授权来源/授权面板 + 刷新按钮。 */
    function dshgp_AccountCard(props) {
      const s = props.state;
      const loggedIn = !!s.accountLoggedIn;
      // 「还没读 / 读失败」必须与「读到了、确实没配」分开：前者不能渲染成确定性的否定结论
      const info = (s.uiStatus && s.uiStatus.account) || { state: 'idle', error: '' };
      const unread = info.state === 'idle' || info.state === 'loading';
      const errored = info.state === 'error';
      const loading = !!s.accountLoading || unread;
      const statCls = errored ? 'dshgp_acctstat_warn' : (loggedIn ? 'dshgp_acctstat_ok' : (loading ? 'dshgp_acctstat_warn' : 'dshgp_acctstat_err'));
      const statTxt = errored ? '读取失败' : (loading ? '检测中' : (loggedIn ? '已连接' : '未连接'));
      const blockCls = loggedIn ? 'dshgp_acctblock2_ok' : (loading || errored ? 'dshgp_acctblock2_loading' : 'dshgp_acctblock2_err');
      const blockBody = s.accountBlock
        ? s.accountBlock
        : (unread ? '正在读取账号状态…'
          : (errored ? '账号状态读取失败（可点下方「重试」）'
            : '未配置 Token / SSH 公钥——请到「设置」选项卡填写凭据'));
      // 两条凭据各自独立——Token 与 SSH 可以是**不同 GitHub 用户**；明细（用户名/校验时间/
      //   配额）统一由凭据块（block，后端生成）逐行给出，页面不再另列重复的分项行。
      // 两凭据属不同用户时如实提示：推送实际走 SSH 通道
      const twoUsers = !!(s.tokenStatus && s.tokenStatus.login && s.sshStatus && s.sshStatus.login
        && s.tokenStatus.login !== s.sshStatus.login);
      // 来源徽标只在服务端给出 authMode 时才出现（字段缺席 ⇒ 少一行，而不是写「未知来源」）
      const authMode = String(s.authMode || '');
      // 入口按钮：已经走 GitHub 授权的人不必再看到「改用授权」，其余情形（手工 PAT / 没配 / 字段未落地）
      //   都保留入口 —— 没配凭据的人正好可以靠它一步拿到 token。
      const showAuthEntry = authMode !== 'device-flow';
      return jsx.jsxs('div', {
        className: 'dshgp_acctpanel',
        children: [
          jsx.jsx(dshgp_AcctHead, { statCls, statTxt }),
          jsx.jsx(dshgp_ResourceNotice, {
            info: info,
            what: '账号状态',
            onRetry: errored && props.retryResource ? () => props.retryResource('account') : null,
          }),
          jsx.jsx('pre', { className: 'dshgp_acctblock2 ' + blockCls, children: blockBody }),
          // Token / SSH 公钥的登录名与校验时间已在**凭据块内**逐行给出（Token 那行还带 API 配额后缀），
          //   此处不再另列一遍分项行——同一份登录信息展示两遍正是之前的重复问题。
          // 两条凭据可属不同 GitHub 用户（都有效），这条提示不在块内，单独保留。
          twoUsers
            ? jsx.jsx('div', {
                className: 'dshgp_acctnote',
                children: `Token 属 ${s.tokenStatus.login}，SSH 属 ${s.sshStatus.login}——推送走 SSH 通道（${s.sshStatus.login}）`,
              })
            : null,
          jsx.jsx(dshgp_AuthSourceBadge, { state: s }),
          // 授权/撤销的结果提示（成功绿、失败红）：登录名与来源徽标要等下一次读回才更新，
          //   这条提示先把「刚才那一下成了没有」说清楚。
          s.deviceAuthNotice
            ? jsx.jsx('p', { className: s.deviceAuthNoticeOk ? 'dshgp_saved' : 'dshgp_err', children: s.deviceAuthNotice })
            : null,
          s.deviceAuth ? jsx.jsx(dshgp_DeviceAuthPanel, { state: s }) : null,
          jsx.jsxs('div', {
            className: 'dshgp_acctfoot',
            children: [
              jsx.jsxs('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' }, children: [
                jsx.jsx('button', {
                  type: 'button',
                  className: 'dshgp_keybtn',
                  disabled: loading,
                  onClick: props.recheckAccount,
                  children: [dshgp_refreshIcon, loading ? '检测中…' : '重新检测'],
                }),
                showAuthEntry
                  ? jsx.jsx('button', {
                      type: 'button',
                      className: 'dshgp_keybtn dshgp_btnPrimary',
                      disabled: !!s.deviceAuthBusy,
                      onClick: s.deviceAuthActions ? s.deviceAuthActions.start : undefined,
                      children: authMode === 'pat' ? '改用 GitHub 授权' : '用 GitHub 授权登录',
                    })
                  : null,
              ] }),
              jsx.jsx('span', { className: 'dshgp_accthint', children: loggedIn ? '登录态有效，凭据已生效' : '凭据状态来自保存的 Token / SSH 公钥' }),
            ],
          }),
        ],
      });
    }

 /** 选项卡一：账号信息（拆卡片：渐变面板 AccountCard + 本地/云端 RepoManagerCard）。 */
    function dshgp_AccountTab(props) {
      // §三：条件渲染（tab==='account'）每切回都重挂载 ⇒ 挂载即视为「面板重建」：
      //   补读没读过/已过期的资源（幂等，不产生重复请求）+ 按当前值重放显示态。
      //   这样「切 tab 回来看到空数据」不再需要用户手动点刷新。
      react.useEffect(() => { if (props.panelRebuilt) props.panelRebuilt(); }, []);
      return jsx.jsxs('div', {
        className: 'dshgp_section',
        children: [
          jsx.jsx(dshgp_AccountSwitcher, props),
          // 账号卡片：本地/云端 仓库管理（本地扫描可手动指定路径 / 云端列表可 clone）
          jsx.jsx(dshgp_RepoManagerCard, props),
        ],
      });
    }
    /* ─── 第 7/14 片 · 目录选择器（browseEnsureDom/browseLoad/browseOpen/browseClose/browseAttach） ─────────────────── */
    let dshgp_browseTarget = null; // 当前打开的输入框（null = 走 onPick 回调）
    // 移植 gamebanana-mods-downloader 的 path-picker 小模块：一行接入 📂 按钮 // 当前打开的输入框（null = 走 onPick 回调）
    let dshgp_browseOpt = null;    // { onPick } 确认回调（clone 场景）
    let dshgp_browsePath = '';     // 弹窗当前所在目录
    // 单层最多渲染的目录条数：node_modules / .git 展开动辄上千条，全量 innerHTML 会把弹窗卡死。
    //   逐层浏览本就是该弹窗的用法，截断 + 明示剩余数量即可。
    const dshgp_BROWSE_MAX_DIRS = 200;
    function dshgp_browseEnsureDom() {
      if (typeof document === 'undefined' || document.getElementById('dshgp-browse-mask')) return;
      const mask = document.createElement('div');
      mask.id = 'dshgp-browse-mask';
      mask.className = 'dshgp_browsemask';
      mask.style.display = 'none';
      mask.innerHTML = ''
        + '<div class="dshgp_browsedialog">'
        + '<div class="dshgp_browsehead"><span class="dshgp_browsetitle">选择目录</span><button type="button" class="dshgp_browseclose" id="dshgp-browse-close">✕</button></div>'
        + '<div class="dshgp_browsepath" id="dshgp-browse-crumb"></div>'
        + '<div class="dshgp_browseup" id="dshgp-browse-up">⬆ 上级目录</div>'
        + '<div class="dshgp_browselist" id="dshgp-browse-list"></div>'
        + '<div class="dshgp_browsefoot"><button type="button" class="dshgp_keybtn" id="dshgp-browse-ok">选择当前目录</button></div>'
        + '</div>';
      document.body.appendChild(mask);
      mask.addEventListener('click', (e) => { if (e.target === mask) dshgp_browseClose(); });
      document.getElementById('dshgp-browse-close').addEventListener('click', dshgp_browseClose);
      document.getElementById('dshgp-browse-up').addEventListener('click', () => {
        const up = document.getElementById('dshgp-browse-up');
        if (up && up.dataset.path) dshgp_browseLoad(up.dataset.path);
      });
      document.getElementById('dshgp-browse-ok').addEventListener('click', () => {
        const onPick = dshgp_browseOpt;
        const target = dshgp_browseTarget;
        dshgp_browseClose();
        if (onPick) onPick(dshgp_browsePath);
        else if (target) target.value = dshgp_browsePath;
      });
    }
    function dshgp_browseGuess() {
      return dshgp_localGet('dshgp-browse-path');
    }
    function dshgp_browseRemember(p) {
      dshgp_localSet('dshgp-browse-path', p);
    }
    async function dshgp_browseLoad(p) {
      const list = document.getElementById('dshgp-browse-list');
      const crumb = document.getElementById('dshgp-browse-crumb');
      const up = document.getElementById('dshgp-browse-up');
      if (!list || !crumb) return;
      crumb.textContent = '读取中…';
      let browseRes;
      try { browseRes = await dshgp_getJson('/api/git-push/browse?path=' + encodeURIComponent(String(p || ''))); }
      catch (e) { crumb.textContent = '读取失败: ' + (e && e.message || e); return; }
      if (!browseRes || !browseRes.ok) { crumb.textContent = (browseRes && browseRes.error) || '读取失败'; return; }
      dshgp_browsePath = browseRes.path;
      dshgp_browseRemember(browseRes.path);
      crumb.textContent = browseRes.path;
      crumb.title = browseRes.path; // 超长路径：CSS 已省略号截断，hover 看全量
      up.style.display = browseRes.parent ? 'block' : 'none';
      up.dataset.path = browseRes.parent || '';
      // 条目上限：深目录（如 node_modules 展开）可能有上千个子目录，全量渲染会卡死弹窗。
      //   截断到 BROWSE_MAX_DIRS 条并在末尾提示，需要时逐层进入即可（弹窗本来就是逐层浏览的）。
      const allDirs = Array.isArray(browseRes.dirs) ? browseRes.dirs : [];
      const shown = allDirs.length > dshgp_BROWSE_MAX_DIRS ? allDirs.slice(0, dshgp_BROWSE_MAX_DIRS) : allDirs;
      let html = '';
      if (!shown.length) html += '<div class="dshgp_browsehint">（无子目录）</div>';
      shown.forEach((dirName) => {
        const full = browseRes.path === '/' ? '/' + dirName : browseRes.path + '/' + dirName;
        html += '<div class="dshgp_browsedir" data-path="' + String(full).replace(/"/g, '&quot;') + '">📁 ' + String(dirName).replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>';
      });
      if (allDirs.length > shown.length) {
        html += '<div class="dshgp_browsehint">…另有 ' + (allDirs.length - shown.length) + ' 个目录未显示（上限 ' + dshgp_BROWSE_MAX_DIRS + ' 条，可进入子目录继续浏览）</div>';
      }
      list.innerHTML = html;
      list.querySelectorAll('.dshgp_browsedir').forEach((el) => {
        el.addEventListener('click', () => dshgp_browseLoad(el.dataset.path));
      });
    }
    function dshgp_browseOpen(input, onPick) {
      if (typeof document === 'undefined') return;
      dshgp_browseTarget = input || null;
      dshgp_browseOpt = onPick || null;
      dshgp_browseEnsureDom();
      const mask = document.getElementById('dshgp-browse-mask');
      mask.style.display = 'flex';
      void dshgp_browseLoad(dshgp_browseGuess());
    }
    function dshgp_browseClose() {
      if (typeof document === 'undefined') return;
      const mask = document.getElementById('dshgp-browse-mask');
      if (mask) mask.style.display = 'none';
      dshgp_browseTarget = null;
      dshgp_browseOpt = null;
    }
    function dshgp_browseAttach(inputEl) {
      if (!inputEl || inputEl.dataset.dshgpBrowse) return; // 幂等
      inputEl.dataset.dshgpBrowse = '1';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dshgp_browsebtn';
      btn.textContent = '📂';
      btn.title = '选择目录';
      btn.addEventListener('click', () => dshgp_browseOpen(inputEl, null));
      inputEl.insertAdjacentElement('afterend', btn);
    }

 /* ═══════════════════ 账号卡片：本地/云端 仓库管理 ═══════════════════ */
    /* ─── 第 8/14 片 · 仓库管理卡（RepoManagerCard/RepoLocalPane/RepoCloudPane） ─────────────────── */
    function dshgp_RepoManagerCard(props) {
      const s = props.state;
      const [view, setView] = react.useState('local');
      // 每次渲染后为路径输入框挂 📂 按钮（attach 幂等）
      react.useEffect(() => {
        const el = document.getElementById('dshgp-local-path');
        if (el) dshgp_browseAttach(el);
      });
      // 「本地」是默认子页：挂载时读一次索引。repos 不在首屏 loadAll 名单里，
      // 旧实现只渲染 idle 占位却从未发起读取，界面会一直停在「正在读取本地仓库列表…」。
      // 这里仅在 idle 时触发；已读/读取中/失败后重试均由 uiState 自己管理，避免重挂载风暴。
      react.useEffect(() => {
        const info = s.uiStatus && s.uiStatus.repos;
        if (props.scanLocalRepos && (!info || info.state === 'idle')) {
          props.scanLocalRepos(dshgp_localGet('dshgp-scan-path') || '', false);
        }
      }, []);
      const subTabs = [
        { id: 'local', label: '本地' },
        { id: 'cloud', label: 'GitHub' },
        { id: 'npm', label: 'NPM' },
      ];
      return jsx.jsxs('div', {
        className: 'dshgp_repocard',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_suptabs',
            children: subTabs.map((t) => jsx.jsxs('button', {
              key: t.id,
              type: 'button',
              className: view === t.id ? 'dshgp_suptab dshgp_suptabOn' : 'dshgp_suptab',
              onClick: () => setView(t.id),
              children: [t.label],
            })),
          }),
          view === 'local'
            ? jsx.jsx('div', { className: 'dshgp_supview', key: 'local', children: jsx.jsx(dshgp_RepoLocalPane, props) })
            : (view === 'cloud'
              ? jsx.jsx('div', { className: 'dshgp_supview', key: 'cloud', children: jsx.jsx(dshgp_RepoCloudPane, props) })
              : jsx.jsx('div', { className: 'dshgp_supview', key: 'npm', children: jsx.jsx(dshgp_NpmPanel, props) })),
        ],
      });
    }

    /** 本地面板单行：路径 + 分支/领先状态 + push 按钮（领先远端可点；工作树未提交改动无影响）。 */
    function dshgp_RepoLocalRow(props) {
      const r = props.repo;
      const s = props.state;
      // 忙标记前缀与后端约定一致（`<kind>:<repoPath>`）：提取为命名常量，避免同一裸字面量重复。
      const BUSY_PUSH = dshgp_BUSY_PUSH; // 兼容旧引用；新代码请直接用 dshgp_BUSY_PUSH（单一出处）
      const busy = s.repoBusy === BUSY_PUSH + r.path;
      // 修正「推送判定写反」：可推 = 有远端 + 有未推送提交。
      //   ahead>0 → 本地有领先提交，按钮亮；ahead=null → 状态未知（未 fetch/首次推送），
      //   交给后端 ls-remote 精确判定，允许点；ahead=0 → 已同步、没有可推的新提交，灰。
      //   原实现用 `changed === 0`（工作树干净）当可推条件，方向反了：
      //   github push 推的是已提交内容，工作树脏不脏无影响——把「有领先提交但工作树脏」的
      //   仓库拦死（能推的不让推），又把「已同步无新提交」的仓库点亮（不能推的按钮才能点）。
      const canPush = !!r.hasRemote && (r.ahead === null || r.ahead > 0);
      // 语义纠正：stat 只体现「远端有无」与领先关系。
      // 修复「文案写死」：ahead===null 此前一律显示「远端状态未知」，
      //   但后端 null 有**两种完全不同的成因**，必须分开措辞（否则远端明明探到了还说未知）：
      //     ① liveSkipped=true —— 真的没探测（超预算/SSH 熔断/远端不可达），此时才叫未知；
      //     ② liveSkipped 非真 —— 已探到远端（remoteHead 有值），只是本地缺该提交对象
      //        算不出领先/落后（缓存过期/未 fetch），此时应说「已连通，待 fetch 后比较」。
      const remoteKnown = !!r.remoteHead;                       // 远端 HEAD 已真实取到
      const skipped = r.liveSkipped === true;                   // 本轮未探测
      let stat;
      if (!r.hasRemote) stat = '无远端';
      else if (r.ahead === null) {
        stat = skipped
          ? '未探测远端'                                       // 真未知：可点「补查」或 push 时核对
          : (remoteKnown ? '远端 ' + r.remoteHead + ' · 待 fetch 比较' : '远端已连通 · 待比较');
      } else if (r.ahead > 0) stat = '领先 ' + r.ahead;
      else if (r.behind > 0) stat = '落后 ' + r.behind;
      else stat = '同步';
      // 联动仓库索引：本地无 remote/上游时也能显示它的 GitHub 归属
      const idx = r.indexed;
      const idxTag = idx ? ' · 🔗 索引 ' + (idx.owner ? idx.owner + '/' + idx.repo : idx.repo) + '(' + idx.visibility + ')' : '';
      // 云端扫描写索引后透传的云端状态（默认分支 / 云端最后推送时间 / 纯云端标记）
      const cloudAt = r.cloudPushedAt ? ' · 云端更新 ' + String(r.cloudPushedAt).slice(0, 10) : '';
      const cloudTag = (r.defaultBranch ? ' · 默认分支 ' + r.defaultBranch : '') + cloudAt + (r.cloudOnly ? ' · 仅云端' : '');
      // 本地/云端 HEAD 与提交时间并排（后端 liveRemoteHead 真源补 remoteHead/remoteHeadAt）
      const localTime = r.localHeadAt ? new Date(r.localHeadAt).toLocaleString('zh-CN', { hour12: false }) : '';
      const remoteTime = r.remoteHeadAt ? new Date(r.remoteHeadAt).toLocaleString('zh-CN', { hour12: false }) : '';
      const headsStr = (r.localHead ? '本地 ' + r.localHead + (localTime ? ' ' + localTime : '') : '')
        + (r.remoteHead ? ' · 云端 ' + r.remoteHead + (remoteTime ? ' ' + remoteTime : '') : '');
      return jsx.jsxs('div', {
        className: 'dshgp_reprow',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_reprowinfo',
            children: [
              jsx.jsx('span', { className: 'dshgp_reprowpath', title: r.path, children: String(r.path).split('/').pop() || r.path }),
              jsx.jsx('span', { className: 'dshgp_reprowmeta', children: ['分支 ' + r.branch + ' · ' + stat + idxTag + cloudTag + (r.changed > 0 ? ' · 未提交 ' + r.changed : '')] }),
              jsx.jsx('span', { className: 'dshgp_reprowmeta' + (r.synced ? ' dshgp_synced' : ''), children: headsStr || (r.lastCommit ? r.lastCommit : '') }),
            ],
          }),
          jsx.jsxs('div', {
            className: 'dshgp_pushcol',
            children: [
              // commit 按钮与 push 并排——本地提交（复用提交推送的本地提交审计，
              //   精简报拦截/警告）；有未提交改动才可点；push 保持只负责推送。
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                disabled: busy || !(r.changed > 0),
                onClick: () => props.onCommit(r.path),
                children: busy === 'commit:' + r.path ? '提交中…' : 'commit',
              }),
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                disabled: !canPush || busy,
                onClick: () => props.onPush(r.path),
                children: busy === dshgp_BUSY_PUSH + r.path ? '推送中…' : 'push',
              }),
              (s.repoFeedback && s.repoFeedback[r.path])
                ? jsx.jsx('span', { className: s.repoFeedback[r.path].ok ? 'dshgp_fb dshgp_fbok' : 'dshgp_fb dshgp_fbfail', children: s.repoFeedback[r.path].msg })
                : null,
            ],
          }),
        ],
      });
    }

    /** 本地面板：默认扫描工作区目录，可手动指定路径（📂 选择器）；仓库领先 + 无未提交改动可手动 push。 */
    function dshgp_RepoLocalPane(props) {
      const s = props.state;
      // key 用 path，空 path 时回退 name（索引里云端-only 条目 path 为空，纯 path 作 key 会
      //   多条撞同一空 key → React「two children with the same key」警告）
      const rows = (s.localRepos || []).map((r) => jsx.jsx(dshgp_RepoLocalRow, { key: r.path || `name:${r.name}`, repo: r, state: s, onPush: props.pushLocalRepo, onCommit: props.commitLocalRepo }));
      return jsx.jsxs('div', {
        className: 'dshgp_repanepane',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_repobar',
            children: [
              jsx.jsx('input', {
                id: 'dshgp-local-path',
                type: 'text',
                className: 'dshgp_pickinput',
                placeholder: '扫描路径（默认 DSH 家根）',
                defaultValue: dshgp_localGet('dshgp-scan-path'),
              }),
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                // 扫描中禁用，不可重复点击（后台独立进程扫描链路）
                disabled: s.localLoading || s.localScanning,
                onClick: () => {
                  const el = document.getElementById('dshgp-local-path');
                  // 手动「扫描」= **独立进程后台离线重建 + 逐条追加**：
                  //   扫描进程每登记一个仓库就写进度文件 → 前端只追加新增（不全量重读）。
                  props.startScan(el ? el.value : '');
                },
                children: (s.localLoading || s.localScanning) ? '扫描中…' : '扫描',
              }),
            ],
          }),
          // 列表读取的「状态」单独表达（读取中/失败可重试/过期同步中）：
          //   旧实现把失败文案塞进 localMsg，还顺手把列表清空 —— 于是"读失败"看起来像"你没有仓库"。
          jsx.jsx(dshgp_ResourceNotice, {
            info: (s.uiStatus && s.uiStatus.repos) || { state: 'idle', error: '' },
            what: '本地仓库列表',
            onRetry: props.retryResource ? () => props.retryResource('repos') : null,
          }),
          jsx.jsx('p', { className: 'dshgp_repomsg', children: s.localMsg || '扫描目录下的 git 仓库；仓库「领先远端（有未推送提交）」时可手动 push（工作树未提交改动不影响 push，推的是已提交内容）' }),
          rows.length ? jsx.jsxs('div', { className: 'dshgp_replist', children: rows }) : null,
        ],
      });
    }

    /** 云端面板单行：仓库名 + 私有/公开/分支/更新时间 + clone 按钮 + 可见性切换（1.5.4，独立弹窗二次确认）。 */
    function dshgp_RepoCloudRow(props) {
      const r = props.repo;
      const s = props.state;
      // 忙标记前缀与后端约定一致（`<kind>:<repoPath>`）：提取为命名常量，避免同一裸字面量重复。
      const BUSY_CLONE = dshgp_BUSY_CLONE; // 同上：指向单一出处
      const BUSY_VIS = dshgp_BUSY_VIS;
      const busy = s.repoBusy === BUSY_CLONE + r.fullName;
      const visBusy = s.repoBusy === BUSY_VIS + r.fullName;
      const target = r.private ? 'public' : 'private';
      // 云端仓库标记本地是否已有（后端 repos-cloud 附 localExists/localPath）
      const localTag = r.localExists
        ? jsx.jsx('span', { className: 'dshgp_pill dshgp_pill_on', children: '本地已有' })
        : null;
      return jsx.jsxs('div', {
        className: 'dshgp_reprow',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_reprowinfo',
            children: [
              jsx.jsx('span', { className: 'dshgp_reprowpath', children: r.fullName }),
              jsx.jsx('span', { className: 'dshgp_reprowmeta', children: [(r.private ? '🔒 私有' : '🌐 公开') + ' · ' + (r.defaultBranch || '') + (r.pushedAt ? ' · 更新 ' + r.pushedAt.slice(0, 10) : '')] }),
              localTag,
            ],
          }),
          jsx.jsxs('div', {
            className: 'dshgp_pushcol',
            children: [
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                disabled: busy,
                onClick: () => props.onClone(r.fullName),
                children: busy ? '克隆中…' : 'clone',
              }),
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                disabled: visBusy,
                // 二次确认改为**独立弹窗**（Controller.visConfirm + 全局确认面板），
                //   不再行内展开确认条——点击只弹窗，确认动作全在弹窗里完成。
                onClick: () => props.requestVisSwitch(r.fullName, target),
                children: visBusy ? '切换中…' : (r.private ? '切公开' : '切私有'),
              }),
            ],
          }),
        ],
      });
    }

    /**
     * 可见性切换独立确认弹窗（1.5.4 改版：行内确认条 → 独立面板弹出）。
     * 复用 browse modal 的 fixed mask/dialog 风格；确认才调后端，取消/点遮罩关闭。
     */
    function dshgp_VisConfirmDialog(props) {
      const p = props.p || {};
      const fullName = p.fullName || '';
      const target = p.target === 'public' ? '公开' : (p.target === 'private' ? '私有' : '');
      const cur = p.cur === 'public' ? '公开' : (p.cur === 'private' ? '私有' : '');
      const busy = props.busy === true;
      return jsx.jsxs('div', {
        className: 'dshgp_browsemask',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_browsedialog',
            children: [
              jsx.jsxs('div', { className: 'dshgp_browsehead', children: [
                jsx.jsx('span', { className: 'dshgp_browsetitle', children: '切换仓库可见性' }),
                jsx.jsx('button', { type: 'button', className: 'dshgp_browseclose', disabled: busy, onClick: props.onCancel, children: '✕' }),
              ] }),
              jsx.jsx('p', { className: 'dshgp_previewtitle', children: '确认将 ' + fullName + ' 从「' + cur + '」改为「' + target + '」？' }),
              p.target === 'public'
                ? jsx.jsx('p', { className: 'dshgp_viswarn', children: '⚠ 公开后仓库对全网可见，若含 token/密钥/隐私将直接暴露——先确认无敏感信息。' })
                : jsx.jsx('p', { className: 'dshgp_repohint', children: '改为私有后，仅你（及已授予的协作者）可访问。' }),
              jsx.jsxs('div', { className: 'dshgp_previewbtns', children: [
                jsx.jsx('button', { className: 'dshgp_btn', disabled: busy, onClick: props.onConfirm, children: busy ? '切换中…' : '确认切换' }),
                jsx.jsx('button', { className: 'dshgp_btn dshgp_btnghost', disabled: busy, onClick: props.onCancel, children: '取消' }),
              ] }),
            ],
          }),
        ],
      });
    }

    /** 云端面板：账号名下所有 GitHub 仓库（token 拉取），clone 时弹目录选择器选目标目录。 */
    function dshgp_RepoCloudPane(props) {
      const s = props.state;
      const rows = (s.cloudRepos || []).map((r) => jsx.jsx(dshgp_RepoCloudRow, { key: r.fullName, repo: r, state: s, onClone: props.cloneFlow, requestVisSwitch: props.requestVisSwitch })); // bugfix：传参名写错（visSwitch→requestVisSwitch），父 props 无 visSwitch，按钮点击 = undefined() 没反应
      return jsx.jsxs('div', {
        className: 'dshgp_repanepane',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_repobar',
            children: [
              jsx.jsx('span', { className: 'dshgp_repohint', children: '账号名下仓库（按最近更新）' }),
              jsx.jsx('button', {
                type: 'button',
                className: 'dshgp_keybtn',
                disabled: s.cloudLoading,
                onClick: () => props.loadCloudRepos(),
                children: s.cloudLoading ? '加载中…' : '加载仓库列表',
              }),
            ],
          }),
          jsx.jsx('p', { className: 'dshgp_repomsg', children: s.cloudMsg || '点仓库行的 clone，弹出目录选择器选定目标目录后克隆' }),
          // clone 相关设置：跟随 clone 入口（属账号/云端职责）。不放进「审计」选项卡——
          //   那里只保留 maxScanFiles 一项可配（该不变量由 test-sidebar-state 守住）。
          jsx.jsxs('div', { className: 'dshgp_clonecfg', children: [
            jsx.jsxs('label', { className: 'dshgp_label', htmlFor: 'dshgp-maxclone', children: [
              '单文件上限(MB)',
              jsx.jsx('input', { id: 'dshgp-maxclone', type: 'number', min: 0, className: 'dshgp_input dshgp_inputsm', value: s.maxCloneFileMB, onChange: (ev) => props.setAdvanced('maxCloneFileMB', ev.target.value) }),
            ] }),
            jsx.jsxs('label', { className: 'dshgp_label', htmlFor: 'dshgp-cloneconc', children: [
              '并发数',
              jsx.jsx('input', { id: 'dshgp-cloneconc', type: 'number', min: 1, max: 16, className: 'dshgp_input dshgp_inputsm', value: s.cloneConcurrency, onChange: (ev) => props.setAdvanced('cloneConcurrency', ev.target.value) }),
            ] }),
          ] }),
          // clone 进度条：上百 MB 的仓库下载要几分钟，没有进度会被当成卡死。
          //   百分比按字节算（大文件占绝对多数耗时），并显示停滞时长。
          s.cloneProgress ? dshgp_CloneProgress({ p: s.cloneProgress }) : null,
          // clone 预览：先告知「会下载什么、会跳过什么」，确认再开始
          // 修：原先这里用 this.cloneConfirmed / this.publish，但本组件是普通函数
          //   `dshgp_RepoCloudPane(props)`，函数体内**没有 this**（全文件仅本行误用），
          //   ESM 严格模式下 this 为 undefined → 点击直接抛 TypeError → 按钮「点了没反应」。
          //   动作一律走 props（与同文件其余按钮一致）。
          s.clonePreview ? dshgp_ClonePreview({ p: s.clonePreview, history: s.cloneHistory, onHistoryToggle: (v) => { props.setCloneHistory(v); }, onRestart: () => { void props.cloneConfirmed(true); }, onConfirm: () => { void props.cloneConfirmed(); }, onCancel: () => { props.cancelPreview(); } }) : null,
          // 1.5.4 可见性切换独立确认面板（fixed mask + dialog）：确认才调后端
          s.visConfirm ? dshgp_VisConfirmDialog({
            p: s.visConfirm,
            busy: s.repoBusy === dshgp_BUSY_VIS + s.visConfirm.fullName,
            onConfirm: () => { void props.confirmVisSwitch(); },
            onCancel: () => { props.cancelVisSwitch(); },
          }) : null,
          rows.length ? jsx.jsxs('div', { className: 'dshgp_replist', children: rows }) : null,
        ],
      });
    }

    /* ─────────────── clone 进度条 / 预览确认（大仓库人机交互） ─────────────── */

    /**
     * clone 进度条。
     *
     * 上百 MB 的仓库要下几分钟，而前端 fetch 曾固定 30s 超时（用户实测 signal timed out）。
     * 现在由后端记录进度、前端轮询显示；**判失败不靠绝对超时，而看进度是否停滞**——
     * 单个 30MB 文件传得慢但进度在涨，不该被判死。
     */
    function dshgp_CloneProgress(props) {
      const p = props.p || {};
      const mb = (n) => (n / 1024 / 1024).toFixed(1);
      // 停滞超过 45s 才提示「可能卡住」；只提示，不自动中断（是否中断由人工判断）
      const stalled = (p.stalledMs || 0) > 45_000;
      const phaseText = p.phase === 'done' ? '收尾中' : '下载中';
      return jsx.jsxs('div', { className: 'dshgp_cloneprog', children: [
        jsx.jsxs('div', { className: 'dshgp_cloneproghead', children: [
          jsx.jsx('span', { children: phaseText + ' ' + (p.done || 0) + '/' + (p.totalFiles || 0) + ' 个文件' }),
          jsx.jsx('span', { children: mb(p.transferred || 0) + ' / ' + mb(p.totalBytes || 0) + ' MB（' + (p.percent || 0) + '%）' }),
        ] }),
        jsx.jsx('div', { className: 'dshgp_progbar', children:
          jsx.jsx('div', { className: 'dshgp_progfill', style: { width: (p.percent || 0) + '%' } }),
        }),
        stalled ? jsx.jsx('p', { className: 'dshgp_cloneprogwarn', children: '⚠ 已 ' + Math.round((p.stalledMs || 0) / 1000) + ' 秒无新数据，可能网络受限（可继续等待，或取消后重试）' }) : null,
        (p.failed || 0) > 0 ? jsx.jsx('p', { className: 'dshgp_cloneprogwarn', children: '⚠ 已有 ' + p.failed + ' 个文件下载失败' }) : null,
      ] });
    }

    /**
     * clone 预览确认框：列出将下载 / 将跳过的文件，点「开始克隆」后才真正下载。
     *
     * 为什么必须先预览：体积守卫会**主动跳过**超大文件，若不提前告知，用户会以为
     * 克隆完整，直到使用时才发现缺文件（"悄悄少东西"最难排查）。
     */
    function dshgp_ClonePreview(props) {
      const p = props.p || {};
      const mb = (n) => (n / 1024 / 1024).toFixed(1);
      const skipped = p.skipped || [];
      return jsx.jsxs('div', { className: 'dshgp_clonepreview', children: [
        jsx.jsx('p', { className: 'dshgp_previewtitle', children: '将克隆 ' + p.repo + '（分支 ' + p.branch + '）' }),
        jsx.jsxs('ul', { className: 'dshgp_previewlist', children: [
          jsx.jsx('li', { children: '下载 ' + p.downloadCount + ' 个文件，约 ' + mb(p.downloadBytes) + ' MB' }),
          p.skippedCount > 0
            ? jsx.jsx('li', { className: 'dshgp_previewskip', children: '跳过 ' + p.skippedCount + ' 个文件（单个超过 ' + p.maxFileMB + ' MB），约 ' + mb(p.skippedBytes) + ' MB' })
            : null,
        ] }),
        // 跳过清单如实列出：让用户自行判断这些文件是否真的不需要
        skipped.length ? jsx.jsxs('div', { className: 'dshgp_previewskipbox', children: [
          jsx.jsx('p', { children: '以下文件不会下载（可在设置里调大「单文件上限」）：' }),
          jsx.jsx('ul', { children: skipped.slice(0, 8).map((x) => jsx.jsx('li', { children: x.path + '（' + mb(x.size) + ' MB）' }, x.path)) }),
          skipped.length > 8 ? jsx.jsx('p', { children: '…等共 ' + skipped.length + ' 个' }) : null,
        ] }) : null,
        // 全被跳过时强提示：否则用户会得到一个空目录
        p.empty ? jsx.jsx('p', { className: 'dshgp_cloneprogwarn', children: '⚠ 所有文件都超过上限，将得到一个空仓库。请先调大「单文件上限」或设为 0 关闭限制' }) : null,
        // 真实历史模式（可选，默认不勾）：勾选后由后端用 git fetch 取回**原始对象**，
        //   克隆结果与远端 HEAD 逐字节一致（可推回远端、可 git log 读演进）；
        //   不勾则走整树快照（与远端无祖先、不能推回）。两种模式的差别对用户是可见后果，故明写在选项上。
        //   回调做存在性保护：父组件尚未接线时勾选不会抛错（避免半接线状态炸掉整个预览框）。
        jsx.jsxs('label', { className: 'dshgp_previewopt', children: [
          jsx.jsx('input', {
            type: 'checkbox',
            // 与后端默认保持一致：**不勾也带历史**（后端默认开）。显式取消勾选才会退回整树快照。
            //   这样即使父组件尚未接线，界面语义也与真实行为一致（不会出现「看着没勾、其实带历史」）。
            checked: props.history !== false,
            onChange: (e) => { if (typeof props.onHistoryToggle === 'function') props.onHistoryToggle(!!e.target.checked); },
          }),
          jsx.jsx('span', { children: '带真实历史（可推回远端；文件按提交逐个下载，较慢）' }),
        ] }),
        // 目标目录已存在且不完整时，明确告知「默认续传」并给出「重来」
        //   （重来 = 只清 .dsh-parts 分片、不动已下文件与用户内容；后端 restart 语义已验证）
        p.partial ? jsx.jsx('p', { className: 'dshgp_previewpartial', children: '检测到上次未完成的克隆（已下载的文件保留）——默认可直接续传；若要丢弃断点重下，点「重来」。' }) : null,
        jsx.jsxs('div', { className: 'dshgp_previewbtns', children: [
          jsx.jsx('button', { className: 'dshgp_btn', onClick: props.onConfirm, children: '开始克隆' }),
          p.partial ? jsx.jsx('button', { className: 'dshgp_btn dshgp_btnghost', onClick: () => { if (typeof props.onRestart === 'function') props.onRestart(); }, children: '重来' }) : null,
          jsx.jsx('button', { className: 'dshgp_btn dshgp_btnghost', onClick: props.onCancel, children: '取消' }),
        ] }),
      ] });
    }
// dsh-skip-func-length: NPM 子页为自包含组件（自有 useState/useEffect，不依赖 controller），拆分会改动 hook 顺序与状态归属，风险高于收益
    /* ─── 第 9/14 片 · NPM 面板（账号卡 + 装包表单 + 已装列表 + npm 凭据字段） ───────────────────
     * 设计取舍：完全自包含（自己 useState/useEffect + 直接走 HTTP），不碰 40-controller（884 行）与 41-actions，
     *   把 Step 4 的改动面压到最小；数据源：/npm-account、/npm-packages、/npm-install、/settings-set、/status。
     * 安全默认与后端一致：`ignore-scripts` 默认勾选（不执行 postinstall）、默认非全局、**安装需二次确认**。
     * 复用既有 CSS 类（dshgp_block/field/label/input/hint/btn/suptab），不新增样式。
     */

    /** npm 账号卡（与 GitHub 账号卡**同款**：渐变面板 + 图标块 + 状态徽标 + 勾选明细块 + 底部操作）。 */
    function dshgp_NpmAccountCard(props) {
      const a = props.acct || {};
      // 「还没读 / 读失败」与「读到了、确实没配」必须分开：
      //   旧实现用 configured=false 覆盖了前两种情况，于是从未加载也会断言「未配置 npm token」（假话）。
      const info = props.info || { state: 'idle', error: '' };
      const unread = info.state === 'idle' || info.state === 'loading';
      const errored = info.state === 'error';
      const busy = !!props.busy || unread;
      const okState = !!(a.configured && a.loggedIn);
      const statCls = okState ? 'dshgp_acctstat_ok'
        : (unread || errored || a.configured ? 'dshgp_acctstat_warn' : 'dshgp_acctstat_err');
      const statTxt = okState ? '已连接'
        : (unread ? '读取中' : (errored ? '读取失败' : (a.configured ? '校验未过' : '未配置')));
      const blockCls = okState ? 'dshgp_acctblock2_ok' : (unread || errored ? 'dshgp_acctblock2_loading' : 'dshgp_acctblock2_err');
      const blockBody = unread
        ? '正在读取 npm 登录态…'
        : (errored
          ? 'npm 登录态读取失败（可点下方「刷新」重试；上方提示条有失败原因）'
          : (okState
            ? `✅ 凭据可用\n✅ npm token：${a.user}｜registry ${a.registry || ''}\n✅ 登录态：npm whoami 通过${a.maskedToken ? `（${a.maskedToken}）` : ''}`
            : (a.configured
              ? `⚠️ npm token 已配置但校验未通过\n⚠️ registry：${a.registry || ''}\n⚠️ 原因：${a.error || '未知'}`
              : `⚠️ 未配置 npm token\n⚠️ registry：${a.registry || ''}\n⚠️ 到「设置 → 凭据与密钥」填写 npm token 后可显示登录态`)));
      return jsx.jsxs('div', {
        className: 'dshgp_acctpanel',
        children: [
          jsx.jsxs('div', {
            className: 'dshgp_accthead',
            children: [
              // 图标块复用同一套 .dshgp_acctic（npm 官方 logo 就是 npm 字样，故用文字形式落进图标块）
              jsx.jsx('div', {
                className: 'dshgp_acctic',
                children: jsx.jsx('span', { style: { fontSize: '13px', fontWeight: 700, letterSpacing: '-.5px' }, children: 'npm' }),
              }),
              jsx.jsxs('div', {
                children: [
                  jsx.jsx('p', { className: 'dshgp_accttitle', children: 'NPM 账号' }),
                  jsx.jsx('p', { className: 'dshgp_acctsub', children: 'Token / registry 检测结果 · 保存后点刷新' }),
                ],
              }),
              jsx.jsxs('span', { className: 'dshgp_acctstat ' + statCls, children: [jsx.jsx('span', { className: 'dshgp_acctdot' }), statTxt] }),
            ],
          }),
          jsx.jsx(dshgp_ResourceNotice, {
            info: info,
            what: 'npm 账号状态',
            onRetry: errored && props.onRetry ? props.onRetry : null,
          }),
          jsx.jsx('pre', { className: 'dshgp_acctblock2 ' + blockCls, children: blockBody }),
          jsx.jsxs('div', {
            className: 'dshgp_acctfoot',
            children: [
              jsx.jsx('button', {
                type: 'button', className: 'dshgp_keybtn', disabled: busy,
                onClick: props.onRefresh, children: [dshgp_refreshIcon, busy ? '读取中…' : '刷新'],
              }),
              jsx.jsx('span', { className: 'dshgp_accthint', children: okState ? '凭据有效，可用于安装与发布' : '凭据只存本机配置目录（0600），不回传明文' }),
            ],
          }),
        ],
      });
    }

    /** 装包表单：包名 + 目标目录 + 全局/脚本开关 + 二次确认 + 回执。 */
    function dshgp_NpmInstallForm(props) {
      const st = props.st;
      return jsx.jsxs('div', {
        className: 'dshgp_block',
        children: [
          jsx.jsx('p', { className: 'dshgp_h2', style: { margin: 0 }, children: '安装包' }),
          jsx.jsx('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-npm-names', children: '包名（多个用空格或逗号分隔；支持 @scope/name@版本）' }),
              jsx.jsx('input', {
                id: 'dshgp-npm-names', type: 'text', autoComplete: 'off', spellCheck: false, className: 'dshgp_input',
                placeholder: '如 left-pad 或 @scope/pkg@1.2.3', value: st.names, disabled: st.busy,
                onChange: (ev) => st.setNames(ev.target.value),
              }),
            ],
          }),
          jsx.jsx('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-npm-dir', children: '安装到目录（全局安装时忽略）' }),
              jsx.jsx('input', {
                id: 'dshgp-npm-dir', type: 'text', autoComplete: 'off', spellCheck: false, className: 'dshgp_input',
                placeholder: '默认：当前工作区', value: st.dir, disabled: st.busy,
                onChange: (ev) => st.setDir(ev.target.value),
              }),
            ],
          }),
          jsx.jsxs('div', {
            className: 'dshgp_field',
            style: { display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' },
            children: [
              jsx.jsxs('label', { className: 'dshgp_label', style: { display: 'flex', gap: '6px', alignItems: 'center' }, children: [
                jsx.jsx('input', { type: 'checkbox', checked: st.global, disabled: st.busy, onChange: (ev) => st.setGlobal(ev.target.checked) }),
                jsx.jsx('span', { children: '全局安装（-g，会影响宿主 node 环境）' }),
              ] }),
              jsx.jsxs('label', { className: 'dshgp_label', style: { display: 'flex', gap: '6px', alignItems: 'center' }, children: [
                jsx.jsx('input', { type: 'checkbox', checked: st.ignoreScripts, disabled: st.busy, onChange: (ev) => st.setIgnoreScripts(ev.target.checked) }),
                jsx.jsx('span', { children: '不执行安装脚本（--ignore-scripts，推荐）' }),
              ] }),
            ],
          }),
          jsx.jsxs('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '6px' }, children: [
            jsx.jsx('button', {
              type: 'button', className: 'dshgp_btn', disabled: st.busy || !st.names.trim(),
              onClick: () => st.setConfirming(true), children: st.busy ? '安装中…' : '安装',
            }),
            st.confirming ? jsx.jsx('button', {
              type: 'button', className: 'dshgp_btn', disabled: st.busy, onClick: st.doInstall, children: '确认安装（二次确认）',
            }) : null,
            st.confirming ? jsx.jsx('button', { type: 'button', className: 'dshgp_btn', disabled: st.busy, onClick: () => st.setConfirming(false), children: '取消' }) : null,
          ] }),
          st.confirming ? jsx.jsx('p', { className: 'dshgp_hint', children: '即将执行 npm install' + (st.global ? '（全局）' : '') + '；装包会写入目标目录并在默认关闭脚本的前提下不执行 postinstall。确认后不可撤销。' }) : null,
          st.result ? jsx.jsxs('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsx('label', { className: 'dshgp_label', children: st.result.ok ? '安装成功' : '安装失败' }),
              jsx.jsx('p', { className: 'dshgp_hint', children: (st.result.ok ? '' : (st.result.error || '') + ' ') + (st.result.logPath ? '日志：' + st.result.logPath : '') }),
              st.result.stdout ? jsx.jsx('pre', { className: 'dshgp_hint', style: { whiteSpace: 'pre-wrap', maxHeight: '160px', overflow: 'auto' }, children: st.result.stdout }) : null,
            ],
          }) : null,
        ],
      });
    }

    /** NPM 子页：登录账号名下的包列表（与 GitHub 云端仓库列表**同款行**）+ 手动安装框。 */
    function dshgp_NpmPanel(props) {
      const s = (props && props.state) || {};
      // 数据（账号态 / 已装依赖）一律取自状态工厂（R1：组件不留显示副本）；
      //   这里只保留**纯表单交互状态**（输入框内容、勾选、忙碌标记）。
      const pkgs = s.npmPackages || null;
      const pkgsStatus = (s.uiStatus && s.uiStatus.npmPackages) || { state: 'idle', error: '' };
      const [dir, setDir] = react.useState('');
      const [names, setNames] = react.useState('');
      const [global, setGlobal] = react.useState(false);
      const [ignoreScripts, setIgnoreScripts] = react.useState(true);
      const [confirming, setConfirming] = react.useState(false);
      const [busy, setBusy] = react.useState(false);
      const [result, setResult] = react.useState(null);
      const [err, setErr] = react.useState('');

      /** 读「已装依赖」：交给状态工厂（单飞、有状态、失败不清空），组件只负责触发。 */
      const load = react.useCallback(async (d) => {
        setBusy(true);
        if (props.reloadNpmPackages) props.reloadNpmPackages(d || '');
        setBusy(false);
      }, [props]);
      // 挂载时按需补读（已读过则不重复请求 —— ensureFresh 的语义就在这里）
      react.useEffect(() => {
        if (props.panelRebuilt) props.panelRebuilt();
        if (props.reloadNpmPackages) props.reloadNpmPackages('');
      }, []);

      const doInstall = async () => {
        setBusy(true);
        setResult(null);
        try {
          const body = { names: names.split(/[\s,]+/).filter(Boolean), confirm: true, global, ignoreScripts };
          if (!global && dir.trim()) body.dest = dir.trim();
          // 超时给 320s（服务端安装默认 300s），避免前端先断
          const r = await dshgp_postJson('/api/git-push/npm-install', body, 320000);
          setResult(r || null);
          setConfirming(false);
          await load(dir.trim());
        } catch (e) {
          setResult({ ok: false, error: String((e && e.message) || e) });
        } finally {
          setBusy(false);
        }
      };

      // 服务端返回的目录回填到输入框（数据来自工厂，避免组件自己记一份）
      react.useEffect(() => {
        if (pkgs && pkgs.dir && !dir) setDir(pkgs.dir);
      }, [pkgs]);

      const st = {
        names, setNames, dir, setDir, global, setGlobal, ignoreScripts, setIgnoreScripts,
        confirming, setConfirming, busy, result, doInstall,
      };
      const deps = (pkgs && Array.isArray(pkgs.dependencies)) ? pkgs.dependencies : [];
      return jsx.jsxs('div', {
        className: 'dshgp_section',
        children: [
          // 账号卡在顶部账号区（与 GitHub 卡同位置、滑动切换），这里只列已装依赖；
          //   安装交互走 GitHub 同款四段：行内「安装」→ 选目录/全局 → 进度轮询 → 回执。
          jsx.jsxs('div', {
            className: 'dshgp_block',
            children: [
              jsx.jsx('p', { className: 'dshgp_h2', style: { margin: 0 }, children: '已装依赖（' + (pkgs && pkgs.name ? pkgs.name : '当前目录') + '）' }),
              pkgs && pkgs.hasPackageJson === false
                ? jsx.jsx('p', { className: 'dshgp_hint', children: '该目录没有 package.json —— 安装会在目录下新建依赖树（建议先初始化）。' })
                : null,
              jsx.jsx(dshgp_ResourceNotice, { info: pkgsStatus, what: '已装依赖' }),
              jsx.jsx('p', { className: 'dshgp_hint', children: pkgs
                ? 'node_modules：' + (pkgs.nodeModules ? '已存在' : '不存在') + ' · 依赖 ' + deps.length + ' 个'
                : '依赖清单读取中…' }),
              deps.length
                ? jsx.jsx('div', { className: 'dshgp_field', children: deps.map((d) => jsx.jsx('div', { key: d.name, className: 'dshgp_hint', children: d.name + '  ' + d.range })) })
                : jsx.jsx('p', { className: 'dshgp_hint', children: '（无已装依赖）' }),
            ],
          }),
          jsx.jsxs('div', {
            className: 'dshgp_block',
            children: [
              jsx.jsxs('div', {
                style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' },
                children: [
                  jsx.jsx('p', { className: 'dshgp_h2', style: { margin: 0 }, children: '我的包（' + (s.npmAccountUser
                || ((s.uiStatus && s.uiStatus.npm && ['idle', 'loading'].includes(s.uiStatus.npm.state)) ? '读取中…' : '未登录')) + '）' }),
                  jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', disabled: !!s.npmOwnedLoading, onClick: () => props.refreshNpmOwned(), children: s.npmOwnedLoading ? '读取中…' : '刷新列表' }),
                ],
              }),
              (Array.isArray(s.npmOwned) && s.npmOwned.length)
                ? jsx.jsx('div', {
                    children: s.npmOwned.map((p) => jsx.jsxs('div', {
                      className: 'dshgp_reprow',
                      children: [
                        jsx.jsxs('div', {
                          className: 'dshgp_reprowinfo',
                          children: [
                            jsx.jsx('span', { className: 'dshgp_reprowpath', children: p.name }),
                            jsx.jsx('span', { className: 'dshgp_reprowmeta', children: 'v' + (p.version || '?') + (p.date ? ' · ' + String(p.date).slice(0, 10) : '') }),
                          ],
                        }),
                        jsx.jsxs('div', {
                          className: 'dshgp_pushcol',
                          children: [
                            jsx.jsx('button', {
                              type: 'button', className: 'dshgp_keybtn',
                              disabled: !!s.npmInstallBusy,
                              onClick: () => props.openInstallFlow(p.name),
                              children: s.npmInstallBusy === p.name ? '安装中…' : '安装',
                            }),
                          ],
                        }),
                      ],
                    })),
                  })
                : jsx.jsx('p', { className: 'dshgp_hint', children: s.npmOwnedError || '（没有取到包：先在上方账号卡点「刷新」完成登录校验）' }),
            ],
          }),
          // 选择段（照抄 GitHub 可见性切换的遮罩对话框）：选择目录 / 全局安装 / 取消
          s.npmInstallDialog ? jsx.jsx('div', {
            className: 'dshgp_browsemask',
            children: [jsx.jsxs('div', {
              className: 'dshgp_browsedialog',
              children: [
                jsx.jsx('div', { className: 'dshgp_browsehead', children: jsx.jsx('span', { className: 'dshgp_browsetitle', children: '安装 ' + (s.npmInstallDialog.name || '') }) }),
                jsx.jsxs('div', {
                  className: 'dshgp_field',
                  children: [
                    jsx.jsx('p', { className: 'dshgp_hint', children: '选择安装位置：装到某个目录（弹目录选择器），或全局安装（-g，会影响宿主 node 环境）。默认不执行安装脚本（--ignore-scripts）。' }),
                    jsx.jsxs('div', {
                      style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' },
                      children: [
                        jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', onClick: () => props.chooseInstallDir(), children: '选择目录…' }),
                        jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', onClick: () => props.confirmInstallGlobal(), children: '全局安装' }),
                        jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', onClick: () => props.cancelInstallDialog(), children: '取消' }),
                      ],
                    }),
                  ],
                }),
              ],
            })],
          }) : null,
          // 进度段（照抄 clone 进度框样式）：运行中实时显示 npm 输出尾部
          (s.npmInstallProgress && s.npmInstallProgress.state) ? jsx.jsxs('div', {
            className: 'dshgp_cloneprog',
            children: [
              jsx.jsxs('div', {
                className: 'dshgp_cloneproghead',
                children: [
                  jsx.jsx('span', { children: '安装 ' + (s.npmInstallProgress.name || '') + ' · ' + s.npmInstallProgress.state }),
                  jsx.jsx('span', { children: Math.round((s.npmInstallProgress.elapsedMs || 0) / 1000) + 's' }),
                ],
              }),
              jsx.jsx('pre', {
                className: 'dshgp_hint',
                style: { whiteSpace: 'pre-wrap', maxHeight: '160px', overflow: 'auto' },
                children: (s.npmInstallProgress.lines || []).slice(-12).join('\n') || '（等待 npm 输出…）',
              }),
            ],
          }) : null,
          err ? jsx.jsx('p', { className: 'dshgp_hint', children: '读取失败：' + err }) : null,
        ],
      });
    }

    /**
     * 顶部账号区：**GitHub 账号 ↔ NPM 账号 滑动切换**（同位置、同款卡片、同一套「离线读 + 在线校验」语义）。
     * 两个卡片都不感知数据来源：GitHub 卡读 props.state.account*，NPM 卡读 props.state.npmAccount*（映射后传入）。
     */
    function dshgp_AccountSwitcher(props) {
      const s = props.state || {};
      const [which, setWhich] = react.useState('github');
      const seg = [{ id: 'github', label: 'GitHub' }, { id: 'npm', label: 'NPM' }];
      const block = String(s.npmAccountBlock || '');
      const npmAcct = {
        // 直接采用后端返回的 configured 布尔（**不再从块文案反推**：旧后端不返回 block 时会误判「未配置」）
        configured: !!s.npmConfigured,
        loggedIn: !!s.npmAccountLoggedIn,
        user: s.npmAccountUser || '',
        registry: '',
        maskedToken: '',
        block,
        error: '',
      };
      const npmInfo = (s.uiStatus && s.uiStatus.npm) || { state: 'idle', error: '' };
      return jsx.jsxs('div', {
        children: [
          jsx.jsx('div', {
            className: 'dshgp_suptabs',
            children: seg.map((t) => jsx.jsxs('button', {
              key: t.id,
              type: 'button',
              className: which === t.id ? 'dshgp_suptab dshgp_suptabOn' : 'dshgp_suptab',
              onClick: () => setWhich(t.id),
              children: [t.label],
            })),
          }),
          jsx.jsx('div', {
            className: 'dshgp_supview',
            key: which,
            children: [
              which === 'github'
                ? jsx.jsx(dshgp_AccountCard, props)
                : jsx.jsx(dshgp_NpmAccountCard, {
                  acct: npmAcct, busy: !!s.npmAccountLoading, info: npmInfo,
                  onRefresh: props.recheckNpmAccount,
                  onRetry: () => { if (props.retryResource) props.retryResource('npm'); },
                }),
            ],
          }),
        ],
      });
    }

    /** 设置页「npm token / registry」字段（自包含：直接 POST /settings-set，不依赖设置快照）。 */
    function dshgp_NpmCredFields() {
      const [token, setToken] = react.useState('');
      const [registry, setRegistry] = react.useState('');
      const [msg, setMsg] = react.useState('');
      const [saving, setSaving] = react.useState(false);
      react.useEffect(() => {
        dshgp_getJson('/api/git-push/status').then((s) => {
          const c = (s && s.config) || {};
          setRegistry(c.npmRegistry || '');
          setMsg(c.npmConfigured ? '已配置（明文不回传，可覆盖填写）' : '');
        }).catch(() => { /* status 读失败不阻塞设置页 */ });
      }, []);
      const save = async () => {
        setSaving(true);
        try {
          if (registry.trim()) await dshgp_postJson('/api/git-push/settings-set', { key: 'npmRegistry', value: registry.trim() });
          if (!token.trim()) {
            setMsg(registry.trim() ? 'registry 已保存' : '没有要保存的内容');
          } else {
            const r = await dshgp_postJson('/api/git-push/settings-set', { key: 'npmToken', value: token.trim() });
            if (r && r.ok === false) setMsg('保存失败：' + (r.error || '未知错误'));
            else { setToken(''); setMsg('npm token 已保存（明文不回传）'); }
          }
        } catch (e) {
          setMsg('保存失败：' + String((e && e.message) || e));
        } finally {
          setSaving(false);
        }
      };
      return jsx.jsxs('div', {
        className: 'dshgp_field',
        children: [
          jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-npm-token', children: ['npm token', msg ? jsx.jsx('span', { className: 'dshgp_configured', children: msg }) : null] }),
          jsx.jsx('input', {
            id: 'dshgp-npm-token', type: 'text', autoComplete: 'off', spellCheck: false, className: 'dshgp_input',
            placeholder: 'npm_… （自建 registry 的 token 亦可）', value: token, disabled: saving,
            onChange: (ev) => setToken(ev.target.value),
          }),
          jsx.jsx('input', {
            id: 'dshgp-npm-registry', type: 'text', autoComplete: 'off', spellCheck: false, className: 'dshgp_input',
            placeholder: 'registry（默认 https://registry.npmjs.org/）', value: registry, disabled: saving,
            onChange: (ev) => setRegistry(ev.target.value),
          }),
          jsx.jsxs('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }, children: [
            jsx.jsx('button', { type: 'button', className: 'dshgp_btn', disabled: saving, onClick: save, children: saving ? '保存中…' : '保存 npm 凭据' }),
          ] }),
          jsx.jsx('p', { className: 'dshgp_hint', children: 'token 与 GitHub token 存同一份 config.json（0600，原子写入互不覆盖），接口不回传明文；调用 npm 时才物化成独立 npmrc。' }),
        ],
      });
    }

    /* ─── 第 10/14 片 · 设置 Tab（SettingsTab） ─────────────────── */
    function dshgp_CredentialBlock(props) {
      const s = props.state;
      return jsx.jsxs('div', {
        className: 'dshgp_block',
        children: [
          // 保存按钮放「凭据与密钥」标题后面（右侧）；放弃按钮已删
          jsx.jsxs('div', {
            style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' },
            children: [
              jsx.jsx('p', { className: 'dshgp_h2', style: { margin: 0 }, children: '凭据与密钥' }),
              jsx.jsx('button', { type: 'button', className: 'dshgp_btn', disabled: !s.dirty || s.saving, onClick: props.save, children: s.saving ? '保存中…' : '保存' }),
            ],
          }),
          jsx.jsx('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsxs('label', { className: 'dshgp_label', htmlFor: 'dshgp-token', children: ['GitHub token', s.tokenConfigured ? jsx.jsx('span', { className: 'dshgp_configured', children: '已填写' }) : null] }),
              jsx.jsx('input', {
                // token 编辑框改为**普通编辑框**（原 type=password 掩码显示，
                //   粘贴长 token 时无法核对是否粘全/粘对；改为可见后可直接比对）。
                //   明文仍只在输入态存在：保存后落 config.json（0600），接口不回传明文。
                id: 'dshgp-token', type: 'text', autoComplete: 'off', className: 'dshgp_input',
                placeholder: 'ghp_… 或 github_pat_…', spellCheck: false,
                value: s.text, disabled: !s.writable || s.saving,
                onChange: (ev) => props.edit(ev.target.value),
              }),
              jsx.jsx('p', { className: 'dshgp_hint', children: 'ghp_ / github_pat_ 开头。保存后写入插件配置目录的 config.json（0600），不回传明文、不在设置页留存。' }),
            ],
          }),
          jsx.jsx('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsxs('label', { className: 'dshgp_label', htmlFor: 'dshgp-ssh', children: ['SSH 公钥', s.sshConfigured ? jsx.jsx('span', { className: 'dshgp_configured', children: '已填写' }) : null] }),
              jsx.jsx('textarea', {
                id: 'dshgp-ssh', className: 'dshgp_textarea', rows: 3,
                value: s.sshPub, disabled: !s.writable || s.saving,
                onChange: (ev) => props.editSsh(ev.target.value),
              }),
              jsx.jsx('p', { className: 'dshgp_hint', children: 'ssh-ed25519 / ssh-rsa 整行。保存后写入 config.json（与 token 同份配置，互不覆盖），不回传明文。' }),
            ],
          }),
          // npm 凭据（token / registry）：自包含字段，直接 POST /settings-set，不依赖设置快照
          jsx.jsx(dshgp_NpmCredFields, {}),
          // 邮箱 + 一键生成同一行（编辑框宽度减少，按钮放编辑框后面）
          jsx.jsxs('div', {
            className: 'dshgp_field',
            children: [
              jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-email', children: 'SSH 邮箱（一键生成用）' }),
              jsx.jsxs('div', {
                style: { display: 'flex', alignItems: 'center', gap: '8px' },
                children: [
                  jsx.jsx('input', {
                    id: 'dshgp-email', type: 'text', autoComplete: 'off', className: 'dshgp_input',
                    style: { flex: '1 1 40%', maxWidth: '200px', minWidth: '120px' },
                    value: s.sshEmail, disabled: s.genKeying,
                    onChange: (ev) => props.editEmail(ev.target.value),
                  }),
                  jsx.jsx('button', { type: 'button', className: 'dshgp_btn dshgp_btnPrimary', disabled: s.genKeying || !s.sshEmail.trim(), onClick: props.genKey, children: s.genKeying ? '生成中…' : '一键生成并复制' }),
                ],
              }),
            ],
          }),
          s.failed ? jsx.jsx('p', { className: 'dshgp_error', children: '保存失败：请检查格式后重试。' }) : null,
          s.savedMsg ? jsx.jsx('p', { className: 'dshgp_saved', children: s.savedMsg }) : null,
          s.genKeyError ? jsx.jsx('p', { className: 'dshgp_error', children: s.genKeyError }) : null,
        ],
      });
    }

 /** 推送与默认值区块（收敛：只保留推送通道；默认扫描路径复用本地仓库列表选择路径）。 */
    function dshgp_PushDefaultsBlock(props) {
      const s = props.state;
      return jsx.jsxs('div', {
        className: 'dshgp_block',
        children: [
          jsx.jsx('p', { className: 'dshgp_h2', children: '推送与默认值' }),
          // 提交前预处理总开关：本插件唯一的门禁开关。
          //   具体审什么（扫描范围/权重/规则包）归预处理实现自己的配置，这里不放那些项。
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-precommit', children: '提交前预处理' }),
            jsx.jsx('input', {
              id: 'dshgp-precommit', type: 'checkbox', className: 'dshgp_check',
              checked: !!s.preCommitEnabled, onChange: (ev) => props.setAdvanced('preCommitEnabled', ev.target.checked),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: '开启后提交前调用预处理实现做检查（默认关）。检查范围、规则包与权重属于预处理实现自己的配置，在本页不做设置。' }),
          ] }),
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-pushmethod', children: '推送通道' }),
            // 下拉标签带括号注释（选项 value 仍是 ssh/api/auto，不改值——
            //   兼容 config.json 已保存的 pushMethod；对外显示用「token」称 api 通道）。
            jsx.jsx('select', {
              id: 'dshgp-pushmethod', className: 'dshgp_input dshgp_inputInline',
              value: s.pushMethod, onChange: (ev) => props.setAdvanced('pushMethod', ev.target.value),
              children: [
                { value: 'ssh', label: 'ssh（默认）' },
                { value: 'api', label: 'token' },
                { value: 'auto', label: 'auto（先 ssh 再 token）' },
              ].map((o) => jsx.jsx('option', { key: o.value, value: o.value, children: o.label })),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: 'ssh = 只走 SSH 私钥（默认）；token = 先走 Git Data API（用 token 推），失败回落 SSH；auto = 先 ssh、失败再回落 token。远端分叉时不静默回落，如实报错。' }),
          ] }),
          // 推送门禁（类似会话指挥家写操作拦截）——开启后 AI 推送必须
          //   先取得显式放行（带 pushConfirmed:true 重推），否则推送步骤被拦截。
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-pushgate', children: '推送门禁' }),
            jsx.jsx('input', {
              id: 'dshgp-pushgate', type: 'checkbox', className: 'dshgp_check',
              checked: !!s.pushGate, onChange: (ev) => props.setAdvanced('pushGate', ev.target.checked),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: '开启后：commit 可正常提交，但 push 前必须显式传 pushConfirmed:true 放行——未放行的推送被拦截并提示「推送门禁已开启，需确认后重试」。用于防止未经放行直接推远端。' }),
          ] }),
          // 任务完成自动推送（内置自 dsh-task-completion）：开关 + 自定义触发文本 + 范围。
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-autopush', children: '自动推送(✅任务完成)' }),
            jsx.jsx('input', {
              id: 'dshgp-autopush', type: 'checkbox', className: 'dshgp_check',
              checked: !!s.autoPushEnabled, onChange: (ev) => props.setAdvanced('autoPushEnabled', ev.target.checked),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: '开启后：AI 回复含指定完成文案（默认「✅任务完成」，可自定义）自动 commit+push——复用审计门禁（blocker 拦截、requirements 核对、pushGate 放行），不裸提交；默认关。' }),
          ] }),
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-autopush-trigger', children: '自动推送触发文本' }),
            jsx.jsx('input', {
              id: 'dshgp-autopush-trigger', type: 'text', className: 'dshgp_input',
              value: s.autoPushTriggerText ?? '✅任务完成', onChange: (ev) => props.setAdvanced('autoPushTriggerText', ev.target.value),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: '检测「任务完成」的文本/正则（默认「✅任务完成」），可写成 ✅(任务完成|已解答) 等' }),
          ] }),
          jsx.jsxs('div', { className: 'dshgp_field', children: [
            jsx.jsx('label', { className: 'dshgp_label', htmlFor: 'dshgp-autopush-scope', children: '自动推送范围' }),
            // 修复：jsx(type, props, key) 第三参数是 key 不是 children——
            //   此前把 options 数组放第三参数导致 children 丢失、下拉渲染为空（与 2026-09-16 同坑）。
            //   children 必须放进 props，与 pushMethod/审计进阶 sel 的写法对齐。
            jsx.jsx('select', {
              id: 'dshgp-autopush-scope', className: 'dshgp_input',
              value: s.autoPushScope ?? 'session', onChange: (ev) => props.setAdvanced('autoPushScope', ev.target.value),
              children: ['session', 'all'].map((v) => jsx.jsx('option', { key: v, value: v, children: String(v) })),
            }),
            jsx.jsx('p', { className: 'dshgp_hint', children: 'session=仅会话 cwd 所在仓库（默认，最安全）；all=workspace 全部有变更仓库' }),
          ] }),
        ],
      });
    }

    function dshgp_SettingsTab(props) {
      // §三：与账号页同一约定——面板重建后补读没读过/已过期的资源并重放显示态。
      react.useEffect(() => { if (props.panelRebuilt) props.panelRebuilt(); }, []);
      const s = props.state;
      return jsx.jsxs('div', {
        className: 'dshgp_section',
        children: [
          jsx.jsx(dshgp_CredentialBlock, Object.assign({}, props)),
          jsx.jsx(dshgp_PushDefaultsBlock, Object.assign({}, props)),
        ],
      });
    }

    /* ─── 第 11/14 片 · 页面装配（GitPushPage：两选项卡聚合；审计 Tab 已移出构建） ─── */
    /**
     * 资源状态提示条（§四：失败/过期如实说，且**不清空**已有内容）。
     *
     * 关键点：只有"真的读到了确定结论"才允许说否定结论（未配置/未连接）。
     *   idle/loading ⇒ 「读取中…」；error ⇒ 「读取失败（可重试）」；
     *   stale ⇒ 「显示的是上次结果，正在同步」。
     * @param {{info: object, onRetry?: Function, what?: string}} props info = uiStatus(name)
     * @returns {object|null} 无提示时返回 null（内容照常显示）
     */
    function dshgp_ResourceNotice(props) {
      const info = props.info || {};
      const what = props.what || '数据';
      if (info.state === 'idle' || info.state === 'loading') {
        return jsx.jsx('p', { className: 'dshgp_resstatus dshgp_resstatus_stale', children: '正在读取' + what + '…' });
      }
      if (info.state === 'error') {
        return jsx.jsxs('div', { className: 'dshgp_resstatus dshgp_resstatus_err', children: [
          jsx.jsx('span', { children: '读取' + what + '失败：' + (info.error || '未知原因') }),
          props.onRetry
            ? jsx.jsx('button', { type: 'button', className: 'dshgp_keybtn', onClick: props.onRetry, style: { marginLeft: '8px' }, children: '重试' })
            : null,
        ] });
      }
      if (info.state === 'stale') {
        return jsx.jsx('p', { className: 'dshgp_resstatus dshgp_resstatus_stale', children: '显示的是上次读取结果，正在后台同步…' });
      }
      return null;
    }

    /**
     * 首屏骨架（R2：读回早于渲染）。
     *
     * 为什么必须有它：读回是异步的，若首帧直接渲染"真内容"，那内容里的字段全是默认值 ——
     *   用户看到的就成了「未配置」「未连接」这类**确定性的否定结论**，而事实是"还没读"。
     *   骨架明确表达"正在读"，读完由 ready 门禁切到真内容。
     */
    function dshgp_LoadingSkeleton() {
      const block = (key) => jsx.jsxs('div', { className: 'dshgp_skelblock', children: [
        jsx.jsx('div', { className: 'dshgp_skelline dshgp_skelline_m' }),
        jsx.jsx('div', { className: 'dshgp_skelline' }),
        jsx.jsx('div', { className: 'dshgp_skelline dshgp_skelline_s' }),
      ] }, key);
      return jsx.jsxs('div', {
        className: 'dshgp_skeleton',
        children: [
          jsx.jsxs('h2', { style: { margin: '0 0 10px', fontSize: '14px' }, children: ['Git 提交推送'] }),
          jsx.jsx('p', { className: 'dshgp_hint', children: '正在读取插件状态…' }),
          jsx.jsxs('div', { className: 'dshgp_skel', children: [block('a'), block('b')] }),
        ],
      });
    }

    function dshgp_GitPushPage(props) {
      dshgp_ensureCss();
      const [tab, setTab] = react.useState('account');
      // 两选项卡：审计 Tab 随审计侧解耦一起移出构建（分片在 lib/client-parts/audit/，
      //   不进产物 ⇒ UI 上不出现）。后端审计能力不受影响，提交门禁照常。
      const tabs = [
        { id: 'account', label: '账号信息' },
        { id: 'settings', label: '设置' },
      ];
      const tabBar = jsx.jsxs('div', {
        className: 'dshgp_tabs',
        children: tabs.map((t) => jsx.jsxs('button', {
          key: t.id,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === t.id,
          className: tab === t.id ? 'dshgp_tab dshgp_tabOn' : 'dshgp_tab',
          onClick: () => setTab(t.id),
          children: [t.label],
        })),
      });
      // 账号选项卡下的本地/云端卡片需要全部注入动作（scanLocalRepos/loadCloudRepos/
      //   pushLocalRepo/cloneFlow），只传 state+refreshAccount 会导致卡片按钮 onClick 报
      //   「props.xxx is not a function」——整包传 props（state + 全部注入动作）。
      const panel = tab === 'account' ? jsx.jsx(dshgp_AccountTab, props)
        : jsx.jsx(dshgp_SettingsTab, {
          state: props.state,
          edit: props.edit,
          editSsh: props.editSsh,
          editEmail: props.editEmail,
          save: props.save,
          discard: props.discard,
          genKey: props.genKey,
          setAdvanced: props.setAdvanced,
        });
      return jsx.jsxs('div', {
        style: { padding: '0 4px' },
        children: [
          jsx.jsxs('h2', { style: { margin: '0 0 10px', fontSize: '14px' }, children: ['Git 提交推送'] }),
          tabBar,
          panel,
        ],
      });
    }

    /* ─── 第 12/14 片 · Controller（状态机 + 数据加载 + 动作注入） ─────────────────── */
    class dshgp_Controller {
      constructor(scope) {
        this.scope = scope;
        this.text = '';
        this.sshPub = '';
        this.sshEmail = '';
        this.saving = false;
        this.failed = false;
        this.savedMsg = '';
        this.savedTimer = null;
        // 设置类字段的默认值统一来自 dshgp_DEFAULT_SETTINGS（§五：默认值只有一个来源），
        //   这里不再逐行手写 —— 手写就等于在分片里又存了一份默认值。
        Object.assign(this, dshgp_DEFAULT_SETTINGS);
        this.statusMsg = '';
        this.statusTimer = null;
        // 账号信息（纯展示）
        this.tokenConfigured = false;
        this.sshConfigured = false;
        // 凭据有效性快照（token/ssh 各自 valid/login/checkedAt）——来自 account-status.json
        this.tokenStatus = null;
        this.sshStatus = null;
        this.accountBlock = '';
        this.accountLoggedIn = false;
        this.accountLoading = false;
        // 凭据来源（account-status 的 authMode/authLogin/authorizedAt/authHint）：空串 = 服务端
        //   还没给这几个字段。**不预设成 'none'**——「不知道」与「确实没有任何来源」是两件事，
        //   预设默认值会把前者显示成后者（来源徽标因此整体不渲染，见 account.js）。
        this.authMode = '';
        this.authLogin = '';
        this.authorizedAt = '';
        this.authHint = '';
        // GitHub 授权（Device Flow）面板：null = 面板关闭；否则是归一后的展示视图（含 phase）
        this.deviceAuth = null;
        // start/poll 在飞标记：连点会连发上游请求，GitHub 会判 slow_down（间隔永久 +5s）
        this.deviceAuthBusy = false;
        // 下一拍轮询的定时器句柄。**不用固定间隔的 setInterval**：Device Flow 的节奏由服务端
        //   给的 nextPollAtEpochMs 决定，见 scheduleDeviceAuthPoll。
        this._deviceAuthTimer = null;
        // 授权/撤销的结果提示（面板关闭后也要能看见结果，故不放 panel 内部）
        this.deviceAuthNotice = '';
        this.deviceAuthNoticeOk = false;
        this._deviceAuthNoticeTimer = null;
        // 动作包**在构造期创建一次**（身份固定）：卡片里的按钮直接用它。
        //   为什么放在快照里而不加进 inject()：inject() 在 actions.js 分片，不在本次改动范围；
        //   身份固定可保证每次 publish 重建快照时按钮不因函数引用变化而重挂载。
        this.deviceAuthActions = {
          start: () => { void this.startDeviceAuth(); },
          cancel: () => { this.cancelDeviceAuth(); },
          revoke: () => { void this.revokeDeviceAuth(); },
        };
        // npm 账号态（与 GitHub 账号态**同构**：离线快照 + 在线校验两段式；包列表同源刷新）
        this.npmAccountBlock = '';
        this.npmAccountLoggedIn = false;
        this.npmAccountLoading = false;
        this.npmAccountUser = '';
        this.npmConfigured = false;   // 后端返回的「凭据文件里有没有 npm token」（唯一真源，不从块文案反推）
        this.npmOwned = [];
        this.npmOwnedLoading = false;
        this.npmOwnedError = '';
        this.npmInstallBusy = '';      // 正在安装的包名（'' = 空闲）
        this.npmInstallResult = null;  // 最近一次安装回执（含日志路径与输出摘要）
        // 安装流程（照 GitHub 克隆四段）：选择对话框 + 进度轮询
        this.npmInstallDialog = null;  // { name } = 正在选安装位置
        this.npmInstallProgress = null;// 轮询到的进度（state/lines/tail）
        this.npmInstallTimer = null;   // 轮询定时器（终态后清理）
        // API 配额（token 的 /rate_limit 快照）：quotaLoading 防重复请求；quotaError 记后端
        //   写快照失败的原因（此前该失败被静默丢弃，UI 看不出「查了但没落盘」）
        this.apiQuota = null;
        this.quotaLoading = false;
        this.quotaError = '';
        // 账号卡片：本地/云端（本地扫描 / 云端列表）
        this.localPath = '';
        this.localRepos = [];
        this.localLoading = false;
        this.localScanning = false; // 独立进程扫描进行中（按钮禁用，不可重复扫描）
        this.localMsg = '';
        this.cloudRepos = [];
        this.cloudLoading = false;
        this.cloudMsg = '';
        this.repoBusy = '';
        this.cloneProgress = null;   // 进行中的 clone 进度（轮询填充）
        this._cloneResumeTimer = null; // 后台克隆接续轮询句柄（后台化配套）
        this.clonePreview = null;    // 待确认的 clone 预览
        this.cloneHistory = null;    // 预览框「带真实历史」勾选：null=未表态（跟随后端默认 true）、true/false=用户显式选择
        this.clonePending = { repo: '', dir: '' };  // 预览后待确认的上下文
        this.visConfirm = null;      // 1.5.4：待确认的可见性切换（{fullName, target, cur}，命中则弹独立确认面板）
        this.repoFeedback = {}; // { path: {ok, msg} } push 结果反馈（成功绿/失败红）
        // 规则包加载
        this.slotLoading = false;
        this.slotError = '';
        // 统一刷新入口 refresh() 的部分级错误记录（单个部分失败不阻断其余部分）
        this.refreshError = '';
        this.genKeying = false;
        this.genKeyError = '';
        // 本次编辑会话已触达的设置键集合——loadSettingsFromHttp 的异步 GET
        //   返回旧值时跳过这些键，防止「点开关被初始化响应弹回」（回弹根因：GET 发出后
        //   点击发生，POST 未落盘前 GET 旧值先把本地覆盖回去）
        this.editedKeys = new Set();
        this.store = store.createSnapshotStore(this.project());
        this.unsubscribe = scope.subscribe(() => {
          const snap = this.scope.getSnapshot();
          if (snap && snap.value) {
            // 重构：设置/凭据状态全链路统一走 HTTP（settings-get + account-check，
            //   真源 = config.json + 凭据文件），**scope 快照不再参与任何状态判定**——
            //   公共 settings.yaml 已零写入（scope.set 全移除），snap.value 里这些键恒缺省，
            //   此前把 sshConfigured 覆盖成 !!snap.value.sshPub（恒 false）导致「配置了却显示
            //   未配置」，且每次 scope 发布都弹回，与 loadSettingsFromHttp 拉回的真值互相打架。
          }
          this.publish();
        });
        // 重构：scope 快照只作「无 HTTP 时的初值兜底」（typeof 守卫保证 yaml 零写入
        //   时 undefined 不会覆盖；仅单测显式传值才生效）。凭据标志 tokenConfigured/sshConfigured
        //   不再从快照取——公共 yaml 已零写入，snap 里恒缺省只会种出 false，统一由
        //   refreshAccount（/account-check 读凭据文件真源）与 loadSettingsFromHttp 刷新。
        const snap0 = this.scope.getSnapshot();
        if (snap0 && snap0.value) {
          if (typeof snap0.value.injectSystemPrompt === 'boolean') this.injectSystemPrompt = snap0.value.injectSystemPrompt;
        }
        // ── UI 状态工厂（单一真相源）──
        //   读、状态、重放都收在这一层；本类的同名字段只是它的**派生投影**（R1）。
        //   注册顺序 = 首屏依赖顺序：设置/账号/npm 决定首屏，列表自己带加载态。
        this.uiState = dshgp_createUiState({ onChange: () => this.publish() });
        this.uiState
          .register('settings', { load: () => dshgp_getJson('/api/git-push/settings-get') })
          .register('account', { load: () => dshgp_getJson('/api/git-push/account-status') })
          .register('npm', { load: () => dshgp_getJson('/api/git-push/npm-account') })
          // 列表：后端已改为「只读索引快照（毫秒级）」，远端状态由后台补（见 task-23 M3）
          .register('repos', { load: (arg) => this.loadReposPayload(arg), timeoutMs: dshgp_UI_REPOS_TIMEOUT_MS, retry: 2 })
          // npm 子页的「已装依赖」也是数据（曾由组件自己 useState + fetch，形成第二份真相）
          .register('npmPackages', { load: (arg) => this.loadNpmPackagesPayload(arg) });
        // 渲染器 = 幂等的「按值刷显示」（R3）；面板重建后由 markRebuilt 重放（§三）
        this.uiState
          .setRenderer('settings', (payload) => this.applySettingsPayload(payload))
          .setRenderer('account', (payload) => this.applyAccountPayload(payload))
          .setRenderer('npm', (payload) => this.applyNpmPayload(payload))
          .setRenderer('repos', (payload) => this.applyReposPayload(payload));
        // 首屏门禁只等「快的三个」：列表自己显示加载态，不能把首屏拖成 30s 空白
        this.uiFirstPaintNames = ['settings', 'account', 'npm'];
        // R2：读回早于首次渲染 —— 由 apply.js 的 loadAll() 驱动，读完才放开骨架
      }

      /**
       * 首屏是否已可渲染真实内容（R2 门禁）。
       * 只判断首屏必需资源：settings/account/npm。**不是**「全都读完」——
       *   列表可能仍在读，它自己有加载态；把列表并进门禁会让首屏退化成骨架。
       * @returns {{ready: boolean, pending: string[]}}
       */
      uiReadyInfo() {
        // 构造期 project() 先于状态工厂创建（store 的初始快照就是在构造里取的）⇒ 这里必须容忍
        if (!this.uiState) return { ready: false, pending: (this.uiFirstPaintNames || []).slice() };
        const pending = (this.uiFirstPaintNames || []).filter((name) => this.uiState.status(name).state === 'loading'
          || (this.uiState.value(name) === undefined && this.uiState.status(name).state !== 'error'));
        return { ready: pending.length === 0, pending: pending };
      }

      /** 某资源的界面状态（组件按它分支渲染占位/错误/内容，不再靠值真假猜）。 */
      uiStatus(name) {
        if (!this.uiState) return { state: 'idle', loading: false, error: '', at: 0, hasValue: false };
        return this.uiState.status(name);
      }
      project() {
        // 恒可用/恒可写：数据与写入全走 HTTP（settings-get/settings-set/account-check/rule-slots），
        //   client scope 快照只作初值兜底（见构造处注释）。宿主按 isLoopback 决定 scope 的
        //   persistence——反代/非 loopback 访问时恒 memory 模式、status 恒 unavailable、
        //   writable 恒 false（isLoopback=memory 陷阱）。若仍以快照判 available，设置侧边栏
        //   在反代访问下会整页空白（SectionPage return null）且输入框全禁用，故绕开快照判定。
        const readyInfo = this.uiReadyInfo();
        return {
          available: true,
          writable: true,
          text: this.text,
          sshPub: this.sshPub,
          sshEmail: this.sshEmail,
          preCommitEnabled: this.preCommitEnabled,
          injectSystemPrompt: this.injectSystemPrompt,
          pushMethod: this.pushMethod,
          pushGate: this.pushGate, // 推送门禁（开启后 push 需显式放行）
          // defaultScanRoot/commitMessage 状态镜像移除（设置已删除）
          tokenConfigured: this.tokenConfigured,
          sshConfigured: this.sshConfigured,
          // 凭据有效性快照（account-check → account-status.json 的 token/ssh 分项），
          //   供账号卡片渲染各自 ✅有效/❌无效 徽标 + 登录名。
          tokenStatus: this.tokenStatus,
          sshStatus: this.sshStatus,
          accountBlock: this.accountBlock,
          accountLoggedIn: this.accountLoggedIn,
          accountLoading: this.accountLoading,
          // 凭据来源（徽标用）：字段缺席即 undefined/空串 ⇒ 徽标整体不渲染，不编造来源
          authMode: this.authMode,
          authLogin: this.authLogin,
          authorizedAt: this.authorizedAt,
          authHint: this.authHint,
          // GitHub 授权面板：视图 + 在飞标记 + 动作包 + 结果提示
          deviceAuth: this.deviceAuth,
          deviceAuthBusy: this.deviceAuthBusy,
          deviceAuthActions: this.deviceAuthActions,
          deviceAuthNotice: this.deviceAuthNotice,
          deviceAuthNoticeOk: this.deviceAuthNoticeOk,
          npmAccountBlock: this.npmAccountBlock,
          npmAccountLoggedIn: this.npmAccountLoggedIn,
          npmAccountLoading: this.npmAccountLoading,
          npmAccountUser: this.npmAccountUser,
          npmConfigured: this.npmConfigured,
          npmOwned: this.npmOwned,
          npmOwnedLoading: this.npmOwnedLoading,
          npmOwnedError: this.npmOwnedError,
          npmInstallBusy: this.npmInstallBusy,
          npmInstallResult: this.npmInstallResult,
          npmInstallDialog: this.npmInstallDialog,
          npmInstallProgress: this.npmInstallProgress,
          refreshError: this.refreshError, // 统一刷新入口的部分级错误
          statusMsg: this.statusMsg,
          genKeying: this.genKeying,
          genKeyError: this.genKeyError,
          localPath: this.localPath,
          localRepos: this.localRepos,
          localLoading: this.localLoading,
          localScanning: this.localScanning, // 独立进程扫描中（按钮禁用）
          localMsg: this.localMsg,
          cloudRepos: this.cloudRepos,
          cloudLoading: this.cloudLoading,
          cloudMsg: this.cloudMsg,
          repoBusy: this.repoBusy,
          cloneProgress: this.cloneProgress,
          clonePreview: this.clonePreview,
          cloneHistory: this.cloneHistory,
          visConfirm: this.visConfirm,
          maxCloneFileMB: this.maxCloneFileMB,
          cloneConcurrency: this.cloneConcurrency,
          repoFeedback: this.repoFeedback,
          // UI 状态工厂门禁与状态位（组件据此分支：骨架 / 内容 / 失败可重试）
          uiReady: readyInfo.ready,
          uiPending: readyInfo.pending,
          uiStatus: {
            settings: this.uiStatus('settings'),
            account: this.uiStatus('account'),
            npm: this.uiStatus('npm'),
            repos: this.uiStatus('repos'),
            npmPackages: this.uiStatus('npmPackages'),
          },
          // npm 子页「已装依赖」数据：单一真相在状态工厂，组件只读这里（禁止再自己 useState 一份）
          npmPackages: this.uiState ? this.uiState.value('npmPackages') : null,
          dirty: this.text.trim().length > 0 || this.sshPub.trim().length > 0,
          saving: this.saving,
          failed: this.failed,
          savedMsg: this.savedMsg,
        };
      }
      flashSaved(msg) {
        this.savedMsg = String(msg || '');
        if (this.savedTimer) clearTimeout(this.savedTimer);
        this.savedTimer = setTimeout(() => {
          this.savedMsg = '';
          this.publish();
        }, dshgp_SAVED_MSG_MS);
        this.publish();
      }
      publish() { this.store.set(this.project()); }

      /**
       * 从宿主读已落盘设置（/settings-get，host scope.get 快照）。
       * 背景：非 loopback 访问（反代）时 client settingsScope 恒 unavailable（memory 模式），
       *   插件直读 scope 拿不到任何已保存值 → 打开设置页时开关全回默认（现象：重启后勾选丢失，
       *   需重新打开）。host 侧 scope 才是真源，经 HTTP 读回后覆盖前端字段、保持勾选状态。
       * 追加：**用户已编辑过的键跳过**（this.editedKeys）——本请求是异步的，
       *   若用户在响应回来前点了开关，GET 返回的是 host 旧值，直接覆盖会把刚点的勾选弹回。
       */
      /**
 * 统一刷新入口：**一个函数 + 一个参数**控制刷新设置侧边栏的哪部分，
       * 取代此前散落在多个 useEffect / 按钮回调里各自 fetch 的写法。
       *
       * @param {string|string[]} [parts='all'] 要刷新的部分，可传单个字符串、数组、或 'all'：
       *   · 'settings' —— 设置（/settings-get 读宿主 scope 已落盘值，覆盖前端字段）
       *   · 'account'  —— 账号信息（/account-status 离线读凭据真源 + 徽标）
       *   · 'repos'    —— 本地仓库列表（/repos-local 读 dsh-repo-index.jsonl；可配 path/rebuild）
       *   · 'cloud'    —— 云端仓库列表（/repos-cloud 走 token 列账号名下仓库）
       *   · 'slots'    —— 规则槽位（/rule-slots 动态发现 yml + 统计）
       *   · 'all'      —— 以上全部（默认）
       * @param {object} [opts]
       *   · path    —— 仅 'repos' 用：扫描根路径（空=沿用上次）
       *   · rebuild —— 仅 'repos' 用：true 先离线重建索引再读回
       *   · silent  —— true 时不置 loading 态（用于后台静默刷新，避免界面闪烁）
       * @returns {Promise<void>}
       *
       * 用法：
       *   await this.refresh();                      // 全部刷新
       *   await this.refresh('account');             // 只刷账号信息
       *   await this.refresh(['settings','slots']);  // 只刷设置与槽位
       *   await this.refresh('repos', { rebuild: true });  // 重建索引后刷本地列表
       */
      async refresh(parts = 'all', opts = {}) {
        const PARTS = ['settings', 'account', 'npm', 'repos', 'cloud'];
        let list;
        if (parts === 'all' || parts === undefined || parts === null) list = PARTS.slice();
        else list = (Array.isArray(parts) ? parts : [parts])
          .map((p) => String(p || '').trim().toLowerCase())
          .filter((p) => PARTS.includes(p));
        if (!list.length) return;

        // 顺序执行而非并行：repos 依赖索引、account 影响徽标，串行可保证先后关系稳定，
        // 也避免多个请求同时 publish 造成界面连续重排。
        for (const p of list) {
          try {
            if (p === 'settings') await this.loadSettingsFromHttp();
            else if (p === 'account') await this.refreshAccount({ silent: opts.silent });
            else if (p === 'npm') {
              // npm 与 GitHub 同构：先读离线账号态，再拉账号名下的包列表（未登录时列表给可读提示）
              await this.refreshNpmAccount({ silent: opts.silent });
              await this.loadNpmOwned({ silent: opts.silent });
            }
            else if (p === 'repos') await this.scanLocalRepos(opts.path, opts.rebuild, { silent: opts.silent });
            else if (p === 'cloud') await this.loadCloudRepos({ silent: opts.silent });
          } catch (e) {
            // 单个部分失败不影响其余部分：记录到统一错误位，继续刷下一个
            this.refreshError = `${p}: ` + (e && e.message || e);
          }
        }
        // 克隆改为后台 job 后，任务不再随 HTTP 请求存活——
        //   刷新/重开页面时后端可能仍在下载。这里主动探一次，把「正在跑的克隆」
        //   重新接回进度条与轮询，避免用户以为任务没了而重复发起（会被互斥拒绝）。
        void this.resumeCloneIfRunning();
      }

      /**
 * 页面加载/刷新后接续**仍在后台跑的克隆**（克隆后台化配套）。
       *
       * 只在 idle/done 之外做动作：running → 恢复进度条并重启轮询；
       *   done → 如实回显终态（说明上次任务已结束）；idle → 什么都不做。
       */
      async resumeCloneIfRunning() {
        if (this.repoBusy) return; // 已有交互在进行（含本页面自己发起的 clone），不抢
        let st;
        try {
          st = await dshgp_getJson('/api/git-push/clone-progress');
        } catch { return; /* 探测失败静默：下次刷新再试 */ }
        if (!st || st.state !== 'running' || !st.progress) return;
        const p = st.progress;
        this.cloneProgress = p;
        this.repoBusy = dshgp_BUSY_CLONE + (p.target || '');
        this.cloudMsg = '⏳ 后台克隆进行中：' + (p.target || '') + ' → ' + (p.dest || '');
        this.publish();
        // 重启轮询直到终态（与 cloneConfirmed 同一收敛逻辑，故此处只做等待）
        if (this._cloneResumeTimer) clearInterval(this._cloneResumeTimer);
        this._cloneResumeTimer = setInterval(async () => {
          try {
            const s2 = await dshgp_getJson('/api/git-push/clone-progress');
            if (s2 && s2.state === 'running' && s2.progress) {
              this.cloneProgress = s2.progress;
              this.publish();
              return;
            }
            if (s2 && s2.state === 'done') {
              const fin = await dshgp_getJson('/api/git-push/clone-progress?consume=1');
              const res = (fin && fin.result) || (s2 && s2.result) || null;
              this.cloudMsg = res && res.ok
                ? '✅ 已克隆 ' + (p.target || '') + ' → ' + (res.dest || p.dest || '')
                : '❌ ' + ((res && res.error) || '克隆失败');
            } else if (s2 && s2.state === 'idle') {
              this.cloudMsg = '⚠️ 克隆任务已不存在（可能插件进程重启过），请重新发起';
            } else {
              return; // 未知态：继续轮询，不误判
            }
            clearInterval(this._cloneResumeTimer);
            this._cloneResumeTimer = null;
            this.cloneProgress = null;
            this.repoBusy = '';
            this.publish();
          } catch { /* 轮询失败不中断 */ }
        }, 1000);
      }

      /** 设置读回：**薄壳**（读与状态由 UI 状态工厂负责，本方法只保留"重读"语义）。 */
      async loadSettingsFromHttp() {
        return this.uiState.reload('settings');
      }

      /**
       * 把 /settings-get 的返回投影到本类字段（幂等）。
       * 用户正在编辑的键跳过（editedKeys）：GET 是异步的，回来的是旧值，
       *   直接覆盖会把刚点的勾选弹回默认。
       */
      applySettingsPayload(payload) {
        const v = (payload && payload.settings) || null;
        if (!v) return;
        {
          // 预处理开关在 config.json 里是嵌套的 preCommit.enabled（与引擎 command/args 同块）
          if (v.preCommit && typeof v.preCommit.enabled === 'boolean' && !this.editedKeys.has('preCommitEnabled')) {
            this.preCommitEnabled = v.preCommit.enabled;
          }
          if (typeof v.injectSystemPrompt === 'boolean' && !this.editedKeys.has('injectSystemPrompt')) this.injectSystemPrompt = v.injectSystemPrompt;
          // 补齐回读：advanced 键，重启后从 config.json 恢复勾选/取值
          if (typeof v.maxCloneFileMB === 'number' && !this.editedKeys.has('maxCloneFileMB')) this.maxCloneFileMB = v.maxCloneFileMB;
          if (typeof v.cloneConcurrency === 'number' && !this.editedKeys.has('cloneConcurrency')) this.cloneConcurrency = v.cloneConcurrency;
          if (typeof v.pushMethod === 'string' && !this.editedKeys.has('pushMethod')) this.pushMethod = v.pushMethod;
          // 补漏：pushGate（推送门禁）此前**不在回读列表**——构造函数默认 false，
          //   打开/刷新设置页时不被宿主真值覆盖，界面永远显示未勾选（实测：勾了门禁、重开页面又变未勾选）。
          if (typeof v.pushGate === 'boolean' && !this.editedKeys.has('pushGate')) this.pushGate = v.pushGate;
          // 凭据布尔位不受编辑守卫影响：只读派生标记，无回弹风险
          if (typeof v.tokenConfigured === 'boolean') this.tokenConfigured = v.tokenConfigured;
          if (typeof v.sshConfigured === 'boolean') this.sshConfigured = v.sshConfigured;
        }
        // 读失败不再被 try/catch 吞掉：状态工厂会把它记成 error 状态，
        //   界面按 uiStatus('settings') 渲染"读取失败（可重试）"，而不是照常显示默认值却像"已保存"。
      }

      /**
       * npm 账号态：**薄壳**（读由 UI 状态工厂负责，本方法只保留"重读"语义与加载标记）。
       *
       * 为什么必须薄：此前 npm 与 GitHub 两套各写字段、各吞错误，于是「没读到」与「读到了但为空」
       * 在界面上长得一样（实测：从未请求过 /npm-account，界面却断言「未配置 npm token」）。
       * 现在值只存在状态工厂里，本类的 npm* 字段是它的派生投影（R1）。
       */
      async refreshNpmAccount({ silent = false } = {}) {
        if (!silent) { this.npmAccountLoading = true; this.publish(); }
        const r = await this.uiState.reload('npm');
        this.npmAccountLoading = false;
        this.publish();
        return r;
      }

      /** 把 /npm-account 的返回投影到本类字段（幂等；只读 payload，不做任何默认值编造）。 */
      applyNpmPayload(payload) {
        const p = (payload && typeof payload === 'object') ? payload : null;
        if (!p) return;
        // 后端 block 是"人话结论"（含 ✅/⚠️ 与原因）；为空就保持为空 ——
        //   界面按 uiStatus('npm') 分支渲染"读取中/读取失败"，绝不把"没读"写成"未配置"。
        this.npmAccountBlock = String(p.block || '');
        this.npmAccountLoggedIn = !!p.loggedIn;
        this.npmAccountUser = String(p.user || '');
        this.npmConfigured = !!p.configured;
      }

      /** 在线校验 npm 登录态并写快照（/npm-check）；与 recheckAccount 完全同构。 */
      async recheckNpmAccount() {
        if (this.npmAccountLoading) return;
        this.npmAccountLoading = true;
        this.publish();
        try {
          const res = await dshgp_postJson('/api/git-push/npm-check', {});
          if (res && res.block) this.npmAccountBlock = res.block;
          this.npmAccountLoggedIn = !!(res && res.loggedIn);
          this.npmAccountUser = (res && res.user) || '';
          this.npmConfigured = !!(res && res.configured);
        } catch (e) {
          // 只报事实：在线校验没成功、原因是什么。不在没证据时断言「未配置」。
          this.npmAccountBlock = '⏳ 在线校验未完成（可稍后重试）：' + ((e && e.message) || e);
          this.npmAccountLoggedIn = false;
        }
        this.npmAccountLoading = false;
        this.publish();
        // 校验成功后顺带刷新「账号名下的包」列表（与 GitHub push 后重读云端列表同一节奏）
        if (this.npmAccountLoggedIn) await this.loadNpmOwned({ silent: true });
      }

      /** 安装流程第一段（入口）：点列表行「安装」⇒ 弹选择（目录 / 全局），与 GitHub 克隆同款入口。 */
      openInstallFlow(pkg) {
        const name = String(pkg || '').trim();
        if (!name) return;
        this.npmInstallDialog = { name };
        this.npmInstallResult = null;
        this.publish();
      }

      /** 取消选择对话框。 */
      cancelInstallDialog() {
        this.npmInstallDialog = null;
        this.publish();
      }

      /** 选择段①：打开目录选择器（与 clone 同款 dshgp_browseOpen(input, onPick)），选完即开始安装。 */
      chooseInstallDir() {
        const name = (this.npmInstallDialog && this.npmInstallDialog.name) || '';
        if (!name) return;
        if (typeof dshgp_browseOpen !== 'function') {
          this.npmInstallResult = { ok: false, error: '目录选择器不可用' };
          this.npmInstallDialog = null;
          this.publish();
          return;
        }
        dshgp_browseOpen(null, (picked) => { void this.startInstallTo({ name, dir: String(picked || '') }); });
      }

      /** 选择段②：确认全局安装（-g，会影响宿主 node 环境）。 */
      confirmInstallGlobal() {
        const name = (this.npmInstallDialog && this.npmInstallDialog.name) || '';
        if (!name) return;
        void this.startInstallTo({ name, global: true });
      }

      /** 起安装（异步）+ 开始轮询进度；启动失败直接落回执。 */
      async startInstallTo({ name = '', dir = '', global = false } = {}) {
        const pkg = String(name || '').trim();
        if (!pkg) return;
        this.npmInstallDialog = null;
        this.npmInstallBusy = pkg;
        this.npmInstallProgress = { state: 'running', name: pkg, lines: [], startedAt: Date.now() };
        this.publish();
        try {
          const res = await dshgp_postJson('/api/git-push/npm-install', {
            names: [pkg], dest: global ? '' : dir, global, ignoreScripts: true, confirm: true, async: true,
          });
          if (!res || res.ok === false || res.started !== true) {
            this.npmInstallResult = res || { ok: false, error: '启动安装失败' };
            this.npmInstallBusy = '';
            this.npmInstallProgress = null;
            this.publish();
            return;
          }
          this.pollInstallProgress();
        } catch (e) {
          this.npmInstallResult = { ok: false, error: String((e && e.message) || e) };
          this.npmInstallBusy = '';
          this.npmInstallProgress = null;
        }
        this.publish();
      }

      /** 进度段：轮询 /npm-install-progress（对应 clone 的轮询），终态取回执并清表。 */
      pollInstallProgress() {
        if (this.npmInstallTimer) return;
        const tick = async () => {
          try {
            const st = await dshgp_postJson('/api/git-push/npm-install-progress', {});
            const p = st && st.progress;
            if (!p) return;
            this.npmInstallProgress = p;
            if (p.state !== 'running') {
              this.clearInstallTimer();
              this.npmInstallBusy = '';
              this.npmInstallResult = {
                ok: p.state === 'done', state: p.state, tail: p.tail || '',
                lines: p.lines || [], logPath: p.logPath || '', error: p.error || '',
              };
              await this.loadNpmOwned({ silent: true }); // 安装后同源刷新（与 clone 完成后重读同一节奏）
              await this.refresh('repos');
            }
            this.publish();
          } catch { /* 单次轮询失败不致命，下一拍重试 */ }
        };
        this.npmInstallTimer = setInterval(() => { void tick(); }, 1200);
        void tick();
      }

      /** 清理进度轮询定时器（终态必须调，防定时器泄漏）。 */
      clearInstallTimer() {
        if (this.npmInstallTimer) {
          clearInterval(this.npmInstallTimer);
          this.npmInstallTimer = null;
        }
      }

      /**
       * 安装一个包（/npm-install）。二次确认由 UI 负责；此处固定安全默认：
       *   默认不执行安装脚本（ignoreScripts）、默认非全局（除非 UI 显式传 global:true）。
       * 失败不抛错，回执写进 npmInstallResult 供 UI 展示（含日志路径）。
       */
      async installNpmPackage({ name = '', dest = '', global = false, ignoreScripts = true } = {}) {
        const pkg = String(name || '').trim();
        if (!pkg || this.npmInstallBusy) return;
        this.npmInstallBusy = pkg;
        this.publish();
        try {
          const res = await dshgp_postJson('/api/git-push/npm-install', {
            names: [pkg], dest: String(dest || ''), global: !!global, ignoreScripts: !!ignoreScripts, confirm: true,
          }, 320000);
          this.npmInstallResult = res || null;
          // 包安装到工作区依赖后，本地面板同源重读（与 GitHub push 后重读云端列表同一节奏）
          if (res && res.ok) await this.refresh('repos');
        } catch (e) {
          this.npmInstallResult = { ok: false, error: String((e && e.message) || e) };
        }
        this.npmInstallBusy = '';
        this.publish();
      }

      /** 拉取登录账号名下的包（/npm-owned）；未登录或失败 ⇒ 空列表 + 可读提示（不抛错）。 */
      async loadNpmOwned({ silent = false } = {}) {
        if (!silent) { this.npmOwnedLoading = true; this.publish(); }
        try {
          const res = await dshgp_getJson('/api/git-push/npm-owned');
          this.npmOwned = (res && Array.isArray(res.results)) ? res.results : [];
          this.npmOwnedError = (res && res.error) || '';
        } catch (e) {
          this.npmOwned = [];
          this.npmOwnedError = String((e && e.message) || e);
        }
        this.npmOwnedLoading = false;
        this.publish();
      }

      /** 刷新账号信息（/account-check，读凭据文件真源；同时刷新凭据徽标）。 */
      /** 离线读账号状态（秒级，不触发任何网络）：读 account-status.json 快照 + 凭据文件。
       *   插件启动 / push 后重读 / 账号卡片渲染全用它。「重新检测」才走在线（recheckAccount）。 */
      async refreshAccount({ silent = false } = {}) {
        if (!silent) { this.accountLoading = true; this.publish(); }
        const r = await this.uiState.reload('account');
        this.accountLoading = false;
        this.publish();
        // token 配额刷新（异步、不阻塞凭据显示）：查 /api-quota（后端写回快照）→ 按
        //   statusUpdated 标志重读 account-status，使凭据块 Token 行出现「（配额剩余 N/h）」。
        //   只在账号态读成功时做：失败时连发配额请求只会把错误面搅浑。
        if (r && r.ok) this.refreshApiQuota();
        return r;
      }

      /** 把 /account-status 的返回投影到本类字段（幂等；失败路径**不调用**它 ⇒ 旧值保留，§四）。 */
      applyAccountPayload(payload) {
        const p = (payload && typeof payload === 'object') ? payload : null;
        if (!p) return;
        this.accountBlock = String(p.block || '');
        this.accountLoggedIn = !!p.loggedIn;
        this.tokenConfigured = !!p.tokenConfigured;
        this.sshConfigured = !!p.sshConfigured;
        this.tokenStatus = p.tokenStatus || null;
        this.sshStatus = p.sshStatus || null;
        if (p.apiQuota) this.apiQuota = p.apiQuota;
        // 凭据来源字段：**只在服务端真的给了才覆盖**。缺字段时保留旧值 → 首帧是空串（徽标不渲染），
        //   而不是被写成 'none'（那等于把「还没读到」说成「没有来源」）。
        if (typeof p.authMode === 'string') this.authMode = p.authMode;
        if (typeof p.authLogin === 'string') this.authLogin = p.authLogin;
        if (typeof p.authorizedAt === 'string') this.authorizedAt = p.authorizedAt;
        if (typeof p.authHint === 'string') this.authHint = p.authHint;
      }

      // 刷新 token 的 GitHub API 配额（异步）：查 /api/git-push/api-quota → 按收口标志重读快照。
      //   后端 60 秒缓存 + 进行中防抖，避免打开设置页时反复打 GitHub。
      // 收口约定：后端写 account-status 成功后回 statusUpdated=true；命中缓存回 cached=true
      //   （表示此前已落盘）——只有这两种情况才重读 account-status（不再无条件拉）。
      //   写失败回 statusError 时如实记到 quotaError，同时仍用本次返回值渲染（配额是增强信息，
      //   不因落盘失败就不显示，但也不再静默吞掉失败原因）。
      async refreshApiQuota() {
        if (this.quotaLoading) return;
        this.quotaLoading = true;
        try {
          const quotaResp = await dshgp_getJson('/api/git-push/api-quota');
          if (quotaResp && quotaResp.ok) {
            // 本次响应就是最新配额（落盘失败也照常展示）
            this.apiQuota = { core: quotaResp.core, search: quotaResp.search, graphql: quotaResp.graphql, codeSearch: quotaResp.codeSearch, checkedAt: quotaResp.fetchedAt };
            this.quotaError = quotaResp.statusError ? String(quotaResp.statusError) : '';
            if (quotaResp.statusUpdated || quotaResp.cached) {
              const res = await dshgp_getJson('/api/git-push/account-status');
              if (res && res.block) this.accountBlock = res.block;
            }
            this.publish();
          }
        } catch { /* 配额查询失败静默（凭据块仍正常显示） */ }
        this.quotaLoading = false;
      }

      /** 「重新检测」：在线校验 token/SSH → 写 account-status.json → 再离线读回最新。
       *   仅手动点按钮触发（在线有网络耗时 1~4s），读取端仍走离线 refreshAccount。 */
      async recheckAccount() {
        // 防抖：连点会连发在线请求（GitHub /user 有速率限制），
        //   触发限流后反而更容易超时，表现为「点了没反应」。进行中直接忽略重复点击。
        if (this.accountLoading) return;
        this.accountLoading = true;
        this.publish();
        try {
          const res = await dshgp_postJson('/api/git-push/account-check', { checkSsh: true, confirm: false });
          // 超时 ≠ 失效：网络没测成时如实说明可重试，不写成「检测失败」吓人
          const ts = (res && res.tokenStatus) || {};
          const ss = (res && res.sshStatus) || {};
          if (!ts.valid && ts.timeout) {
            this.accountBlock = '⏳ 在线校验未完成（网络超时，可稍后重试）；SSH 状态：' + (ss.valid ? '✅ 可用' : '未验证');
          }
        } catch (e) {
          this.accountBlock = '在线检测失败: ' + (e && e.message || e);
        }
        await this.refreshAccount(); // 离线读回在线校验落盘的 json
      }

      /* ── GitHub 授权（Device Flow）：面板状态 + 按服务端节拍轮询 ─────────────────
       * 这条链路有三件事**必须**做对，否则表现为「一直等不到授权」而不是报错：
       *   ① 节拍只认服务端给的 nextPollAtEpochMs（快轮询会被 GitHub 判 slow_down，间隔永久 +5s）；
       *   ② 倒计时只认 expiresAtEpochMs（用 expiresInMs 现算会让刷新后的倒计时错位）；
       *   ③ 打开面板先尝试接回服务端仍在进行中的会话（重开就换短码 = 用户刚输入的旧码作废）。
       */

      /**
       * 打开授权面板：先尝试接回服务端仍在进行中的会话，没有才申请新的设备码。
       * @returns {Promise<void>}
       */
      async startDeviceAuth() {
        if (this.deviceAuthBusy) return;
        this.deviceAuthBusy = true;
        // 立刻切到 starting 态：点按钮后若几百毫秒没反应，用户会以为没点上而反复点
        this.deviceAuth = Object.assign(dshgp_normalizeAuthView({}), { phase: 'starting' });
        this.publish();
        try {
          const resumed = await this.resumeDeviceAuthSession();
          if (resumed) { this.deviceAuthBusy = false; return; }
          const res = await dshgp_postJson('/api/git-push/auth/device/start', {});
          this.deviceAuthBusy = false;
          this.applyDeviceAuthView(res);
        } catch (e) {
          this.deviceAuthBusy = false;
          // 网络异常也要留在面板里给「重新开始授权」，不能静默关掉让用户不知道为什么没反应
          this.applyDeviceAuthView({ state: 'failed', reason: '申请授权失败：' + dshgp_describeAuthError(e) });
        }
      }

      /**
       * 接回服务端仍在等用户授权的会话（GET auth/status 的 inProgress 分支）。
       * @returns {Promise<boolean>} true = 已接回（调用方不必再申请新设备码）
       */
      async resumeDeviceAuthSession() {
        let status;
        try {
          status = await dshgp_getJson('/api/git-push/auth/status');
        } catch {
          return false; // status 读不到不阻断：直接走 start 申请新码
        }
        if (!status || status.inProgress !== true || !status.userCode) return false;
        // status 只回展示字段（没有 state/tokenGranted），补一个 awaiting_user 走同一套归一，
        //   这样「接回来的会话」与「刚申请的会话」渲染路径完全一致。
        this.applyDeviceAuthView({
          state: 'awaiting_user',
          userCode: status.userCode,
          verificationUri: status.verificationUri,
          verificationUriComplete: status.verificationUriComplete,
          expiresAtEpochMs: status.expiresAtEpochMs,
          intervalMs: status.intervalMs,
          nextPollAtEpochMs: status.nextPollAtEpochMs,
        });
        return true;
      }

      /**
       * 把一次 start/poll 的服务端视图投影到面板，并按**服务端给的节拍**排下一拍。
       * @param {object} view 服务端响应（两端口同结构）
       */
      applyDeviceAuthView(view) {
        const normalized = dshgp_normalizeAuthView(view);
        // 服务端明确回 ok:false 且带 code（如「授权成功但凭据落盘失败」）⇒ 即便 state 已是
        //   authorized 也按失败显示：token 没落盘等于没授权成功，显示成功会让人以为能推送了。
        if (view && view.ok === false && normalized.code) normalized.phase = 'failed';
        // 兜底到期判定：服务端若在有效期过后仍回 awaiting_user（时钟偏差/旧实现），本地按过期处理，
        //   否则会对着一个已作废的设备码无限轮询，面板永远停在「等待授权中」。
        if (normalized.phase === 'waiting' && normalized.expiresAtEpochMs > 0 && Date.now() > normalized.expiresAtEpochMs) {
          normalized.phase = 'expired';
          if (!normalized.reason) normalized.reason = '授权超时：短码已过期，请重新开始授权';
        }
        this.deviceAuth = normalized;
        this.publish();
        if (normalized.phase === 'waiting') {
          this.scheduleDeviceAuthPoll(normalized.nextPollAtEpochMs);
          return;
        }
        this.clearDeviceAuthTimer();
        if (normalized.phase === 'granted') {
          this.setDeviceAuthNotice(normalized.warning
            ? '✅ GitHub 授权成功（' + normalized.warning + '）'
            : '✅ GitHub 授权成功：凭据已保存，来源已切换为 GitHub 授权', true);
          // 授权把 token 写进了 config.json：重读账号卡，让来源徽标与凭据块立刻反映新凭据
          void this.refreshAccount({ silent: true });
        }
      }

      /**
       * 排下一次轮询。**唯一依据是服务端给的绝对时刻** nextPollAtEpochMs。
       *
       * 为什么不能照抄 clone/npm 那种固定 1s 定时器：Device Flow 有 interval 限制，
       *   轮询过快 GitHub 回 slow_down 并把间隔**永久** +5s —— 越急越慢，
       *   而服务端已经把节流算进 nextPollAt，前端只需照着等。
       * @param {number} nextPollAtEpochMs 服务端给的下一拍时刻（ms epoch）
       */
      scheduleDeviceAuthPoll(nextPollAtEpochMs) {
        this.clearDeviceAuthTimer();
        const at = Number(nextPollAtEpochMs) || 0;
        const now = Date.now();
        // 字段缺席/已过期 ⇒ 用 GitHub 默认 interval 兜底；下限挡住 0 与负数（否则忙等打爆上游）
        const delay = at > 0
          ? Math.min(dshgp_AUTH_POLL_MAX_MS, Math.max(dshgp_AUTH_POLL_MIN_MS, at - now))
          : dshgp_AUTH_POLL_FALLBACK_MS;
        this._deviceAuthTimer = setTimeout(() => {
          this._deviceAuthTimer = null;
          void this.pollDeviceAuthOnce();
        }, delay);
      }

      /** 停掉轮询定时器：终态/取消/成功后必须清，否则面板关了还在打上游。 */
      clearDeviceAuthTimer() {
        if (this._deviceAuthTimer) clearTimeout(this._deviceAuthTimer);
        this._deviceAuthTimer = null;
      }

      /**
       * 一次轮询。**自己不再排下一拍**：结果统一交给 applyDeviceAuthView
       *   （等待态按新的 nextPollAtEpochMs 重排，终态清定时器）——一处排期，
       *   避免两条路径各算一套节奏。
       */
      async pollDeviceAuthOnce() {
        const current = this.deviceAuth;
        // 面板已关闭或已到终态：这一拍作废（取消是本地动作，服务端会话会自然过期）
        if (!current || current.phase !== 'waiting') return;
        if (this.deviceAuthBusy) {
          this.scheduleDeviceAuthPoll(current.nextPollAtEpochMs);
          return;
        }
        this.deviceAuthBusy = true;
        try {
          const res = await dshgp_postJson('/api/git-push/auth/device/poll', {});
          this.deviceAuthBusy = false;
          this.applyDeviceAuthView(res);
        } catch (e) {
          this.deviceAuthBusy = false;
          // 单次轮询失败**不是终态**：GitHub 侧可能已经授权成功，只是这一拍没走通网络。
          //   若在这里判 failed，用户刚点的授权就永远取不回来了（实测就是这样：GitHub 显示
          //   「all set」，插件却报「轮询授权状态失败」，token 丢失）。
          //   正确做法：保持 waiting、记下这次的原因，按兜底间隔重排下一拍；
          //   终态只由服务端状态机（denied/expired/authorized）与设备码有效期决定。
          this.applyDeviceAuthView({
            ...current,
            phase: 'waiting',
            error: '轮询未完成（将自动重试）：' + dshgp_describeAuthError(e),
          });
        }
      }

      /** 关闭授权面板（本地动作）：停轮询、丢弃展示态。
       *   不销毁服务端会话——设备码会自然过期，而留着它才能让刷新页面后用 status 接回来。 */
      cancelDeviceAuth() {
        this.clearDeviceAuthTimer();
        this.deviceAuth = null;
        this.deviceAuthBusy = false;
        this.publish();
      }

      /** 撤销本地凭据（POST auth/revoke）：清 token + 授权元数据，随后重读账号卡。 */
      async revokeDeviceAuth() {
        if (this.deviceAuthBusy) return;
        this.deviceAuthBusy = true;
        this.publish();
        try {
          // confirm:true 是服务端写确认门禁的硬要求（缺了直接 400 NEED_CONFIRM，
          //   界面会变成一句没头没脑的「撤销失败」）
          const res = await dshgp_postJson('/api/git-push/auth/revoke', { confirm: true });
          if (res && res.ok) {
            this.clearDeviceAuthTimer();
            this.deviceAuth = null;
            this.setDeviceAuthNotice('✅ 已撤销本地凭据（GitHub 侧的授权记录需到 Settings → Applications 删除）', true);
            this.authMode = '';
            this.authLogin = '';
            this.authorizedAt = '';
          } else {
            this.setDeviceAuthNotice('❌ 撤销失败：' + ((res && (res.error || res.message)) || '未知原因'), false);
          }
        } catch (e) {
          this.setDeviceAuthNotice('❌ 撤销失败：' + ((e && e.message) || e), false);
        }
        this.deviceAuthBusy = false;
        // 无论成败都重读账号卡：成功要显示已无凭据，失败也要如实反映当前真值
        void this.refreshAccount({ silent: true });
      }

      /**
       * 设授权结果提示（面板关闭后也能看见「刚才那一下成了没有」）。
       * @param {string} text 提示文案
       * @param {boolean} ok true=成功样式
       */
      setDeviceAuthNotice(text, ok) {
        this.deviceAuthNotice = String(text || '');
        this.deviceAuthNoticeOk = ok === true;
        if (this._deviceAuthNoticeTimer) clearTimeout(this._deviceAuthNoticeTimer);
        this._deviceAuthNoticeTimer = setTimeout(() => {
          this._deviceAuthNoticeTimer = null;
          this.deviceAuthNotice = '';
          this.publish();
        }, dshgp_SAVED_MSG_MS);
        this.publish();
      }

      /** 扫描本地仓库（列表只从 dsh-repo-index.jsonl 读取）。
       * rebuild=true：**离线重建索引**（扫描本地 .git，author 与离线账号 json 一致的登记，
       *   含本地新增，全程不联网）后再读回；缺省：直接读索引返回（不复扫、不联网）。 */
      async scanLocalRepos(path, rebuild, { silent = false } = {}) {
        if (!silent) { this.localLoading = true; this.publish(); }
        const r = await this.uiState.reload('repos', { path: path, rebuild: rebuild === true });
        this.localLoading = false;
        this.publish();
        // 列表先出（毫秒级快照），远端状态由后端后台补 —— 这里按 stale 自动重拉一次，
        //   用户不必手动刷新。只在 stale 时排一次，且同一时刻只排一个（防轮询风暴）。
        const payload = (r && r.ok) ? r.value : null;
        if (payload && payload.stale === true) this.scheduleReposReload();
        // 读取/扫描收尾后**自动补查未知远端状态**——列表里 liveSkipped（本地列表预算/
        //   熔断导致 SSH 探测跳过）的仓库，串行向后端补查（SSH 真源），结果追加写回索引，
        //   同时刷新本地列表的远端状态（remoteHead/ahead/behind/remoteHeadAt/synced）。
        void this.refreshUnknownRemote();
      }

      /**
       * 远端状态过期时，约一个后台补查周期后再拉一次列表（拿到 ahead/behind/分支）。
       * 只排一次：后端补查是单飞的，前端多排几次只会重复请求同一份快照。
       * @param {number} [delayMs] 延迟（默认 8s：覆盖一次 27 仓后台补查的常见耗时）
       */
      scheduleReposReload(delayMs) {
        if (this._reposReloadTimer) return;
        const wait = Number.isFinite(Number(delayMs)) && Number(delayMs) >= 0 ? Number(delayMs) : 8000;
        this._reposReloadTimer = setTimeout(() => {
          this._reposReloadTimer = null;
          void this.uiState.reload('repos');
        }, wait);
      }

      /** 读「已装依赖」面板数据（供状态工厂调用；组件不再自己 fetch）。 */
      loadNpmPackagesPayload(arg) {
        const dir = String((arg && arg.dir) || '').trim();
        return dshgp_getJson('/api/git-push/npm-packages' + (dir ? '?dir=' + encodeURIComponent(dir) : ''));
      }

      /** 读本地仓库列表（供状态工厂调用；不做字段写入，字段由 applyReposPayload 投影）。 */
      loadReposPayload(arg) {
        const a = arg || {};
        const p = String(a.path || '').trim();
        dshgp_localSet('dshgp-scan-path', p);
        const qs = '?rebuild=' + (a.rebuild ? '1' : '0') + (p ? '&path=' + encodeURIComponent(p) : '');
        // 与 register 里的 timeoutMs 同值：uiState 放宽了、fetch 不跟，30s 处仍会被打断
        return dshgp_getJson('/api/git-push/repos-local' + qs, dshgp_UI_REPOS_TIMEOUT_MS);
      }

      /**
       * 把 /repos-local 的返回投影到本类字段（幂等）。
       * 失败路径**不调用**它 ⇒ 上一次的列表继续显示（§四：失败不清空）。
       * 文案也只描述"读到了什么"，不再把失败写成 `❌ 读取失败: …` 塞进同一个字段 ——
       *   失败由 uiStatus('repos') 表达，界面据此渲染可重试的错误条。
       */
      applyReposPayload(payload) {
        const p = (payload && typeof payload === 'object') ? payload : null;
        if (!p) return;
        if (!p.ok) return;                       // 后端明确失败：保留旧列表，状态位由工厂记 error
        this.localPath = String(p.root || this.localPath || '');
        this.localRepos = Array.isArray(p.repos) ? p.repos : [];
        this.localMsg = this.localRepos.length
          ? (p.stale ? '读取到 ' : '读取到 ') + this.localRepos.length + ' 个仓库（' + (p.root || '') + '）'
            + (p.stale ? '；远端状态同步中…' : '')
          : '索引中没有本账号仓库: ' + (p.root || '');
      }

      /** 自动补查 liveSkipped（未知远端状态）仓库：串行走 /repos-local-refresh，更新列表条目。 */
      async refreshUnknownRemote() {
        if (this.refreshingRemote) return; // 防重入
        const skips = (this.localRepos || []).filter((r) => r.liveSkipped === true && r.path);
        if (!skips.length) return;
        this.refreshingRemote = true;
        try {
          const body = { repos: skips.map((r) => ({ name: r.name, path: r.path, branch: r.branch || '' })) };
          const res = await dshgp_postJson('/api/git-push/repos-local-refresh', body);
          const refreshed = (res && Array.isArray(res.refreshed)) ? res.refreshed : [];
          if (refreshed.length) {
            // 把补查结果合并进本地列表（按 name 匹配）
            const byName = new Map(refreshed.filter((r) => r.ok).map((r) => [r.name, r.remoteState || {}]));
            if (byName.size) {
              this.localRepos = (this.localRepos || []).map((r) => {
                const st = byName.get(r.name);
                if (!st) return r;
                return Object.assign({}, r, {
                  remoteHead: st.remoteHead ?? r.remoteHead,
                  ahead: st.ahead ?? r.ahead,
                  behind: st.behind ?? r.behind,
                  remoteHeadAt: st.remoteHeadAt ?? r.remoteHeadAt,
                  synced: st.synced ?? r.synced,
                  liveSkipped: false, // 补查完成，不再是未知
                });
              });
              this.publish();
            }
          }
        } catch { /* 补查失败静默（下次读取再补） */ }
        this.refreshingRemote = false;
      }

 /** 手动「扫描」= 独立进程后台离线扫描 + 只读新增 diff。
       *   流程：① POST repos-local-scan 让后端 spawn 独立进程（扫描中按钮禁用，不可重复点）；
       *        ② 循环 POST repos-local-scan-wait 等待「有新仓库」（非轮询，文件变化才唤醒）；
       *        ③ 每次只把新增仓库**追加**进列表（不全量重读），直到扫描 done；
       *        ④ done 后恢复按钮，最后按索引读一次对齐（收尾）。 */
      async startScan(path) {
        if (this.localScanning) return; // 扫描中不可重复点
        const p = String(path || '').trim();
        dshgp_localSet('dshgp-scan-path', p);
        this.localScanning = true;
        this.localMsg = '⏳ 扫描中…（后台独立进程，扫到一个追加一个）';
        this.publish();
        let seen = this.localRepos.length;
        let scanFinished = false; // 是否**真的收到**结束事件（轮次耗尽不算）
        let scanError = ''; // 后端报告的扫描进程启动失败/非零退出/提前结束
        let scanExited = false;
        try {
          const started = await dshgp_postJson('/api/git-push/repos-local-scan', { path: p });
          if (started && started.running && started.ok === false) {
            this.localMsg = '⚠️ ' + (started.error || '扫描进行中，不能重复扫描');
            this.localScanning = false;
            this.publish();
            return;
          }
          if (!started || started.ok === false) {
            this.localMsg = '❌ 扫描失败: ' + ((started && started.error) || '后端未启动扫描');
            this.localScanning = false;
            this.publish();
            return;
          }
          // 循环等待新增：每次 wait 挂起直到独立进程写了新进度（非轮询）。
          //   单请求超时显式给 dshgp_SCAN_WAIT_FETCH_MS（> 服务端挂起上限、≤ 默认超时），
          //   否则服务端还在挂起、前端先 abort，长轮询就成了假失败。
          for (let i = 0; i < dshgp_SCAN_WAIT_MAX_ROUNDS; i += 1) {
            const waitRes = await dshgp_postJson('/api/git-push/repos-local-scan-wait', { from: seen }, dshgp_SCAN_WAIT_FETCH_MS);
            const newest = (waitRes && waitRes.newest) || [];
            if (newest.length) {
              // 只追加新增：从索引取这几条详情（不全量重读列表）
              await this.appendScannedRepos(newest);
              seen += newest.length;
              this.localMsg = '⏳ 扫描中… 已发现 ' + seen + ' 个仓库';
              this.publish();
            }
            if (waitRes && waitRes.error) { scanError = String(waitRes.error); break; }
            // 推进只由「结束」这件事驱动：done 事件，或独立进程已退出（running=false）
            if (waitRes && waitRes.done) { scanFinished = true; break; }
            if (!waitRes || waitRes.running === false) { scanExited = true; break; }
            // waitRes.timeout && running → 服务端到点返回，属于正常「还没结束」，继续下一轮
          }
        } catch (e) {
          this.localMsg = '❌ 扫描失败: ' + (e && e.message || e);
          this.localScanning = false;
          this.publish();
          return;
        }
        this.localScanning = false;
        // 收尾：按索引读一次对齐（保证领先/落后等字段完整）
        await this.scanLocalRepos(p, false);
        // **轮次耗尽 != 扫描完成**：只等到循环上限却没收到 done/退出事件，必须如实报「未结束」
        //   而不是报「✅ 完成」（那是把超时当成功，等于把「事件永远不来」这个 bug 藏起来）。
        const failed = scanError || (scanExited ? '扫描进程提前退出，未完成扫描' : '');
        this.localMsg = failed
          ? '❌ 扫描失败: ' + failed
          : (scanFinished
            ? '✅ 扫描完成，读取到 ' + this.localRepos.length + ' 个仓库'
            : '⚠️ 扫描未收到结束事件（已等 ' + dshgp_SCAN_WAIT_MAX_ROUNDS + ' 轮），进度见 scan-live.json；可稍后刷新查看');
        this.publish();
      }

      /** 只把「新增仓库名」对应的条目追加进列表（增量，不全量重建）。 */
      async appendScannedRepos(names) {
        try {
          const indexRes = await dshgp_getJson('/api/git-push/repos-local');
          const all = (indexRes && Array.isArray(indexRes.repos)) ? indexRes.repos : [];
          const have = new Set(this.localRepos.map((r) => r.name));
          for (const n of names) {
            if (have.has(n)) continue;
            const hit = all.find((r) => r.name === n);
            if (hit) { this.localRepos = this.localRepos.concat([hit]); have.add(n); }
          }
        } catch { /* 读取失败保留已追加 */ }
      }

      /** 拉取云端仓库列表（/repos-cloud，token 列账号名下仓库）。 */
      async loadCloudRepos({ silent = false } = {}) {
        if (!silent) { this.cloudLoading = true; }
        this.cloudMsg = '';
        this.publish();
        try {
          const cloudRes = await dshgp_getJson('/api/git-push/repos-cloud');
          if (cloudRes && cloudRes.ok) {
            this.cloudRepos = Array.isArray(cloudRes.repos) ? cloudRes.repos : [];
            // 云端扫描同时写索引（后端 mergeCloudReposIntoIndex），提示已刷新条数
            const idxHint = cloudRes.indexUpdated ? '，索引已刷新 ' + cloudRes.indexUpdated + ' 条' : '';
            this.cloudMsg = '共 ' + this.cloudRepos.length + ' 个仓库（按最近更新排序）' + idxHint;
            // 云端获取后**重新读索引刷新本地列表**——后端已把云端仓库（含
            //   defaultBranch/pushedAt/visibility 云端真源）写进 dsh-repo-index.jsonl，
            //   侧边栏本地面板的远端状态（默认分支/云端更新/仅云端标记）随之更新。
            void this.scanLocalRepos(this.localPath, false);
          } else {
            this.cloudRepos = [];
            this.cloudMsg = '❌ ' + ((data && data.error) || '拉取失败');
          }
        } catch (e) {
          this.cloudRepos = [];
          this.cloudMsg = '❌ 拉取失败: ' + (e && e.message || e);
        }
        this.cloudLoading = false;
        this.publish();
      }

      /** 本地仓库手动 push（领先 + 工作树干净才允许，后端校验）。 */
      async pushLocalRepo(path) {
        this.repoBusy = dshgp_BUSY_PUSH + path;
        this.publish();
        let ok = false;
        let msg = '';
        try {
          const pushRes = await dshgp_postJson('/api/git-push/repo-push', { path, confirm: true });
          ok = !!(pushRes && pushRes.ok);
          if (ok) {
            msg = '✅ 推送成功 ' + path;
          } else {
            // 显示详细错误信息（含 ahead/behind）
            const err = (pushRes && (pushRes.error || (pushRes.push && pushRes.push.reason))) || '推送失败';
            const extra = [];
            if (pushRes && pushRes.ahead > 0) extra.push('领先 ' + pushRes.ahead);
            if (pushRes && pushRes.behind > 0) extra.push('落后 ' + pushRes.behind);
            msg = '⚠️ ' + err + (extra.length ? '（' + extra.join('，') + '）' : '');
          }
          this.localMsg = msg;
        } catch (e) {
          msg = '❌ 推送失败: ' + (e && e.message || e);
          this.localMsg = msg;
        }
        // push 反馈：行内绿/红醒目提示（成功/失败）
        this.repoFeedback = Object.assign({}, this.repoFeedback, { [path]: { ok, msg } });
        this.repoBusy = '';
        // 推送后自动刷新——本地仓库索引（后端维护 + 前列回读）与账号状态
        //   （推送到云端后凭据有效性/登录关系可能变化，一并刷新）。
        void this.scanLocalRepos(this.localPath); // 刷新领先/落后状态
        if (ok) void this.refresh('account'); // push 后刷新账号信息
        this.publish();
      }

      /** 本地仓库手动 commit（只提交不推送）——复用提交推送的本地提交审计。
       *  弹窗输入 commit message → POST /repo-commit → commitWithPreprocess(push:false)。
       *  精简返回：blocker → 「审计拦截」；warning → 附警告数；成功 → 「已提交 sha」。
       *  @param {string} path 仓库绝对路径
       */
      async commitLocalRepo(path) {
        const message = window.prompt('输入 commit message（本地提交；审计门禁通过才提交）：', '');
        if (message === null || !String(message).trim()) return; // 用户取消
        this.repoBusy = 'commit:' + path;
        this.publish();
        let ok = false;
        let msg = '';
        try {
          const res = await dshgp_postJson('/api/git-push/repo-commit', { path, message: String(message).trim(), confirm: true });
          // post 封装返回 {data, msg...} 或直出 body；data.ok 为准
          const resp = (res && res.ok !== undefined) ? res : (res && res.data ? res.data : res);
          if (resp && resp.ok) {
            ok = true;
            const warnCount = resp.warningCount || 0;
            msg = '✅ 已提交' + (resp.commitSha ? ' ' + resp.commitSha : '') + (warnCount ? '（⚠️ ' + warnCount + ' 条 warning，见审计）' : '');
          } else if (resp && resp.blocked) {
            const list = (resp.blockers && resp.blockers.length ? resp.blockers.slice(0, 2).join('；') : (resp.error || '审计拦截'));
            msg = '🚫 审计拦截：' + list;
          } else {
            msg = '⚠️ ' + (resp && resp.error ? resp.error : '提交失败');
          }
          this.localMsg = msg;
        } catch (e) {
          msg = '❌ 提交失败: ' + (e && e.message || e);
          this.localMsg = msg;
        }
        this.repoFeedback = Object.assign({}, this.repoFeedback, { [path]: { ok, msg } });
        this.repoBusy = '';
        void this.scanLocalRepos(this.localPath); // 提交后未提交数变化，刷新列表
        this.publish();
      }

      /**
       * 1.5.4：请求切换可见性——只记录待确认目标并弹**独立确认面板**（不直接调用后端）。
       * 真正切由 confirmVisSwitch 在用户点了「确认切换」后执行。
       * @param {string} fullName owner/repo
       * @param {string} target public | private
       */
      requestVisSwitch(fullName, target) {
        if (this.repoBusy) return; // 已有交互（clone/push/切换）进行中，不弹
        const cur = this.cloudRepos.find((x) => String(x.fullName || '') === fullName);
        this.visConfirm = { fullName, target, cur: cur && cur.private ? 'private' : 'public' };
        this.publish();
      }

      /** 1.5.4：弹窗「确认切换」——按 visConfirm 记录执行切换，结束后关闭面板。 */
      async confirmVisSwitch() {
        const v = this.visConfirm;
        if (!v) return { ok: false, error: '无待确认的切换' };
        const res = await this.switchVisibility(v.fullName, v.target);
        this.visConfirm = null;
        this.publish();
        return res;
      }

      /** 1.5.4：弹窗「取消 / 关闭」——丢弃待确认目标。 */
      cancelVisSwitch() {
        if (this.visConfirm) {
          this.visConfirm = null;
          this.publish();
        }
      }

      /**
       * 云端仓库私有/公开切换：POST repo-visibility（confirm 前置后端校验）。
       * 成功后就地更新列表该项（云端真源返回值）。
       * @param {string} fullName owner/repo
       * @param {string} target public | private
       * @returns {Promise<object>} 后端响应（{ok, visibility} 或 {ok:false, error}）
       */
      async switchVisibility(fullName, target) {
        const parts = String(fullName || '').split('/');
        const owner = (parts[0] || '').trim();
        const repo = (parts[1] || '').trim();
        if (!owner || !repo) return { ok: false, error: '仓库名格式应为 owner/repo' };
        this.repoBusy = dshgp_BUSY_VIS + fullName;
        this.publish();
        let res;
        try {
          res = await dshgp_postJson('/api/git-push/repo-visibility', { owner, repo, visibility: target, confirm: true });
        } catch (e) {
          res = { ok: false, error: (e && e.message) || '请求失败' };
        }
        this.repoBusy = '';
        if (res && res.ok) {
          // 就地更新列表该项（新数组引用触发订阅重渲染）
          const arr = Array.isArray(this.cloudRepos) ? this.cloudRepos.slice() : [];
          for (const repo of arr) {
            if (String(repo.fullName || '') === fullName) repo.private = res.visibility === 'private';
          }
          this.cloudRepos = arr;
          this.cloudMsg = '✅ 已切换为' + (res.visibility === 'private' ? '私有' : '公开') + '：' + fullName;
        } else {
          this.cloudMsg = '❌ 切换失败：' + ((res && res.error) || '未知错误') + '（' + fullName + '）';
        }
        this.publish();
        return res;
      }

      /** 云端仓库 clone：先弹目录选择器选目标目录，再预览，确认后才真正开始。 */
      cloneFlow(repo) {
        dshgp_browseOpen(null, (dir) => { void this.cloneCloudRepo(repo, dir); });
      }

      /**
       * 第一步：预览（不下载任何文件）。
       *
       * 此前点 clone 直接开下：用户既不知道总量（无从判断要等多久），也不知道
       * 体积守卫会跳过哪些文件。改为先预览、再确认。
       */
      async cloneCloudRepo(repo, dir) {
        this.clonePending = { repo, dir };
        this.cloudMsg = '正在读取仓库信息…';
        this.repoBusy = dshgp_BUSY_CLONE + repo;
        this.publish();
        try {
          // 把目标目录一并交给后端：后端据此回报 partial（「已存在且不完整」= 有进行中标记且无有效提交），
          //   前端才能在确认框里提示「续传 / 重来」。不传 dir 时 partial 恒为 false（后端不猜目录）。
          const pv = await dshgp_postJson('/api/git-push/clone-preview', { target: repo, dir });
          if (pv && pv.ok) {
            this.cloudMsg = '';
            this.clonePreview = pv;
          } else {
            this.cloudMsg = '❌ ' + ((pv && pv.error) || '预览失败');
            this.clonePending = null;
          }
        } catch (e) {
          this.cloudMsg = '❌ 预览失败: ' + (e && e.message || e);
          this.clonePending = null;
        }
        this.repoBusy = '';
        this.publish();
      }

      /** 第二步：点「开始克隆」后真正下载，并轮询进度直到结束。 */
      /**
       * 取消 clone 预览确认框（点「取消」）。
       *
       * 只清预览态与待办态，不做任何远端/磁盘操作——此时尚未开始下载。
       * 放在 Controller 而非组件里，是为了让「取消」也能顺带清 clonePending，
       *   否则残留的 clonePending 会让「确认其它仓库」拿到上一次的目标目录。
       */
      cancelPreview() {
        this.clonePreview = null;
        this.clonePending = null;
        this.publish();
      }

      async cloneConfirmed(restart = false) {
        const pend = this.clonePending;
        if (!pend) return;
        this.clonePreview = null;
        const { repo, dir } = pend;
        this.repoBusy = dshgp_BUSY_CLONE + repo;
        this.publish();
        // 克隆改为**后台 job**——repo-clone 立即返回 202 {async:true, jobId}，
        //   下载在后端继续跑。故此处不再 await 整个克隆，而是：
        //     ① 提交任务（拿 jobId；预检/互斥失败会同步回错，照实显示）
        //     ② 轮询 /clone-progress 驱动进度，直到 state 变 done 取终态
        //   判「卡死」仍看进度是否停滞（大文件慢传不该被杀），不用绝对超时。
        let pollTimer = null;
        const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
        // 终态收敛：把后端 cloneJobStatus() 的 done.result 转成用户文案。
        //   成败与成因仍由后端结构化给出（clone.js 的 cause/retriable），前端不猜文案。
        const renderResult = (res) => {
          if (res && res.ok) {
            // 如实报告被跳过的文件：否则用户以为克隆完整
            const skipped = res.skippedCount || 0;
            this.cloudMsg = '✅ 已克隆 ' + repo + ' → ' + (res.dest || dir)
              + (skipped > 0 ? '（已跳过 ' + skipped + ' 个超大文件）' : '');
          } else {
            const msg = (res && res.error) || '克隆失败';
            const extra = res && res.cleaned && res.retriable === true
              ? '（半成品已自动清理，可直接重试）'
              : '';
            this.cloudMsg = '❌ ' + msg + extra;
          }
        };
        // 轮询：① 更新进度条 ② 检测终态（running → done）后收尾。
        //   consume=true 让后端取走终态，避免下次打开面板读到上次结果。
        const poll = async () => {
          try {
            const st = await dshgp_getJson('/api/git-push/clone-progress');
            if (st && st.state === 'running' && st.progress) {
              this.cloneProgress = st.progress;
              this.publish();
            } else if (st && st.state === 'done') {
              // 任务已结束：先取终态再 consume 清掉（顺序反了会读到空）
              const fin = await dshgp_getJson('/api/git-push/clone-progress?consume=1');
              stopPoll();
              renderResult(fin && fin.result ? fin.result : (st.result || null));
              this.cloneProgress = null;
              this.clonePending = null;
              this.repoBusy = '';
              this.publish();
            } else if (st && st.state === 'idle') {
              // 既非 running 也非 done：任务已消失（进程重启等）——不能永远转圈
              stopPoll();
              this.cloudMsg = '⚠️ 克隆任务已不存在（可能插件进程重启过），请重新发起';
              this.cloneProgress = null;
              this.clonePending = null;
              this.repoBusy = '';
              this.publish();
            }
          } catch { /* 轮询失败不中断克隆本身 */ }
        };
        pollTimer = setInterval(() => { void poll(); }, 1000);
        void poll();
        try {
          // 提交即返回（很快）；超时不必再放到 30 分钟——提交本身不下载。
          // SUBMIT_TIMEOUT_MS 是「提交请求」的超时（不是下载超时）：提交只建后台任务，
          //   故远小于下载/轮询类超时；提取为命名常量以免被当作裸魔数。
          const SUBMIT_TIMEOUT_MS = 60_000;
          // history：勾选框的值（null=未表态则不传字段，跟随后端默认 true；取消勾选 ⇒ 显式传 false 退回整树快照）
          const submit = await dshgp_postJson('/api/git-push/repo-clone', { target: repo, dir, confirm: true, history: this.cloneHistory === false ? false : true, restart: restart === true }, SUBMIT_TIMEOUT_MS);
          if (submit && submit.async === true) {
            // 已转后台：进度与终态交给轮询，这里只提示「已开始」
            this.cloudMsg = '⏳ 克隆已在后台运行：' + repo + ' → ' + (submit.dest || dir);
            this.publish();
          } else {
            // 未转后台 = 提交阶段就失败（预检/互斥/参数）——同步回错，照实显示并收尾。
            //   兼容后端降级为同步返回（老版本/未来改动）的情形。
            stopPoll();
            renderResult(submit);
            this.cloneProgress = null;
            this.clonePending = null;
            this.repoBusy = '';
            this.publish();
          }
        } catch (e) {
          stopPoll();
          this.cloudMsg = '❌ 克隆失败: ' + (e && e.message || e) + '（可直接重试——半成品已自动清理）';
          this.cloneProgress = null;
          this.clonePending = null;
          this.repoBusy = '';
          this.publish();
        }
      }

      /** 审计 tab 顶部即时反馈（区别于设置 tab 的 flashSaved）。 */
    /* ─── 第 13/14 片 · Controller 动作注入（接 controller.js 的类体，方法声明不可拆出类外） ─────────────────── */
      setStatus(msg) {
        this.statusMsg = String(msg || '');
        if (this.statusTimer) clearTimeout(this.statusTimer);
        this.statusTimer = setTimeout(() => {
          this.statusMsg = '';
          this.publish();
        }, dshgp_SAVED_MSG_MS);
      }


      /**
       * 前端设置写入通用入口（统一三件事：标记 editedKeys 防异步 GET 旧值弹回
       *   → publish 让 UI 立即反映 → persistSetting 走 HTTP 落盘 config.json）。
       * @param {string} key 设置键
       * @param {unknown} value 值
       * @param {string} okMsg flashSaved 成功文案（空=静默）
       */
      commitSetting(key, value, okMsg = '') {
        this.editedKeys.add(key);
        this.publish();
        this.persistSetting(key, value, okMsg);
      }

      /**
       * 设置持久化统一入口（**零 scope.set**，单通道走 host HTTP /settings-set → 写插件私有
 * config.json）。彻底移除 scope.set：
       *   ① scope.set 会把设置写进公共 settings.yaml（跨实例写锁竞争 + isLoopback=memory 陷阱）；
       *   ② loopback 直连时 scope.set 会写公共 yaml、反代时 memory 不落盘——两条路都不对，
       *      HTTP settings-set 与访问方式无关、无宿主锁竞争、重启从文件读回，是唯一可靠通道。
       * @param {string} key 设置键
       * @param {unknown} value 值
       * @param {string} okMsg flashSaved 成功文案（空=静默）
       */
      persistSetting(key, value, okMsg = '') {
        // 凭据防线（第三层）：凭据键**绝不发送脱敏值/空值**——防止把回显用的
        //   「ghp_…XYZ」这类打码串写回 config.json 覆盖真凭据（服务端 persistGithubToken/
        //   persistSshPub 另有 isMaskedValue 拦截，这里是 UI 侧提前拦住不发请求）。
        if (key === 'githubToken' || key === 'sshPub') {
          const sv = String(value ?? '').trim();
          if (!sv) return Promise.resolve(false);           // 空值：不动该键（留空=保持不变）
          if (sv.includes('…') || sv.includes('****') || /^gh[pous]_…/.test(sv)) {
            this.failed = true;
            this.flashSaved('❌ 拒绝写入：这是脱敏显示值，请输入完整凭据');
            this.publish();
            return Promise.resolve(false);
          }
        }
        // UI 提交调试日志（浏览器控制台可见；服务端另有 settings-ui.log 持久留痕）
        if (typeof console !== 'undefined' && console.debug) {
          try { console.debug('[dsh-git-push] UI 提交', key, '=', String(value).slice(0, dshgp_LOG_TRUNCATE) + (String(value).length > dshgp_LOG_TRUNCATE ? '…' : '')); } catch { /* 控制台不可用时跳过调试输出 */ }
        }
        // 返回 promise<boolean>：调用方若需要「先确认成功再提示」就 await 它。
        //   多数调用方（开关/下拉）不 await —— 它们只关心最终状态，失败时 UI 有 failed 标记；
        //   凭据保存（save）必须 await，否则会先弹「已保存」再失败，误导用户（外部报告已实测踩到）。
        return dshgp_postJson('/api/git-push/settings-set', { key, value }).then((data) => {
          if (data && data.ok) {
            if (okMsg) this.flashSaved(okMsg);
            return true;
          }
          this.failed = true;
          this.publish();
          return false;
        }).catch(() => {
          this.failed = true;
          this.publish();
          return false;
        });
      }

      /**

      /**
       * 注入总开关（写回 injectSystemPrompt；默认开）。
       * 关 = host 侧 systemPrompt 段全部返回空串 + 上下文注入不注入；
       *   开 = 功能用法/README 提醒走系统提示词，环境（工作区/工具/skill 入口）走上下文首条注入。
       */
      toggleInjectSystemPrompt(checked) {
        this.injectSystemPrompt = !!checked;
        // 走 commitSetting 公共入口（自动含 editedKeys 标记 + publish + persistSetting）；
        //   此前漏了 editedKeys 标记，loadSettingsFromHttp 异步 GET 可能用旧值把它覆盖回去
        this.commitSetting('injectSystemPrompt', this.injectSystemPrompt, this.injectSystemPrompt
          ? '✅ 已开启：注入系统提示词/上下文'
          : '✅ 已关闭：不注入');
      }

      /**
       * 设置项的通用提交入口（下拉/数字/开关都走这里）。
       * 更新本地镜像 → 走 commitSetting（HTTP settings-set → config.json）→ 即时反馈。
       * @param {string} key preCommitEnabled|pushMethod|pushGate|maxCloneFileMB|cloneConcurrency|autoPush*
       * @param {unknown} value 新值
       */
      setAdvanced(key, value) {
        const ok = /^(preCommitEnabled|maxCloneFileMB|cloneConcurrency|pushMethod|pushGate|autoPushEnabled|autoPushTriggerText|autoPushScope)$/.test(key);
        if (!ok) { this.setStatus('❌ 未知设置键: ' + key); return; }
        const numKeys = { maxCloneFileMB: 1, cloneConcurrency: 1 };
        const boolKeys = { pushGate: 1, autoPushEnabled: 1, preCommitEnabled: 1 };
        const enumKeys = { pushMethod: ['ssh', 'api', 'auto'], autoPushScope: ['session', 'all'] };
        let v = value;
        if (boolKeys[key]) v = value === true;
        else if (numKeys[key]) v = Number(value) || 0;
        else if (enumKeys[key]) {
          const allowed = enumKeys[key];
          v = allowed.includes(value) ? value : this[key];
          if (v !== value) { this.setStatus('❌ 非法取值: ' + value); return; }
        } else v = String(value ?? '');
        this[key] = v;
        this.commitSetting(key, v, '✅ ' + key + ' 已保存，下次生效');
      }

      edit(text) { this.text = String(text || ''); this.failed = false; this.publish(); }
      editSsh(text) { this.sshPub = String(text || ''); this.failed = false; this.publish(); }
      editEmail(text) { this.sshEmail = String(text || ''); this.failed = false; this.publish(); }

      /** 保存 token / 公钥到插件配置（settingsScope）。 */
      async save() {
        const raw = this.text.trim();
        const pub = this.sshPub.trim();
        if ((!raw && !pub) || this.saving) return;
        this.saving = true;
        this.failed = false;
        this.publish();
        try {
          // 凭据持久化走 persistSetting（纯 HTTP /settings-set → 服务端
          //   writeSettingsKey 写 config.json + persistGithubToken/persistSshPub 落插件目录，
          //   不 scope.set——scope.set 会把凭据写进公共 settings.yaml 明文，反代下还不落盘）。
          // 先**等**两次写入各自有结果，再决定提示什么。
          //   旧实现不 await 就 flashSaved('✅ 凭据已保存')：写失败（如桌面端 403）时
          //   用户先看到成功、随后才看到失败，正是「已保存但没生效」这一误解的来源。
          const writeResults = [];
          if (raw) writeResults.push(await this.persistSetting('githubToken', raw));
          if (pub) writeResults.push(await this.persistSetting('sshPub', pub));
          const allOk = writeResults.length > 0 && writeResults.every((okFlag) => okFlag === true);
          this.text = '';
          this.sshPub = '';
          this.saving = false;
          // 保存后**刷新凭据与密钥的「已填写」状态**——此前只在写入 token 时本地置位
          //   tokenConfigured、sshConfigured 从不置位（保存公钥后徽标仍显示未填写），且本地置位
          //   无法反映服务端规范化/落盘失败。统一走 refresh('account') 从 account-status 真源读回。
          //   顺序：先给保存结果提示，再异步读回状态（读回过程不遮挡保存反馈）。
          if (allOk) {
            this.flashSaved('✅ 凭据已保存');
          } else {
            this.failed = true;
            this.flashSaved('❌ 保存失败：请求未写入（详情见 http-rejects.log / settings-ui.log）');
          }
          await this.refresh('account');
        } catch (_e) {
          this.saving = false;
          this.failed = true;
        }
        this.publish();
      }

      discard() { this.text = ''; this.sshPub = ''; this.failed = false; this.publish(); }

      /** 一键生成 SSH 密钥对（/gen-ssh-key）：公钥保存到 sshkey 并复制。 */
      async genKey() {
        const email = this.sshEmail.trim();
        if (!email || this.genKeying) return;
        this.genKeying = true;
        this.genKeyError = '';
        this.publish();
        try {
          const genRes = await dshgp_postJson('/api/git-push/gen-ssh-key', { email });
          if (genRes && genRes.ok && genRes.pub) {
            this.sshPub = genRes.pub;
            this.publish();
            await dshgp_copyText(genRes.pub);
            this.genKeying = false;
            this.flashSaved('✅ 公钥已生成：已填入 SSH 公钥框并复制到剪贴板');
          } else {
            this.genKeying = false;
            this.genKeyError = (genRes && genRes.error) || '生成失败';
            this.publish();
          }
        } catch (e) {
          this.genKeying = false;
          this.genKeyError = '生成失败: ' + (e && e.message || e);
          this.publish();
        }
      }

      /** 挂到槽系统的 hooks（供组件注入）。 */
      inject() {
        return {
          hooks: { gitPushCard: this.store },
          edit: (text) => this.edit(text),
          editSsh: (text) => this.editSsh(text),
          editEmail: (text) => this.editEmail(text),
          save: () => { void this.save(); },
          discard: () => this.discard(),
          genKey: () => { void this.genKey(); },
          // 动作必须在这里暴露：页面 props 来自 inject()，漏了会让 onChange 调到 undefined
          togglePreCommit: (checked) => this.setAdvanced('preCommitEnabled', checked === true),
          toggleInjectSystemPrompt: (checked) => this.toggleInjectSystemPrompt(checked),
          setAdvanced: (key, value) => this.setAdvanced(key, value),
          // 统一刷新入口（参数控制刷哪部分）——设置 / 账号 / 本地仓库 / 云端
          refresh: (parts, opts) => { void this.refresh(parts, opts); },
          // §三：面板重建（切 tab 重挂载）后——①补读"没读过/已过期"的资源（幂等，不制造请求风暴）
          //   ②按当前值重放显示态（R3）。两个动作都不产生重复请求。
          panelRebuilt: () => {
            void this.uiState.ensureFresh(['settings', 'account', 'npm']);
            this.uiState.markRebuilt();
          },
          // §四：某资源读取失败后的重试入口（不清空已有内容，只重读它）
          retryResource: (name) => { void this.uiState.reload(name); },
          // npm 子页「已装依赖」：按目录重读（数据归工厂，组件不再自己 fetch）
          reloadNpmPackages: (dir) => { void this.uiState.reload('npmPackages', { dir: dir || '' }); },
          refreshAccount: () => { void this.refresh('account'); }, // 离线读 json（启动/push后/渲染）
          recheckAccount: () => { void this.recheckAccount(); }, // 在线校验写 json（「重新检测」）
          // npm 账号：与 GitHub 账号**同一套注入与语义**（离线刷新 / 在线校验 / 名下包列表）
          refreshNpmAccount: () => { void this.refreshNpmAccount(); },
          recheckNpmAccount: () => { void this.recheckNpmAccount(); },
          refreshNpmOwned: () => { void this.loadNpmOwned(); },
          installNpmPackage: (opts) => { void this.installNpmPackage(opts); },
          // 安装交互四段（入口/选择/进度/回执）——与 GitHub 克隆同款注入
          openInstallFlow: (pkg) => this.openInstallFlow(pkg),
          chooseInstallDir: () => this.chooseInstallDir(),
          confirmInstallGlobal: () => this.confirmInstallGlobal(),
          cancelInstallDialog: () => this.cancelInstallDialog(),
          // 账号卡片：本地/云端 动作
          scanLocalRepos: (path, rebuild) => { void this.refresh('repos', { path, rebuild }); },
          startScan: (path) => { void this.startScan(path); }, // 扫描按钮：独立进程后台扫描 + 逐条追加
          loadCloudRepos: () => { void this.refresh('cloud'); },
          pushLocalRepo: (path) => { void this.pushLocalRepo(path); },
          commitLocalRepo: (path) => { void this.commitLocalRepo(path); }, // 本地 commit（走 commitAndPush 门禁链路）
          cloneFlow: (repo) => this.cloneFlow(repo),
          requestVisSwitch: (fullName, target) => this.requestVisSwitch(fullName, target), // 弹独立确认面板（1.5.4）
          confirmVisSwitch: () => { void this.confirmVisSwitch(); },
          cancelVisSwitch: () => { this.cancelVisSwitch(); },
          cloneConfirmed: () => { void this.cloneConfirmed(); }, // 预览确认框「开始克隆」
          // 预览框勾选「带真实历史」：只改本地选择并重绘，真正的参数在提交时随 history 一起发出
          setCloneHistory: (v) => { this.cloneHistory = (v === true); this.publish(); },
          cancelPreview: () => { this.cancelPreview(); },        // 预览确认框「取消」
        };
      }
    }

    const inject = ['slots'];

    /* ─── 第 14/14 片 · 收尾：注册 settings.section + factory 返回（必须末片） ─────────────────── */
    function apply(ctx) {
      // 【常驻诊断 · 前端接线失败可见化】apply 整体包一层 try/catch，把真实异常打到控制台。
      //   背景：cordis 只把失败的 client entry 标成 failed（页面仅显示
      //   `web boot: 1 entry did not activate` / `dsh-git-push: failed`），真实异常既不进页面、
      //   也不进宿主日志——本次 0.2.0 适配就是靠这层 console.error 才定位到
      //   `cannot get property "settingsScope" without inject`（读未 inject 的服务属性会抛）。
      //   保留为常驻诊断（不是临时探针）：任何未来的接线异常都会直接出现在浏览器控制台。
      try {
      // 版本兼容自动切换（2.3.0）：DSH 0.2.0 移除了 client 注入服务 settingsScope，
      //   声明依赖会导致 entry pending（waiting for service: settingsScope）→ 插件不激活。
      //   git-push 设置/凭据真源早已全链路走 HTTP（settings-bridge → config.json），
      //   scope 仅剩「订阅 + 初值兜底」（零 scope.set），故特性检测自动切换：
      //   有真 scope（0.1.6）用它；没有（0.2.0）用空 fallback（快照空 → 全走 HTTP，行为一致）。
      // 【2.3.0 修复】必须用 ctx.get() 防御式读取：cordis 里「读未 inject 的服务属性」会直接抛
      //   `cannot get property "settingsScope" without inject`（实测：直接写 ctx.settingsScope
      //   会让 0.2.0 上 client entry 激活失败 → 页面报 web boot: dsh-git-push: failed）。
      //   外面再包一层 try/catch：ctx.get 本身在个别宿主实现里也可能抛（1.0.10 回归不变量：
      //   「ctx.get 抛错不崩」），两层防护保证任何宿主形态下 apply 都不因此中断。
      let settingsScope;
      try {
        settingsScope = typeof ctx.get === 'function' ? ctx.get('settingsScope') : undefined;
      } catch {
        settingsScope = undefined;
      }
      const scope = settingsScope
        ? settingsScope.bind({ namespace: SETTINGS_NS })
        : { subscribe: () => () => {}, getSnapshot: () => ({ value: undefined }) };
      const controller = new dshgp_Controller(scope);
      const store = controller.store;
      // 首屏只预读账号信息 / 设置 / npm（首屏必需），**不在启动时读本地仓库列表**。
      //   仓库列表改为按需加载：进入本地仓库面板点「重新检测 / 扫描」，或面板自身的加载入口
      //   触发 scanLocalRepos。以前每次 apply 都顺带读一次列表（repos-local → 读索引 + stale
      //   时后台补远端），在仓库多的环境会拖慢页面刷新；列表有独立加载态，不读不影响首屏。
      // ── R2：读回早于首次渲染 ──
      //   首屏必需资源（设置/账号/npm）由状态工厂 loadAll 一次读齐；读齐前 SectionPage
      //   渲染骨架而不是"默认值当成事实"的内容。
      //   仍然不 await：cordis apply 有激活超时预算，长 await 会让整个插件激活失败。
      void controller.uiState.loadAll({ names: controller.uiFirstPaintNames });
      // uSES 桥：SnapshotStore 是裸 observable，用 useSyncExternalStore 自建 selector hook
      const useCardState = (selector) => {
        const snap = react.useSyncExternalStore(store.subscribe, store.getSnapshot);
        return selector ? selector(snap) : snap;
      };
      // 统一 props：组件层不感知 controller，全走 store + 动作注入
      const makeProps = (state) => Object.assign({ state, useGitPushCard: useCardState }, controller.inject());
      function SectionPage() {
        const state = useCardState((s) => s);
        if (!state.available) return null;
        // R2 门禁：首屏必需资源未读齐 ⇒ 骨架（明确"正在读"），绝不渲染默认值冒充事实
        if (!state.uiReady) return jsx.jsx(dshgp_LoadingSkeleton, {});
        const props = makeProps(state);
        return jsx.jsx(dshgp_GitPushPage, props);
      }
      // 只注册 settings.section（独立侧边栏页）；settings.plugin.item（插件配置卡）已删除
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'dsh-git-push',
        order: 40,
        label: () => 'Git 提交推送',
      }, () => react.createElement(SectionPage, null)));
      } catch (e) {
        // 【常驻诊断】真实异常进控制台（页面只显示 "dsh-git-push: failed"，看不出原因）
        console.error('[dsh-git-push] client apply 失败：', (e && (e.stack || e.message)) || String(e));
        throw e;
      }
    }

    exports.NS = NS;
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});