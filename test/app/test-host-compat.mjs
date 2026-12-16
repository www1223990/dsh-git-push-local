/**
 * 宿主兼容性预检、降级隔离与失败自保护回归。
 *
 * 目标不是证明“未来所有 DSH 都能加载”，而是钉住三条底线：
 *   1. 缺少必需接口时在调用任何宿主注册入口前就停下，并把缺哪个接口写清楚；
 *   2. 只有可选接口缺失时核心功能继续，报告明确标成 degraded；
 *   3. 预检或接线抛错时不冒泡到 Host；错误文本脱敏、状态文件只含诊断字段。
 */
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  COMPAT_STATUS_FILE,
  buildCompatReport,
  buildFailureReport,
  checkHostCompatibility,
  compatStatusFile,
  detectHostVersion,
  discoverHostInstallDir,
  evaluateHostCapabilities,
  hostInstallDirCandidates,
  readCompatStatus,
  sanitizeCompatError,
  writeCompatStatus,
} from '../../lib/app/host-compat.js';
import { apply } from '../../lib/index.js';
import {
  setCreateUserMessageOverride,
  setDefineToolOverride,
} from '../../lib/plugin/index.js';

const tempRoot = mkdtempSync(join(tmpdir(), 'dshgp-host-compat-test-'));
const statusFile = join(tempRoot, 'status', COMPAT_STATUS_FILE);
const oldEnv = {
  DSH_HOME: process.env.DSH_HOME,
  DSH_GIT_PUSH_COMPAT_STATUS_FILE: process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE,
};
process.env.DSH_HOME = tempRoot;
process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE = statusFile;

const identityDefineTool = (spec) => spec;
const fakeCreateUserMessage = (input) => ({ role: 'user', content: input.content });

function useHealthyLoaderFixtures() {
  setDefineToolOverride(identityDefineTool);
  setCreateUserMessageOverride(fakeCreateUserMessage);
}

function captureLogs() {
  const logs = { info: [], warn: [] };
  return {
    logs,
    logger: {
      info: (...args) => logs.info.push(args.join(' ')),
      warn: (...args) => logs.warn.push(args.join(' ')),
    },
  };
}

/** 一个足够接线所有可选入口的假 Cordis ctx；on/effect 可单独移除以模拟降级。 */
function makeCtx({
  withEvents = true,
  withEffect = true,
  withInject = true,
  withGet = true,
  throwOnInjectKey = '',
  throwMessage = 'simulated wiring failure',
} = {}) {
  const calls = { inject: [], tools: [], sections: [], routes: [], commands: [], events: [], effects: [] };
  const { logger, logs } = captureLogs();
  const services = {
    tools: { register: (tool) => calls.tools.push(tool) },
    systemPrompt: { section: (section) => calls.sections.push(section) },
    webServer: { register: (route) => calls.routes.push(route) },
    commands: { register: (command) => calls.commands.push(command) },
    workspaceRoot: tempRoot,
  };
  const ctx = {
    logger,
    get(key) {
      return services[key];
    },
    inject(keys, fn) {
      calls.inject.push(keys);
      if (throwOnInjectKey && keys.includes(throwOnInjectKey)) throw new Error(throwMessage);
      const service = services[keys[0]];
      if (service) fn({ get: (key) => (key === keys[0] ? service : undefined), ...(keys[0] === 'commands' ? { commands: service } : {}) });
    },
    on(name, handler) {
      calls.events.push({ name, handler });
      return () => {};
    },
    effect(fn) {
      calls.effects.push(fn);
      return () => {};
    },
  };
  if (!withInject) delete ctx.inject;
  if (!withGet) delete ctx.get;
  if (!withEvents) delete ctx.on;
  if (!withEffect) delete ctx.effect;
  return { ctx, calls, logs, logger };
}

afterEach(() => {
  rmSync(statusFile, { force: true });
  useHealthyLoaderFixtures();
});

