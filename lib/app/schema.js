/**
 * 插件入口层 · 配置 schema
 *
 * 直接依赖公开的 @deepseek-ai/schemastery，始终创建真实 Schema。
 * DSH 0.3 的 SettingsForms 会读取 schema.meta / type / dict / toJSON()，
 * 并可用它重建对象；手写 fallback 无法兑现这组内部契约，禁止再引入。
 * 这里也不再从宿主安装目录或调用方模块路径“借”依赖。
 */

import Schema from '@deepseek-ai/schemastery';

// 引擎默认超时取单一来源（与运行期兜底共用），避免 schema 默认值漂移
import { PRE_COMMIT_TIMEOUT_MS_DEFAULT } from './constants.js';

/** 插件配置 schema（Standard Schema v1；真实 schemastery 提供校验与序列化）。 */
export const Config = Schema.object({
  // —— v2 特有字段 ——
  enabled: Schema.boolean().default(true).description('启用插件'),
  workspaceRoot: Schema.string().default('').description('扫描根目录（空=DSH workspaceRoot）'),
  extraRepos: Schema.array(Schema.string()).default([]).description('额外仓库路径（数组）'),
  extraReposFile: Schema.string().default('').description('额外仓库清单文件（每行一个绝对路径，# 注释；运行时实时读取）'),
  maxCloneFileMB: Schema.number().default(10).description('clone 单文件体积上限(MB)，0=不限'),
  cloneConcurrency: Schema.number().default(6).description('clone 并发下载数'),
  // —— 提交前预处理（可替换的预处理实现，解耦方案 §2.1）——
  // 这里**只剩「跑不跑 + 用哪个引擎」**：预处理开不开是宿主自己的门禁策略，
  //   而「怎么审」（扫描范围 / 权重 / 规则槽位 / 文件上限）属于预处理实现自己的配置，
  //   不在本插件配置里（拆包后审计配置住在 audit-sluice 自己的 config.json）。
  // 三项 command/args/timeoutMs 刻意都是「空 = 内置」而不是「空 = 关闭」：
  //   门禁不能因为漏配字段就悄悄不跑。enable 才决定跑不跑。
  // 解析顺序见 pre-commit-engine.js 的 resolvePreCommitConfig / resolvePreCommitEnabled。
  preCommit: Schema.object({
    enabled: Schema.boolean().default(true).description('提交前预处理（默认开）：提交前调用预处理实现做门禁；关闭时提交照常，不做任何静态检查。未安装任何 provider 时自动跳过并在回执里标注（preprocessSkipped），不阻塞提交'),
    // ── 有序阶段链（新）：数组顺序 = 执行顺序 ──
    //   空数组 = 不启用阶段链 ⇒ 走下面的旧单命令字段（行为与升级前逐字段一致）。
    //   每阶段：provider = provider 注册表里的 id；onFail 留空 ⇒ 用 provider 自己声明的
    //   defaultOnFail ⇒ 再缺省 'block'（宿主不按 provider 名字猜语义）。
    stages: Schema.array(Schema.object({
      provider: Schema.string().default('').description('provider id（providers.js 注册表里的 id，如 audit）'),
      onFail: Schema.string().default('').description("该阶段失败怎么办：block（中断并拒绝提交）| warn（记警告继续）| skip（静默跳过）；空=用 provider 声明的 defaultOnFail，再缺省 block"),
      timeoutMs: Schema.number().default(0).description('该阶段超时毫秒（0=用 provider/全局默认）'),
    })).default([]).description('有序阶段链：按数组顺序执行；空=用单命令模式（command/args）'),
    command: Schema.string().default('').description('预处理引擎命令（单命令模式；空=内置 node；走 PATH 自探测，找不到会显式报错而不是静默降级）'),
    args: Schema.array(Schema.string()).default([]).description('引擎参数（空=预处理实现 CLI）；相对路径按插件根解析'),
    timeoutMs: Schema.number().default(PRE_COMMIT_TIMEOUT_MS_DEFAULT).description('引擎超时毫秒（超时按执行失败处理，fail-closed）'),
  }).description('提交前预处理（开/关 + 阶段链或单命令；空 engine = 内置预处理实现）'),
  pushMethod: Schema.string().default('ssh').description('推送通道：ssh（默认，推本地 HEAD、远端 sha 与本地一致）| api（Git Data API 重建提交）| auto（有私钥走 ssh，否则 api）'),
  // 推送门禁（类似会话指挥家写操作拦截）——开启后 AI 推送必须带 pushConfirmed:true
  //   （已显式放行 pushConfirmed:true），否则 git_commit_push 拦截推送步骤（commit 可做，push 被挡）。
  pushGate: Schema.boolean().default(false).description('推送门禁（默认关）：开启后 push 需显式放行（带 pushConfirmed:true 才推，否则拦截）'),
  // —— 任务完成自动推送（内置自 dsh-task-completion）——
  // 检测 AI 回复「✅任务完成」且本开关开启 → 自动 commit+push（复用 commitWithPreprocess 门禁，
  //   不裸提交）。默认关（保守）；开关/触发文本/范围经 config.json 持久化（settings-bridge）。
  autoPushEnabled: Schema.boolean().default(false).description('任务完成自动推送（默认关）：开启后 AI 回复「autoPushTriggerText」触发自动 commit+push'),
  autoPushTriggerText: Schema.string().default('✅任务完成').description('完成触发文本（正则，可自定义；默认「✅任务完成」；在 UI 门禁开关旁设置）'),
  autoPushScope: Schema.string().default('session').description('自动推送范围：session（默认，仅会话 cwd 仓库）| all（workspace 全部有变更仓库）'),
  autoPushMessage: Schema.string().default('chore(ai): 任务完成自动提交').description('自动提交 message'),
  // —— v1 全量移植字段（客户端完全移植 v1，Config 补全 v1 卡片读写键）——
  // role('secret')：DSH 的远端读（settings-controller 一律 redactSecrets:true）不会把该字段值
  //   下发给浏览器；host 侧 scope.get/watch 仍是明文，token 功能不受影响。
  githubToken: Schema.string().role('secret').description('GitHub token（ghp_/github_pat_ 开头；存插件配置目录 0600；明文不下发浏览器）'),
  sshPub: Schema.string().description('SSH 公钥整行（存同级仓 *.pub）'),
  npmToken: Schema.string().role('secret').description('npm token（存插件配置目录 0600；明文不下发浏览器；与 githubToken 同文件，写入走原子读改写）'),
  npmRegistry: Schema.string().default('https://registry.npmjs.org/').description('npm registry 地址（默认官方源；用私有源时改这里）'),
  // Device Flow 授权的**元数据块**——这里刻意不设 token 字段：
  //   device-flow 拿到的 access_token 照旧写顶层 githubToken 键。原因是**全插件 token 读取
  //   只有一个入口 resolveToken()，20+ 处消费点（push / transport / clone / visibility / cred-env…）
  //   全都只认那个键**；token 存到 githubAuth 里，它们一处都读不到，症状是「授权成功但推送
  //   仍用旧凭据」这种不留日志的静默故障（评审第二节的硬结论）。
  //   元数据只回答「这个 token 是哪来的、谁的、什么时候授权、用哪个 clientId 换的」。
  githubAuth: Schema.object({
    mode: Schema.string().default('none').description('凭据来源：none（无凭据）| pat（手工填的 token）| device-flow（GitHub 设备码授权得来）'),
    clientId: Schema.string().default('').description('OAuth App 的公开客户端 ID（Device Flow 不需要 client_secret）。**留空即用插件内置的公开客户端，开箱即用**；填了则优先用你自己的（内置 App 被撤销、或组织禁用第三方 App 时用）'),
    scope: Schema.string().default('').description('授权申请的权限范围（留空=默认 repo,workflow；授权成功后落回真实拿到范围）'),
    login: Schema.string().default('').description('授权得到的 GitHub 登录名（仅展示，不参与鉴权）'),
    authorizedAt: Schema.string().default('').description('授权时间（ISO 字符串，仅展示）'),
  }).description('Device Flow 授权元数据（token 不在这里，仍存顶层 githubToken 键）'),
 // 注入总开关（侧边栏可勾）。拆分两通道：
  //   systemPrompt 注入三段（功能用法/skill 入口/要求清单）；环境信息（工作区目录 + 工具
  //   安装路径）改走上下文注入（agent/pre-step 首次注入）。工具探测清单 = lib/tool-probes.json
  //   模板（只 key）→ 实测 → 结果落盘运行目录 tools.json。
  //   原「注入全部 skill 正文 / 注入 repo-index 全文」两开关已废弃移除（不做全量注入）。
  injectSystemPrompt: Schema.boolean().default(true).description('注入总开关（默认开）：插件功能用法/提醒/要求清单走系统提示词，工作区目录/工具安装路径/skill 总入口走上下文首条注入'),
  customIgnorePatterns: Schema.string().default('').description('自定义 gitignore 模式（逗号/换行分隔）'),
  yamlCheckMode: Schema.string().default('js-yaml').description('YAML 检查模式：js-yaml（默认）| heuristic'),
});

