/**
 * 插件入口层 · apply（插件装载入口）
 *
 * 宿主加载插件时调用：注册配置 schema、注册工具、注册 HTTP 路由、注册注入钩子。
 * 本模块只做「注册编排」，具体处理逻辑在 handlers.js，工具声明在 tools.js。
 */

import { VERSION } from '../self/index.js';
import { persistGithubToken, persistSshPub, credentialsDir } from '../git/index.js';
import { createEnvInjectionText, collectToolPaths, mapWorkspaceDirs } from '../context/index.js';
import { workspacePathsInjectionText } from '../core/workspace-paths.js';
import { defaultConfig, resolveConfig } from '../client/index.js';
import { primeCommitContributions } from '../preprocess/providers.js';
import {
  loadCreateUserMessage,
  loadDefineTool,
  registerTools,
  registerContext,
  registerHttp,
  registerPreStepInjection,
} from '../plugin/index.js';
// 【DSH 0.2+ / 0.3 SettingsForms 适配】宿主删除了 settings.register / get，命名空间由 Loader
//   条目派生，schema 来自本入口导出的真实 Config。现代宿主下不调用 configure()/describe()：
//   设置真源是私有 config.json，Config 没有 volatile 字段，Host 不会自动生成设置页。
//   GIT_PUSH_SETTINGS_NS 与 Config 只用于保留 0.1.x register 宿主的兼容分支。
import { GIT_PUSH_SETTINGS_NS } from './constants.js';
import { PREPROCESS_API_PREFIX, adaptHttpHandler } from './http-handlers.js';
import { readSettings, applySettingsToCfg, writeSettingsKey } from './settings-bridge.js';
import { FUNCTION_USAGE_HINT, README_CHECK_HINT, buildIdentityInjectionText } from './inject-text.js';
import { Config } from './schema.js';
// 提交前预处理开关的生效值
import { resolvePreCommitEnabled } from '../commit-push/pre-commit-engine.js';
import { callTool } from './tool-call.js';
import { listTools } from './tools.js';
import { registerSlashCommands } from './slash-commands.js';
import { registerAutoPush } from '../plugin/auto-push.js';
import { join } from 'node:path';
import {
  buildFailureReport,
  checkHostCompatibility,
  configWorkspaceRoot,
  emitCompatReport,
  getHostLogger,
} from './host-compat.js';

/** 系统提示词注入段的排序号（越大越靠前；同段位相对顺序固定）。 */
// 运行环境段（ORDER_ENV=980）迁出 systemPrompt → 改用上下文注入
//   （agent/pre-step，registerPreStepInjection，见下方 2.5 步）；systemPrompt 只留三段。
const ORDER_USAGE = 990;        // 功能用法（工具清单 + 凭据托管说明）
const ORDER_README_CHECK = 991; // 提交前必须核对 README 的提醒
const ORDER_IDENTITY = 992; // 身份告知（避免 AI 猜错项目归属）

/**
 * 插件应用入口（DSH 调用）。
 *
 * 启动顺序刻意是「先自检，后接线」：
 *   预检不调用任何会改变宿主状态的方法；缺少必需能力时不触碰 tools/settings/webServer，
 *   接线阶段任何同步/异步异常都转成 failed 报告并安全返回，不冒泡回 Host 启动链路。
 * @param {object} ctx DSH 上下文（提供 inject / tools / http / log）
 * @param {object} [config] 插件配置
 */
export async function apply(ctx, config = {}) {
  const workspaceRoot = configWorkspaceRoot(config);
  const logger = getHostLogger(ctx);
  let preflight;
  try {
    preflight = await checkHostCompatibility(ctx, {
      logger,
      loadDefineTool,
      loadCreateUserMessage,
    });
  } catch (error) {
    const failed = buildFailureReport(error, { stage: 'preflight' });
    emitCompatReport(failed, { logger, workspaceRoot });
    return undefined;
  }

  const { report } = preflight;
  if (!report.ok) {
    emitCompatReport(report, { logger, workspaceRoot });
    return undefined;
  }

  try {
    await applyInternal(ctx, config, preflight);
    const wired = { ...report, stage: 'wired', checkedAt: new Date().toISOString() };
    emitCompatReport(wired, { logger, workspaceRoot });
  } catch (error) {
    const failed = buildFailureReport(error, { preflight, stage: 'wiring' });
    emitCompatReport(failed, { logger, workspaceRoot });
  }
  // Cordis 的 apply 只能返回 disposer / Promise / undefined；任何分支都不把错误抛回启动链路。
  return undefined;
}