after(() => {
  setDefineToolOverride(null);
  setCreateUserMessageOverride(null);
  if (oldEnv.DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = oldEnv.DSH_HOME;
  if (oldEnv.DSH_GIT_PUSH_COMPAT_STATUS_FILE === undefined) delete process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE;
  else process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE = oldEnv.DSH_GIT_PUSH_COMPAT_STATUS_FILE;
  rmSync(tempRoot, { recursive: true, force: true });
});

test('兼容报告：所有接口可用为 ready，可选接口缺失为 degraded 且 ok 仍为 true', () => {
  const ready = evaluateHostCapabilities({
    ctx: makeCtx().ctx,
    defineTool: identityDefineTool,
    createUserMessage: fakeCreateUserMessage,
    hostVersion: '0.3.0-rc.2',
    pluginVersion: '3.2.4-local.3',
    now: '2026-12-16T13:00:00.000Z',
  });
  assert.equal(ready.ok, true);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.stage, 'preflight');
  assert.equal(ready.pluginVersion, '3.2.4-local.3');
  assert.equal(ready.hostVersion, '0.3.0-rc.2');
  assert.deepEqual(ready.missingRequired, []);
  assert.deepEqual(ready.warnings, []);
  assert.ok(ready.interfaces.every((item) => item.ok === true));
  // 报告是纯诊断数据：不携带 Cordis 对象、配置对象或凭据。
  assert.deepEqual(Object.keys(ready).sort(), [
    'checkedAt', 'hostVersion', 'interfaces', 'missingRequired', 'ok', 'pluginVersion',
    'schemaVersion', 'stage', 'state', 'summary', 'warnings',
  ]);
  assert.doesNotThrow(() => JSON.stringify(ready));

  const { ctx } = makeCtx({ withEvents: false, withEffect: false });
  const degraded = evaluateHostCapabilities({
    ctx,
    defineTool: identityDefineTool,
    createUserMessage: fakeCreateUserMessage,
  });
  assert.equal(degraded.ok, true);
  assert.equal(degraded.state, 'degraded');
  assert.deepEqual(degraded.missingRequired, []);
  assert.deepEqual(degraded.warnings, ['ctx.on', 'ctx.effect']);
  assert.match(degraded.summary, /降级/);
  assert.ok(degraded.interfaces.some((item) => item.id === 'ctx.on' && item.required === false && item.ok === false));
});