/**
 * 远端（浏览器/HTTP）可见的配置 = 全字段去掉 schema 声明为密钥的位。
 *
 * 为什么需要：`/api/git-push/status` 原先直接 `config: cfg` 整包回吐，GitHub token 随响应
 *   明文出门（实测一条 curl 就能取到）；而浏览器并不需要明文——它只用「是否已配置」渲染标签。
 * 覆盖面：本函数只管插件自己的 HTTP 出口；浏览器读设置那条路径由 schema 的 role('secret')
 *   负责（DSH settings-controller 的远端读一律 redactSecrets:true）。
 * @param {object} cfg host 侧真实配置（含明文）
 * @returns {object} 可安全下发的配置副本（密钥位删除 + 派生布尔位）
 */
export const SECRET_CONFIG_FIELDS = ['githubToken', 'npmToken'];

/** githubAuth 里键名疑似凭据的字段（防御性清洗用，见 redactConfig）。 */
const GITHUB_AUTH_SECRET_KEY_RE = /(token|secret|password|credential)/i;

export function redactConfig(cfg = {}) {
  const out = { ...cfg };
  for (const k of SECRET_CONFIG_FIELDS) delete out[k];
  // githubAuth 只放元数据（来源/登录名/授权时间/clientId），本身不含凭据；但这里仍按键名
  //   做一层防御性清洗——本函数**只删顶层键、不递归**，正是这类事故的成因（评审 B4′）：
  //   一旦有人往 githubAuth 里塞 token，就会随响应明文下发，且宿主侧的脱敏只管它自己
  //   那条 settings 通道、管不到本插件的 HTTP 出口。清洗是浅拷贝，不改 host 侧原配置。
  if (out.githubAuth && typeof out.githubAuth === 'object') {
    const cleanedAuthMeta = {};
    for (const [field, value] of Object.entries(out.githubAuth)) {
      if (!GITHUB_AUTH_SECRET_KEY_RE.test(field)) cleanedAuthMeta[field] = value;
    }
    out.githubAuth = cleanedAuthMeta;
  }
  // 派生布尔位：浏览器拿不到明文，但需要知道「填没填」
  out.tokenConfigured = !!(cfg.githubToken && String(cfg.githubToken).trim());
  out.sshConfigured = !!(cfg.sshPub && String(cfg.sshPub).trim());
  out.npmConfigured = !!(cfg.npmToken && String(cfg.npmToken).trim());
  return out;
}