/**
 * 内部接线；只会在预检通过后由 apply 调用。
 */
async function applyInternal(ctx, config, preflight) {
  const cfg = resolveConfig(config);
  // 各在位 provider 声明的「提交工具参数」贡献：注册工具前预热一次，
  //   之后注册表（同步）与工具调用都读同一份缓存 ⇒ 宿主不需要知道任何实现参数名。
  await primeCommitContributions();
 // 【原实现·历史】早前以为 ctx.log 是服务属性、未 inject 直读会抛，故改用 ctx.get('log')：
  // "cannot get property \"log\" without inject" 导致插件树加载失败、实例退出。
  //   实测（0.1.6 / 0.2.0）宿主并无 log 服务 → 该读法恒 undefined（见下方修正）。
  // 【修复】日志句柄：cordis 的 logger 是**内置属性** `ctx.logger`，不是服务——
  // 修复背景：排查后台 job 降级时发现**降级原因完全看不到**——
  //   插件所有日志被静默丢弃（ctx.get('log') 恒 undefined），故与 job 修复一并处理。
  //   宿主（0.1.6 与 0.2.0 均实测）**没有名为 log 的服务**，`ctx.get('log')` 恒 undefined，
  //   于是插件所有日志（接线信息、job 降级原因）被静默丢弃、排障时什么都看不到。
  //   改为优先取内置 logger（属性读取包 try/catch 兜底），再退回 get('log') 兼容旧宿主。
  const log = getHostLogger(ctx);
  const readService = (name) => {
    try { return ctx?.get?.(name); } catch { return undefined; }
  };
  const env = {
    version: VERSION,
 // 【修复 】ctx.workspaceRoot 同为 cordis 服务属性，直读抛 without inject；
    // 与 ctx.log 一样改 ctx.get() 防御式读取（缺失返回 undefined，回退到空串）。
    workspaceRoot: config.workspaceRoot || readService('workspaceRoot') || '',
    extraRepos: String(config.extraRepos || '').split(',').map((str) => str.trim()).filter(Boolean),
    extraReposFile: String(config.extraReposFile || ''),
  };

  // 1) agent 工具：ctx.inject(['tools']) → get('tools').register(defineTool(spec))
  //    defineTool 已由预检加载；缺失时预检 blocked，不会走到这里。
  const defineTool = preflight.defineTool;
  // 宿主官方后台 job 服务（dsh-jobs-local）：ctx.get 防御式读取，缺失时 git_commit_push 同步执行
  const jobs = readService('jobs');
  // fs 服务上下文（用于给宿主观测台账补发「已读」事件，见 lib/fs/observe.js）——
  //   必须走 ctx.inject(['fs'])：project 内直接 ctx.get('fs') 会抛 "without inject"（本文件早前踩过）。
  let fsCtx = null;
  try {
    ctx.inject(['fs'], (c) => { fsCtx = c; });
  } catch { fsCtx = null; }
  const toolCount = registerTools(ctx, {
    defineTool,
    tools: listTools(cfg),   // 传 cfg：函数形态的 params 按当前配置求值
    // ↑ 之前必须先 await 预热：工具签名里的 provider 贡献参数要**同步**读缓存（providerCommitContributions）
    // 透传 exec（宿主执行工具时注入 exec.agent）——callTool 用它作 jobs.start 的
    //   owner（owner 对上了 scoped job 控制器才会放行，否则 start 抛 no controller serves）。
    //   末位透传 fsCtx：工具成功后据此补发 fs/observed（actor=本次 exec ✓）
    invoke: (toolName, args, exec) => callTool(toolName, args, env, cfg, log, jobs, exec, fsCtx),
    log,
  });

  // 2) 系统提示词注入：callback 体内必须调用 section()（返回值不是注册）；text 必须同步
  //
  // 改造：总开关 injectSystemPrompt（侧边栏可勾，默认开）控制整组注入；
  // 环境段迁出：运行环境（工作区目录 + 工具安装路径 + skill 总入口）改走
  //   上下文注入（agent/pre-step，见下方 2.5 步），systemPrompt 只留三段：
  //   ①功能用法（990，每个工具怎么用 + 凭据由插件托管，治「不用插件到处找凭据」）
  //   ②提交前 README 提醒（991）+ 开发者要求清单（992，挂审计子开关）
  //   只注入目录/路径级信息，不注入 skill 正文、不列 skill 文件清单。
  //
  // 环境注入惰性缓存：探测（which + git rev-parse）是同步 spawn，首次注入时算一次，
  //   避免每次读上下文都 spawn 一轮；开关切换时清缓存重算。
  // 缓存按 root 键化（Map<root, text>）——注入 cwd 现在优先取**会话工作区**
  //   （agent.session.header.cwd），不同会话/agent 的工作目录不同，不能共用单条缓存。
  let envInjectCache = null;
  // @param {string} [cwdOverride] 会话工作区（agent.session.header.cwd，宿主 sandbox-policy 同源真源）；
  //   空 = 回退宿主全局 workspaceRoot（=DSH 安装根）
  const envInjectText = (cwdOverride) => {
    if (!cfg.injectSystemPrompt) return '';
    const root = cwdOverride || env.workspaceRoot || process.cwd();
    // AI 自设工作区（可多个）优先于会话 cwd：会话 header 里可能是**陈旧路径**（实测注入出
    //   0.1.6-alpha.1 的旧工作区 ✗）⇒ 有自设就显示自设那份（这就是「AI 自己提醒自己」的实际作用 ✓）
    const aiPaths = workspacePathsInjectionText();
    // 缓存键必须带上自设清单：否则改完清单后注入不刷新 ✗（同一 root 会命中旧缓存）
    const cacheKey = aiPaths ? `${root}\u0000${aiPaths}` : root;
    if (envInjectCache instanceof Map && envInjectCache.has(cacheKey)) return envInjectCache.get(cacheKey);
    let text = '';
    try {
      // 工具清单：lib/tool-probes.json 模板（只 key，跨平台裸名）→ which/where 实测
      //   （Windows 自动补 .exe）→ 结果落盘运行目录 <配置目录>/tools.json
      //   （工具为 key、值为本机实测路径，不入库、可热改）。
      const toolsFile = join(credentialsDir({ workspaceRoot: env.workspaceRoot }), 'tools.json');
      const tools = collectToolPaths(null, { resultFile: toolsFile });
      // cwd 一并传 root：git 根探测 / 子目录列举都发生在会话工作区，而不是宿主进程 cwd
      const workspace = mapWorkspaceDirs({ workspaceRoot: root, cwd: root });
      text = createEnvInjectionText({
        cwd: root,
        projectRoot: workspace.projectDir || root,
        tools,
        workspace,
      });
    } catch (e) {
      // 探测失败降级为静态工具清单（注入不因探测异常而中断）
      log?.warn?.(`环境注入探测失败，降级静态清单：${e?.message || e}`);
      text = createEnvInjectionText({ cwd: root, projectRoot: root });
    }
    // 自设工作区块放在**最前**：AI 每轮先看到自己登记的路径 ✓
    //   同时把基座里的会话 cwd 行标注为「仅兜底」——它取自会话文件，实测可能是陈旧路径 ✗，
    //   不标注就会与上方自设清单并存、继续误导（两处表达同一事实 ⇒ 必须区分主次）
    if (aiPaths && text) {
      text = text.replace(/^- 当前工作目录 cwd：/m, '- 会话 cwd（仅兜底，可能陈旧；以本段上方的「AI 自设工作区」为准）：');
      text = `${aiPaths}\n${text}`;
    }
    if (!(envInjectCache instanceof Map)) envInjectCache = new Map();
    envInjectCache.set(cacheKey, text);
    return text;
  };

  const sectionCount = registerContext(ctx, {
    sections: [
      // 功能用法（插件每个工具怎么用 + 凭据托管说明）
      { name: 'dsh-git-push-usage', order: ORDER_USAGE, text: () => (cfg.injectSystemPrompt ? (cfg.injectUsageText || FUNCTION_USAGE_HINT) : '') }, // injectUsageText 配置覆盖默认注入文本
      { name: 'dsh-git-push-readme-check', order: ORDER_README_CHECK, text: () => (cfg.injectSystemPrompt ? README_CHECK_HINT : '') },
      // 身份告知注入（只受「注入系统提示词」总开关控制）
      { name: 'dsh-git-push-identity', order: ORDER_IDENTITY, text: () => (cfg.injectSystemPrompt ? buildIdentityInjectionText() : '') },
    ],
    log,
  });

  // 2.5) 上下文注入（agent/pre-step）：环境信息（工作区目录 + 工具安装路径 + skill 总入口）
  //   每个 agent 首次 step 注入一次 user 消息（参考 dsh-skill-scoreboard v1.4.0 时机与形态：
  //   WeakSet 防重复 + createUserMessage 追加 + source 标记 plugin instructions）。
  //   总开关 injectSystemPrompt 同时门控（关=完全不注入，含此通道）。
  // 可选能力缺失时明确跳过，而不是让注册函数在内部抛错或静默半接。
  const preStepWired = preflight.canInjectPrompt
    ? registerPreStepInjection(ctx, { envInjectText, log, createUserMessage: preflight.createUserMessage })
    : false;

  // 3) HTTP API：ctx.inject(['webServer']) → register({kind:'prefix', path, handler})
  //   **同一个 handler 注册两个前缀**：/api/git-push（git+共享）与 /api/preprocess（预处理，审计是其第一个 provider）。
  //   为什么不另写一个 handler：鉴权（checkOrigin/checkBodySize/写确认）在 handleHttp 的
  //   switch 之前统一执行，复用同一入口才自动继承门禁；另起入口就是一个无门禁的裸端点。
  const httpHandler = (req, res) => adaptHttpHandler(req, res, { ...env, jobs }, cfg);
  const httpWired = registerHttp(ctx, { path: '/api/git-push', handler: httpHandler, log });
  const preprocessHttpWired = registerHttp(ctx, { path: PREPROCESS_API_PREFIX, handler: httpHandler, log });

  // 4) 设置命名空间：settings.register('git-push') —— Host 必须注册命名空间，
  //    配置卡（settings.plugin.item key=git-push）才会与 Host 命名空间相交显示
 // （学 v1 plugin-setup.js registerSettings；补，此前配置卡空白根因）。
  // 设置持久化**不写公共 settings.yaml**（跨实例写锁竞争 + client isLoopback=memory
  //   陷阱，见 settings-bridge.js 头部）——插件私有 config.json 才是持久化真源。
  //   启动时先 merge config.json 进运行期 cfg（注入/审计设置重启保持）；
  //   宿主 scope 仅用于让「设置 → 插件配置」卡与 Host 命名空间相交显示，不再承担持久化。
  try {
    const fileSettings = readSettings({ workspaceRoot: env.workspaceRoot }) || {};
    // config.json → cfg 字段映射用共用函数（applySettingsToCfg，与 watch/HTTP
    //   settings-set 同一张映射表，避免三处重复漂移）
    const changed = applySettingsToCfg(cfg, fileSettings);
    // 配置化：注入系统提示词内容可配——config.json 的 injectUsageText（数组/字符串）覆盖默认功能用法注入文本
    if (typeof fileSettings.injectUsageText === 'string' && fileSettings.injectUsageText.trim()) {
      cfg.injectUsageText = fileSettings.injectUsageText;
    } else if (Array.isArray(fileSettings.injectUsageText) && fileSettings.injectUsageText.length) {
      cfg.injectUsageText = fileSettings.injectUsageText.join('\n');
    }
    if (changed.changedSystemPrompt) envInjectCache = null;
  } catch (e) {
    log?.warn?.(`config.json 设置回读跳过：${e?.message || e}`);
  }
  // 4) 设置命名空间接线（仅旧宿主）
  //   SettingsForms 宿主（含当前 0.3.0-rc.2）不提供 register/get。当前版本的设置/凭据
  //   全部由 settings-bridge 与 HTTP settings-set 维护在私有 config.json；Config schema 由
  //   Loader 直接读取，无需也不应再在启动期调用 settings.configure()/describe()。
  //   只有仍提供 register 的旧宿主才走下面的兼容分支。
  try {
    ctx.inject(['settings'], (settingsCtx) => {
      try {
      const settings = settingsCtx.settings;
      // SettingsForms 宿主（当前版本）：不触碰其设置接口，直接返回。
      if (typeof settings?.register !== 'function') return;
      // ── 0.1.x 分支：宿主仍提供 register，走原逻辑（原代码原样保留）──
      const scope = settings.register(GIT_PUSH_SETTINGS_NS, Config, { base: defaultConfig() });
      // 初始同步一次（watch 不会立即回调）：重启后第一次加载即拿到已保存的 token/SSH 公钥，
      // 账号检查端点才能用设置页保存的凭据判断（修复误判未登录根因）
      try {
        const init = scope.get() || {};
        if (typeof init.githubToken === 'string') cfg.githubToken = init.githubToken;
        if (typeof init.sshPub === 'string') cfg.sshPub = init.sshPub;
      } catch (e) {
        log?.warn?.(`初始同步设置凭据跳过：${e?.message || e}`);
      }
      scope.watch(async (next) => {
        if (!next || typeof next !== 'object') return;
        // watch **只处理凭据**。开关/扫描范围/权重真源是插件私有
        //   config.json（启动 merge + HTTP settings-set）。yaml 缺键时 schema 默认
        //   injectSystemPrompt=false，若把 yaml 整包灌进 cfg 会把 HTTP 刚写入的
        //   true 盖回去——开关点了不对的根因。
        if (typeof next.githubToken === 'string' && next.githubToken.trim()) {
          cfg.githubToken = next.githubToken.trim();
          const r = persistGithubToken(next.githubToken, { workspaceRoot: env.workspaceRoot });
          if (!r.ok) log?.warn?.(`dsh-git-push token 持久化失败: ${r.error || r}`);
        }
        if (typeof next.sshPub === 'string' && next.sshPub.trim()) {
          cfg.sshPub = next.sshPub.trim();
          const r = persistSshPub(next.sshPub, { workspaceRoot: env.workspaceRoot });
          if (!r.ok) log?.warn?.(`dsh-git-push SSH 公钥持久化失败: ${r.error || r}`);
        }
      });
      } catch (e) {
        log?.warn?.(`settings 命名空间接线跳过：${e?.message || e}`);
        console.error('[dsh-git-push] settings 接线失败：', e);
      }
    });
  } catch (e) {
    log?.warn?.(`settings 命名空间接线跳过：${e?.message || e}`);
    console.error('[dsh-git-push] settings 接线失败：', e);
  }

  // 5) 用户输入框斜杠命令：ctx.inject(['commands']) → /git-scan 等（人直接跑，不进模型）
  const slashCount = registerSlashCommands(ctx, { env, cfg, log });

  // 5.5) 任务完成自动推送（内置自 dsh-task-completion）：监听回合结束，
  //   检测 AI 回复「✅任务完成」（UI 可自定义），autoPushEnabled 开启时自动 commit+push
  //   交付物（复用 commitWithPreprocess 完整门禁——预处理 blocker 拦截 / requirements / pushGate，
  //   绝不裸提交绕过门禁）。开关/触发文本/范围经 config.json 持久化（settings-bridge 读回）。
  const autoPush = preflight.canUseEvents
    ? registerAutoPush(ctx, {
      cfg,
      // 触发后记录最近一次自动推送结果（写入 config.json 供 UI/状态查询，evidence）
      onPushAfterCommit: (outcome) => {
        try {
          writeSettingsKey('autoPushLast', outcome, { workspaceRoot: env.workspaceRoot });
        } catch { /* 记录失败不影响自动推送 */ }
      },
    })
    : { enabled: false, wired: false, trigger: '', skipped: 'ctx.on 不可用' };

  // 6) 客户端（设置卡片/侧边栏）不在 Host 注册：DSH 依据 package.json 的
  //    dsh.client + exports["./client"] 自动发现 client.js。

  // 开关状态读生效值（resolvePreCommitEnabled 会把 config.json 里的真值算进来），
  //   不直接读 cfg.preCommit.enabled：那只是 schema 默认值，会把「配置里其实开着」误报成关。
  const preCommitState = resolvePreCommitEnabled(cfg);
  log?.info?.(`dsh-git-push v${VERSION} 已接线（兼容自检 ${preflight.report.state}；工具 ${toolCount} 个 / 注入 ${sectionCount} 段 + ${preStepWired ? '上下文注入' : '上下文注入未接'} / HTTP ${httpWired ? '已注册' : '未注册'} / 斜杠 ${slashCount}；提交前预处理${preCommitState.enabled ? '开' : '关'} / 自动推送${autoPush.enabled ? '开（触发: ' + autoPush.trigger + '）' : '关'}）`);
 // 【修复 】cordis 的 apply 返回值只能是 disposer 函数 / Promise / undefined；
  // 返回普通对象会抛 "Invalid effect" 导致插件树加载失败。插件内部注册均走 ctx.inject，
  // 生命周期由 cordis 管理，因此 apply 返回 undefined（标准写法）。
  return;
}