test('兼容报告：缺少必需接口为 blocked，并逐个列出缺少项', () => {
  const { ctx } = makeCtx({ withInject: false, withGet: false, withEvents: false, withEffect: false });
  const blocked = evaluateHostCapabilities({
    ctx,
    defineTool: null,
    createUserMessage: null,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.state, 'blocked');
  assert.deepEqual(blocked.missingRequired, ['ctx.inject', 'ctx.get', 'dsh-tools.defineTool']);
  assert.deepEqual(blocked.warnings, ['ctx.on', 'ctx.effect', 'dsh-llm.createUserMessage']);
  for (const id of blocked.missingRequired) assert.ok(blocked.summary.includes(id), `摘要必须点名缺少的 ${id}`);
  assert.doesNotThrow(() => JSON.stringify(blocked));
});

test('宿主定位：DSH_INSTALL_DIR 缺失时从 Electron resourcesPath / execPath 布局回退', () => {
  const desktopRoot = mkdtempSync(join(tempRoot, 'desktop-'));
  const resourcesPath = join(desktopRoot, 'resources');
  const installDir = join(resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh');
  mkdirSync(installDir, { recursive: true });
  writeFileSync(join(installDir, 'package.json'), JSON.stringify({ version: '9.8.7-test' }), 'utf8');
  const execPath = join(desktopRoot, 'DeepSeek Harness.exe');
  const packaged = { env: {}, execPath, resourcesPath };

  assert.deepEqual(hostInstallDirCandidates(packaged)[0], installDir);
  assert.equal(discoverHostInstallDir(packaged), installDir);
  assert.equal(detectHostVersion(packaged), '9.8.7-test');
  // Electron exposes resourcesPath, but a Node-style launch may only reveal it beside execPath.
  const inferred = { env: {}, execPath, resourcesPath: undefined };
  assert.ok(hostInstallDirCandidates(inferred).includes(installDir));
  assert.equal(detectHostVersion(inferred), '9.8.7-test');

  const envDir = join(tempRoot, 'env-dsh');
  mkdirSync(envDir, { recursive: true });
  writeFileSync(join(envDir, 'package.json'), JSON.stringify({ version: '0.1.0-env' }), 'utf8');
  assert.equal(detectHostVersion({ ...packaged, env: { DSH_INSTALL_DIR: envDir } }), '0.1.0-env');
  // A stale launcher variable must not hide the real packaged Host beside this process.
  assert.equal(detectHostVersion({ ...packaged, env: { DSH_INSTALL_DIR: join(tempRoot, 'missing-host') } }), '9.8.7-test');

  const nowhere = { env: {}, execPath: join(tempRoot, 'elsewhere', 'node.exe'), resourcesPath: join(tempRoot, 'no-resources') };
  assert.equal(discoverHostInstallDir(nowhere), '');
  assert.equal(detectHostVersion(nowhere), '');
});

test('checkHostCompatibility：loader 返回 null 或抛错都转成 blocked，不向外抛', async () => {
  const errors = [];
  const { ctx } = makeCtx();
  const result = await checkHostCompatibility(ctx, {
    logger: { error: (...args) => errors.push(args.join(' ')), warn() {}, info() {} },
    loadDefineTool: async () => { throw new Error('defineTool import exploded token=hidden-value'); },
    loadCreateUserMessage: async () => { throw new Error('optional import exploded'); },
  });
  assert.equal(result.report.ok, false);
  assert.equal(result.report.state, 'blocked');
  assert.ok(result.report.missingRequired.includes('dsh-tools.defineTool'));
  assert.equal(result.defineTool, null);
  assert.equal(result.createUserMessage, null);
  assert.equal(result.canUseEvents, true);
  assert.equal(result.canInjectPrompt, false);
  assert.equal(result.canUseEffect, true);

  const optionalMissing = await checkHostCompatibility(ctx, {
    loadDefineTool: async () => identityDefineTool,
    loadCreateUserMessage: async () => { throw new Error('llm module gone'); },
  });
  assert.equal(optionalMissing.report.ok, true);
  assert.equal(optionalMissing.report.state, 'degraded');
  assert.deepEqual(optionalMissing.report.warnings, ['dsh-llm.createUserMessage']);
  assert.equal(optionalMissing.canInjectPrompt, false);
});

test('敏感信息脱敏：常见 token、githubToken=、Authorization 均不进入报告', () => {
  const secrets = [
    `ghp_${'A'.repeat(36)}`,
    `github_pat_${'B'.repeat(30)}`,
    `npm_${'C'.repeat(24)}`,
  ];
  const raw = `token=plain-password-123 Authorization: Bearer ${secrets[0]} githubToken=${secrets[1]} npmToken=${secrets[2]} ${'x'.repeat(1000)}`;
  const clean = sanitizeCompatError(raw);
  assert.ok(clean.length <= 601);
  for (const secret of secrets) assert.ok(!clean.includes(secret), '原始 token 不得出现');
  for (const forbidden of ['plain-password-123', 'Bearer']) assert.ok(!clean.includes(forbidden), `${forbidden} 不得出现`);
  assert.ok(clean.includes('[已脱敏]'));
  assert.equal(sanitizeCompatError('Error: plain message without secrets'), 'Error: plain message without secrets');

  const failure = buildFailureReport(
    new Error(`wiring failed because token=${secrets[0]} and npmToken=${secrets[2]}`),
    { stage: 'wiring', hostVersion: '0.3.0-rc.2', pluginVersion: '3.2.4-local.3' },
  );
  assert.equal(failure.ok, false);
  assert.equal(failure.state, 'failed');
  assert.equal(failure.stage, 'wiring');
  assert.ok(failure.error.includes('[已脱敏]'));
  assert.ok(!failure.error.includes(secrets[0]));
  assert.ok(!failure.error.includes(secrets[2]));
});

test('状态落盘：只写诊断报告，0600，读回一致且缺文件/坏文件不抛', () => {
  const report = buildCompatReport({
    interfaces: [{ id: 'ctx.inject', label: 'ctx.inject', required: true, ok: true, detail: '可用' }],
    hostVersion: '0.3.0-rc.2',
    pluginVersion: '3.2.4-local.3',
    now: '2026-12-16T13:00:00.000Z',
  });
  assert.equal(compatStatusFile(), statusFile);
  const saved = writeCompatStatus(report);
  assert.equal(saved.ok, true);
  assert.equal(existsSync(statusFile), true);
  // Windows 的 node:fs 不保留 POSIX 0600 位；生产代码仍显式传 mode，POSIX 上必须校验。
  if (process.platform !== 'win32') assert.equal(statSync(statusFile).mode & 0o777, 0o600);
  assert.deepEqual(readCompatStatus(), report);
  assert.ok(!readFileSync(statusFile, 'utf8').includes('secret'));

  rmSync(statusFile, { force: true });
  assert.equal(readCompatStatus(), null);
  writeFileSync(statusFile, '{not valid json', 'utf8');
  assert.equal(readCompatStatus(), null);
});

test('apply blocked：缺少必需 defineTool 时不调用 ctx.inject / 注册工具，并持久化原因', async () => {
  // 清空测试注入点，让 loadDefineTool 走真实动态 import；普通 node 测试目录解析不到 DSH 私有包。
  setDefineToolOverride(null);
  setCreateUserMessageOverride(fakeCreateUserMessage);
  const { ctx, calls, logs } = makeCtx();
  const oldError = console.error;
  const stderr = [];
  console.error = (...args) => stderr.push(args.join(' '));
  try {
    const result = await apply(ctx, { workspaceRoot: tempRoot });
    assert.equal(result, undefined, 'apply 必须永远返回 undefined，不能向 Cordis 抛错或返回对象');
  } finally {
    console.error = oldError;
  }
  assert.deepEqual(calls.inject, [], '预检未通过前不得触碰宿主注册入口');
  assert.deepEqual(calls.tools, []);
  assert.deepEqual(calls.routes, []);
  const report = readCompatStatus();
  assert.equal(report.state, 'blocked');
  assert.equal(report.ok, false);
  assert.deepEqual(report.missingRequired, ['dsh-tools.defineTool']);
  assert.ok(report.summary.includes('dsh-tools.defineTool'));
  if (process.platform !== 'win32') assert.equal(statSync(statusFile).mode & 0o777, 0o600);
  assert.ok(logs.warn.some((line) => line.includes('dsh-tools.defineTool')));
  assert.ok(stderr.some((line) => line.includes('dsh-tools.defineTool')));
});

test('apply 降级：缺 ctx.on / ctx.effect 时核心接线成功，报告为 degraded/wired', async () => {
  useHealthyLoaderFixtures();
  const { ctx, calls, logs } = makeCtx({ withEvents: false, withEffect: false });
  const result = await apply(ctx, { workspaceRoot: tempRoot });
  assert.equal(result, undefined);
  assert.ok(calls.tools.length > 0, '核心工具必须继续注册');
  assert.ok(calls.sections.length > 0, 'systemPrompt 注入不应受可选事件接口影响');
  assert.ok(calls.routes.length > 0, 'HTTP 接线不应受可选事件接口影响');
  const report = readCompatStatus();
  assert.equal(report.ok, true);
  assert.equal(report.state, 'degraded');
  assert.equal(report.stage, 'wired');
  assert.deepEqual(report.warnings, ['ctx.on', 'ctx.effect']);
  assert.ok(logs.warn.some((line) => line.includes('兼容性') || line.includes('compat')));
});

test('apply 接线异常：捕获为 failed，不冒泡到 Host；错误文本脱敏且不泄漏配置', async () => {
  useHealthyLoaderFixtures();
  const leaked = `ghp_${'Z'.repeat(36)}`;
  const { ctx, calls, logs } = makeCtx({
    throwOnInjectKey: 'systemPrompt',
    throwMessage: `simulated wiring failure githubToken=${leaked} token=plain-secret`,
  });
  const oldError = console.error;
  const stderr = [];
  console.error = (...args) => stderr.push(args.join(' '));
  let result;
  try {
    result = await apply(ctx, { workspaceRoot: tempRoot, githubToken: leaked, npmToken: 'npm_SECRETSECRETSECRETSECRET' });
  } finally {
    console.error = oldError;
  }
  assert.equal(result, undefined, '接线抛错也不得冒泡到 Cordis 启动链路');
  assert.ok(calls.inject.some((keys) => keys.includes('tools')), '异常前已注册的工具接线保留现状（报告会说明可能部分注册）');
  assert.ok(calls.inject.some((keys) => keys.includes('systemPrompt')), '在注入阶段触发预期异常');
  const report = readCompatStatus();
  assert.equal(report.ok, false);
  assert.equal(report.state, 'failed');
  assert.equal(report.stage, 'wiring');
  assert.match(report.summary, /拦截异常/);
  assert.match(report.summary, /可能已有部分能力注册/);
  assert.ok(report.error.includes('[已脱敏]'));
  const persisted = readFileSync(statusFile, 'utf8');
  for (const secret of [leaked, 'plain-secret', 'npm_SECRETSECRETSECRETSECRET']) {
    assert.ok(!persisted.includes(secret), '状态文件不得包含秘密');
    assert.ok(!JSON.stringify(report.interfaces).includes(secret));
    assert.ok(!logs.warn.join('\n').includes(secret), '日志不得包含秘密');
    assert.ok(!stderr.join('\n').includes(secret), 'stderr 不得包含秘密');
  }
  assert.ok(logs.warn.some((line) => line.includes('拦截异常')));
  assert.ok(stderr.some((line) => line.includes('拦截异常')));
});
