/**
 * 宿主兼容性预检与降级隔离。
 *
 * 这里是启动期唯一允许「先探能力、再接线」的地方：
 *   - 必需能力缺失：不调用插件的设置/工具注册入口，记录 blocked 后安静返回；
 *   - 可选能力缺失：记录 degraded 并跳过对应接线，核心 git 工具照常加载；
 *   - 预检或接线自身抛错：由 apply 外层兜住，记录 failed，不把异常抛回 Host 启动链路。
 *
 * 报告只包含接口名、布尔结果和脱敏后的错误文本，不含配置对象或凭据。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Config } from './schema.js';
import { VERSION } from '../self/index.js';
import { credentialsDir } from '../core/credentials.js';
import { writeJsonAtomic } from '../core/atomic-json.js';

export const COMPAT_SCHEMA_VERSION = 1;
export const COMPAT_STATUS_FILE = 'compat-status.json';

const MAX_ERROR_LENGTH = 600;
const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9_]{10,}/g,
  /github_pat_[A-Za-z0-9_]{10,}/g,
  /npm_[A-Za-z0-9]{10,}/g,
  /(authorization|token|password|secret|npmToken|githubToken|sshPub)\s*[=:]\s*["']?[^\s"',;}]+/gi,
];

function sanitizeText(value, maxLength = MAX_ERROR_LENGTH) {
  let text = '';
  try {
    text = value instanceof Error ? (value.message || value.name || '') : String(value ?? '');
  } catch {
    text = '无法读取错误信息';
  }
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, '[已脱敏]');
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function isFunction(value) {
  return typeof value === 'function';
}

function readProperty(source, name) {
  if (!source || (typeof source !== 'object' && typeof source !== 'function')) {
    return { ok: false, detail: '宿主未提供有效对象' };
  }
  try {
    const value = source[name];
    return { ok: true, value };
  } catch (error) {
    return { ok: false, detail: `读取 ${name} 抛错：${sanitizeText(error)}` };
  }
}

/**
 * 状态文件路径：默认与其它插件状态同目录（0600）；测试/诊断可用环境变量显式覆盖。
 * 这里只拼路径，不读取任何凭据文件。
 */
export function compatStatusFile({ workspaceRoot = '' } = {}) {
  const override = String(process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE || '').trim();
  if (override) return override;
  return join(credentialsDir({ workspaceRoot }), COMPAT_STATUS_FILE);
}

export function readCompatStatus({ workspaceRoot = '' } = {}) {
  try {
    return JSON.parse(readFileSync(compatStatusFile({ workspaceRoot }), 'utf8'));
  } catch {
    return null;
  }
}

export function writeCompatStatus(report, { workspaceRoot = '' } = {}) {
  try {
    return writeJsonAtomic(compatStatusFile({ workspaceRoot }), report, { mode: 0o600 });
  } catch (error) {
    return { ok: false, file: compatStatusFile({ workspaceRoot }), error: sanitizeText(error) };
  }
}

/**
 * Locate the DSH installation that owns this Host process.
 *
 * The launcher exports DSH_INSTALL_DIR for child tools, but the desktop Host
 * itself may not inherit it. Electron still exposes resourcesPath and
 * execPath, so also check the packaged asar layout next to that executable.
 * This is deliberately read-only and tolerant: a missing candidate is normal.
 */
export function hostInstallDirCandidates({
  env = process.env,
  execPath = process.execPath,
  resourcesPath = process.resourcesPath,
} = {}) {
  const candidates = [];
  const add = (value) => {
    const text = String(value || '').trim();
    if (!text) return;
    const normalized = resolve(text);
    if (!candidates.includes(normalized)) candidates.push(normalized);
  };
  add(env.DSH_INSTALL_DIR);
  const roots = [];
  const addRoot = (value) => {
    const text = String(value || '').trim();
    if (text && !roots.includes(resolve(text))) roots.push(resolve(text));
  };
  addRoot(resourcesPath);
  addRoot(join(dirname(execPath), 'resources'));
  for (const root of roots) {
    add(join(root, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
    add(join(root, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
    add(join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
  }
  return candidates;
}

export function discoverHostInstallDir(options = {}) {
  for (const candidate of hostInstallDirCandidates(options)) {
    try {
      if (existsSync(join(candidate, 'package.json'))) return candidate;
    } catch {
      // Keep probing the remaining known layouts.
    }
  }
  return '';
}

export function detectHostVersion(options = {}) {
  try {
    const installDir = discoverHostInstallDir(options);
    if (!installDir) return '';
    const pkg = JSON.parse(readFileSync(join(installDir, 'package.json'), 'utf8'));
    return typeof pkg?.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

/**
 * 从普通对象/真实 Cordis 对象逐项探测，不调用任何会改变宿主状态的方法。
 */
export function evaluateHostCapabilities({
  ctx = null,
  defineTool = null,
  createUserMessage = null,
  hostVersion = '',
  pluginVersion = VERSION,
  now = new Date().toISOString(),
  extraInterfaces = [],
} = {}) {
  const interfaces = [];
  const add = (id, label, required, ok, detail = '') => {
    interfaces.push({ id, label, required, ok: Boolean(ok), detail: sanitizeText(detail) });
  };

  const inject = readProperty(ctx, 'inject');
  add('ctx.inject', 'Cordis 服务注入 ctx.inject', true, Boolean(inject.ok && isFunction(inject.value)),
    inject.ok ? (isFunction(inject.value) ? '可用' : '不是函数') : inject.detail);
  const get = readProperty(ctx, 'get');
  add('ctx.get', 'Cordis 服务读取 ctx.get', true, Boolean(get.ok && isFunction(get.value)),
    get.ok ? (isFunction(get.value) ? '可用' : '不是函数') : get.detail);

  const on = readProperty(ctx, 'on');
  add('ctx.on', 'Cordis 事件监听 ctx.on', false, Boolean(on.ok && isFunction(on.value)),
    on.ok ? (isFunction(on.value) ? '可用' : '不是函数，跳过事件类功能') : on.detail);
  const effect = readProperty(ctx, 'effect');
  add('ctx.effect', 'Cordis 自动清理 ctx.effect', false, Boolean(effect.ok && isFunction(effect.value)),
    effect.ok ? (isFunction(effect.value) ? '可用' : '不是函数，自动推送缺少清理登记') : effect.detail);

  add('dsh-tools.defineTool', '@deepseek-ai/dsh-tools#defineTool', true, isFunction(defineTool),
    isFunction(defineTool) ? '可用' : '未能加载工具定义接口');
  add('dsh-llm.createUserMessage', '@deepseek-ai/dsh-llm#createUserMessage', false,
    isFunction(createUserMessage),
    isFunction(createUserMessage) ? '可用' : '未能加载系统提示注入接口，环境注入将跳过');

  const schemaOk = isFunction(Config) && isFunction(Config?.toJSON);
  add('config.schema', '@deepseek-ai/schemastery 配置 Schema', true, schemaOk,
    schemaOk ? '可用' : '配置 Schema 不是可用的 Schema 实例');

  for (const item of Array.isArray(extraInterfaces) ? extraInterfaces : []) {
    if (!item || typeof item !== 'object') continue;
    add(String(item.id || 'extra'), String(item.label || item.id || '附加检查'), Boolean(item.required),
      Boolean(item.ok), item.detail || '');
  }
  return buildCompatReport({ interfaces, hostVersion, pluginVersion, now });
}

export function buildCompatReport({
  interfaces = [],
  hostVersion = '',
  pluginVersion = VERSION,
  now = new Date().toISOString(),
} = {}) {
  const missingRequired = interfaces.filter((item) => item.required && !item.ok).map((item) => item.id);
  const missingOptional = interfaces.filter((item) => !item.required && !item.ok).map((item) => item.id);
  const ok = missingRequired.length === 0;
  const state = !ok ? 'blocked' : (missingOptional.length > 0 ? 'degraded' : 'ready');
  let summary;
  if (state === 'blocked') {
    summary = `不兼容当前 DSH：缺少必需接口 ${missingRequired.join('、')}，已安全停用 dsh-git-push`;
  } else if (state === 'degraded') {
    summary = `兼容检查通过（降级）：可选接口 ${missingOptional.join('、')} 不可用，已跳过对应功能`;
  } else {
    summary = '兼容检查通过：所有启动必需接口可用';
  }
  return {
    schemaVersion: COMPAT_SCHEMA_VERSION,
    checkedAt: now,
    pluginVersion,
    hostVersion: String(hostVersion || ''),
    ok,
    state,
    stage: 'preflight',
    summary,
    interfaces,
    missingRequired,
    warnings: missingOptional,
  };
}

export function buildFailureReport(error, {
  preflight = null,
  stage = 'wiring',
  hostVersion = '',
  pluginVersion = VERSION,
  now = new Date().toISOString(),
} = {}) {
  const base = preflight?.report || null;
  const detail = sanitizeText(error);
  return {
    schemaVersion: COMPAT_SCHEMA_VERSION,
    checkedAt: now,
    pluginVersion: pluginVersion || base?.pluginVersion || VERSION,
    hostVersion: hostVersion || base?.hostVersion || detectHostVersion(),
    ok: false,
    state: 'failed',
    stage,
    summary: stage === 'wiring'
      ? '启动自检已通过，但插件接线时宿主接口抛错；已拦截异常并停止后续接线，可能已有部分能力注册'
      : '运行时兼容性预检异常，已安全停用 dsh-git-push',
    interfaces: Array.isArray(base?.interfaces) ? base.interfaces : [],
    missingRequired: Array.isArray(base?.missingRequired) ? [...base.missingRequired] : [],
    warnings: Array.isArray(base?.warnings) ? [...base.warnings] : [],
    error: detail,
  };
}

export function getHostLogger(ctx) {
  try {
    if (ctx && ctx.logger && typeof ctx.logger === 'object') return ctx.logger;
  } catch {
    // 取日志器本身也可能因宿主代理抛错；忽略，后面退回 ctx.get('log')。
  }
  try {
    if (ctx && isFunction(ctx.get)) {
      const logger = ctx.get('log');
      if (logger && typeof logger === 'object') return logger;
    }
  } catch {
    // 同上：日志只是诊断通道，不能反过来影响插件加载。
  }
  return null;
}

/**
 * 探测动态加载的模块，绝不因为某个包导入失败而抛出。
 */
export async function checkHostCompatibility(ctx, {
  logger = null,
  loadDefineTool = null,
  loadCreateUserMessage = null,
  hostVersion = detectHostVersion(),
  pluginVersion = VERSION,
  now = new Date().toISOString(),
  extraInterfaces = [],
  defineTool = undefined,
  createUserMessage = undefined,
} = {}) {
  let loadedDefineTool = defineTool;
  let loadedCreateUserMessage = createUserMessage;
  if (loadedDefineTool === undefined && isFunction(loadDefineTool)) {
    try {
      loadedDefineTool = await loadDefineTool(logger);
    } catch {
      loadedDefineTool = null;
    }
  }
  if (loadedCreateUserMessage === undefined && isFunction(loadCreateUserMessage)) {
    try {
      loadedCreateUserMessage = await loadCreateUserMessage(logger);
    } catch {
      loadedCreateUserMessage = null;
    }
  }
  const report = evaluateHostCapabilities({
    ctx,
    defineTool: loadedDefineTool,
    createUserMessage: loadedCreateUserMessage,
    hostVersion,
    pluginVersion,
    now,
    extraInterfaces,
  });
  const byId = new Map(report.interfaces.map((item) => [item.id, item]));
  return {
    report,
    defineTool: loadedDefineTool,
    createUserMessage: loadedCreateUserMessage,
    canUseEvents: Boolean(byId.get('ctx.on')?.ok),
    canUseEffect: Boolean(byId.get('ctx.effect')?.ok),
    canInjectPrompt: Boolean(byId.get('ctx.on')?.ok && byId.get('dsh-llm.createUserMessage')?.ok),
  };
}

/**
 * 写报告并记录一行诊断。任何失败都不向外抛。
 */
export function emitCompatReport(report, { logger = null, workspaceRoot = '' } = {}) {
  const saved = writeCompatStatus(report, { workspaceRoot });
  const line = `[dsh-git-push][compat] ${report.summary}${report.error ? `：${report.error}` : ''}`;
  try {
    if (!report.ok) {
      logger?.warn?.(line);
    } else if (report.state === 'degraded') {
      logger?.warn?.(line);
    } else {
      logger?.info?.(line);
    }
  } catch {
    // 日志器异常不能影响自检流程。
  }
  if (!report.ok) {
    try {
      console.error(line);
    } catch {
      // 极端环境没有 console，同样忽略。
    }
  }
  return saved;
}

export function configWorkspaceRoot(config) {
  try {
    return config && typeof config.workspaceRoot === 'string' ? config.workspaceRoot : '';
  } catch {
    return '';
  }
}

export function sanitizeCompatError(error) {
  return sanitizeText(error);
}
