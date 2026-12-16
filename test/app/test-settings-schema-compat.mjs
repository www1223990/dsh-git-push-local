/**
 * SettingsForms 兼容回归（2026-12-16）
 *
 * 这次修的是两个叠加的接口错误：
 *   ① schema.js 在找不到 schemastery 时伪造了一个“只有 meta”的假 Schema。DSH 0.3 的
 *      SettingsForms.volatileForm / plainSchema 读取真实 Schema 的 type/dict/inner 与
 *      toJSON()；伪对象无法兑现契约，设置读取链路可能直接抛错。
 *   ② apply.js 在 0.2+ 分支调用 settings.configure({auto:false}) / settings.describe()。
 *      configure 需要登记到所属插件并释放底层逻辑资源；describe 还会遍历所有插件并投影
 *      volatile 字段。两者都不是启动期必须动作，失败会拖垮设置读取链路。
 *
 * 修复后的硬约束：
 *   · Config 必须永远是真实 schemastery 实例，并保留 object/dict/secret 元数据；
 *   · 插件没有 volatile 配置字段，SettingsForms 不会为它生成自动表单；自有 UI 继续用私有
 *     config.json，因此 apply 不得在现代宿主调用 configure()/describe()；
 *   · 旧宿主仍有 register() 时才走兼容分支，不改变旧行为；
 *   · 按官方 redactSecrets 的判定条件检查 githubToken，防以后有人再次用残缺对象替换 schema。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { SettingsForms, redactSecrets } from '@deepseek-ai/dsh-settings';
import { Config, apply } from '../../lib/index.js';
import { GIT_PUSH_SETTINGS_NS } from '../../lib/app/constants.js';
import { setDefineToolOverride } from '../../lib/plugin/index.js';

const silentLog = { info() {}, warn() {}, error() {} };
// 本文件验证的是 SettingsForms 契约；用恒等夹具替代普通 Node 环境没有的 Host 工具加载器。
setDefineToolOverride((spec) => spec);
process.env.DSH_GIT_PUSH_COMPAT_STATUS_FILE = join(tmpdir(), `dshgp-test-compat-settings-${process.pid}.json`);

/** 构造只含现代 SettingsForms 接口的最小宿主；接口被调用就记录，便于断言“绝不触碰”。 */
function makeModernHost() {
  const calls = [];
  const settings = {
    configure(...args) {
      calls.push({ method: 'configure', args });
      throw new Error('modern host must not call settings.configure');
    },
    describe(...args) {
      calls.push({ method: 'describe', args });
      throw new Error('modern host must not call settings.describe');
    },
  };
  const ctx = {
    logger: silentLog,
    get: (key) => (key === 'log' ? silentLog : undefined),
    inject: (keys, fn) => {
      if (keys.includes('settings')) {
        fn({ get: (key) => (key === 'settings' ? settings : undefined), settings });
      }
    },
  };
  return { ctx, calls };
}

/** 等价于官方 volatileForm 的字段发现规则：顶层或任一字段带 meta.volatile 才算可编辑。 */
function volatileFieldPaths(node, path = [], found = []) {
  if (node?.meta?.volatile) {
    found.push(path);
    return found;
  }
  if (node?.type === 'object') {
    for (const [key, child] of Object.entries(node.dict ?? {})) {
      volatileFieldPaths(child, [...path, key], found);
    }
  }
  return found;
}

test('真实 Schema 契约：Config 是 schemastery 实例，toJSON() 可被宿主重建', () => {
  assert.ok(Config instanceof Schema, 'Config 必须是真实 schemastery Schema，不得再回退到伪对象');
  assert.equal(typeof Config, 'function', 'Schema 应可调用以解析/生成默认配置');
  assert.equal(typeof Config.toJSON, 'function', 'SettingsForms 依赖 schema.toJSON()');
  assert.equal(typeof Config.meta, 'object');
  const json = Config.toJSON();
  assert.equal(typeof json.uid, 'number');
  assert.ok(json.refs && typeof json.refs === 'object', '序列化必须带 refs 索引');
  assert.equal(json.refs[json.uid]?.type, 'object', '顶层序列化节点必须保留 object 类型');
  const githubTokenRef = json.refs[json.uid]?.dict?.githubToken;
  assert.equal(json.refs[githubTokenRef]?.meta?.role, 'secret', 'githubToken 的 secret 元数据不能丢');
});

test('SettingsForms：Config 无 volatile 字段，官方 volatileForm 语义下不会投影表单', () => {
  assert.deepEqual(volatileFieldPaths(Config), [], 'Config 没有 volatile 字段，Host 不应生成自动表单');
  const schemaJson = Config.toJSON();
  const refs = Object.values(schemaJson.refs ?? {});
  assert.ok(refs.length > 1);
  assert.equal(refs.some((ref) => ref?.meta?.volatile === true), false, '任何嵌套节点都不能误标 volatile');
  // 反例自证：若将来真的声明了 volatile，上面的遍历必须能发现它，而不是恒返回空。
  const probe = Schema.object({ live: Schema.string().description('probe').volatile() });
  assert.deepEqual(volatileFieldPaths(probe), [['live']]);
});

test('apply：现代 SettingsForms 宿主启动时不调用 configure() / describe()', async () => {
  const { ctx, calls } = makeModernHost();
  assert.equal(await apply(ctx, {}), undefined);
  assert.deepEqual(calls, [], '自有 UI + config.json 模式下，启动期不触碰 SettingsForms 设置接口');
});

test('真实 SettingsForms.describe：面对已加载的 0.3.0-rc.2 生效插件返回空表单且不抛错', () => {
  // 调用官方安装包的 SettingsForms.prototype.describe；仅用最小夹具替代 Cordis 注入。
  // 真实 describe 会检查 entry.fiber.state === 2（ACTIVE），再由官方 volatileForm
  // 检查 entry.fiber.runtime.Config。这里故意保留完整 ACTIVE 路径，确保不会因为
  // 提前 return 而让测试空转；若 Config 含 volatile 或不是真实 Schema，后续投影会暴露。
  const emitted = [];
  const entry = {
    id: GIT_PUSH_SETTINGS_NS,
    fiber: {
      uid: 1,
      state: 2,
      runtime: { Config },
      ctx: { fiber: {} },
      effectiveConfig: {},
    },
    options: { id: GIT_PUSH_SETTINGS_NS, config: {} },
  };
  const host = Object.assign(Object.create(SettingsForms.prototype), {
    ownerContext: {
      configEditor: { configuration: () => [{ entry, inherited: {}, override: {} }] },
      emit: (...args) => emitted.push(args),
    },
    presentations: new Map(),
    revisions: new Map(),
  });
  const descriptors = SettingsForms.prototype.describe.call(host, { redactSecrets: true });
  assert.deepEqual(descriptors, [], '真实 SettingsForms 不应为本插件的 Config 投影自动设置表单');
  assert.deepEqual(emitted, [], '空表单不应触发 settings/document-updated');
  assert.equal(host.revisions.size, 0);
});

test('apply：旧宿主仍提供 register 时保留兼容接线', async () => {
  const captured = {};
  const scope = {
    get: () => ({}),
    watch: (callback) => { captured.watch = callback; },
  };
  const settings = {
    register(ns, schema, options) {
      captured.ns = ns;
      captured.schema = schema;
      captured.options = options;
      return scope;
    },
  };
  const ctx = {
    logger: silentLog,
    get: (key) => (key === 'log' ? silentLog : undefined),
    inject: (keys, fn) => {
      if (keys.includes('settings')) {
        fn({ get: (key) => (key === 'settings' ? settings : undefined), settings });
      }
    },
  };
  assert.equal(await apply(ctx, {}), undefined);
  assert.equal(captured.ns, GIT_PUSH_SETTINGS_NS);
  assert.equal(captured.schema, Config, '旧宿主拿到的也必须是同一个真实 Config');
  assert.equal(typeof captured.options?.base, 'object');
  assert.equal(typeof captured.watch, 'function');
});

test('真实 Cordis 4.2.0：加载插件不调用 SettingsForms.configure/describe，effectiveConfig 可读', async () => {
  const oldHome = process.env.DSH_HOME;
  // 使用系统/调用方指定的临时目录，不能污染仓库工作树（Windows 沙箱可通过 TEMP 重定向）。
  const tempHome = mkdtempSync(join(tmpdir(), 'dsh-gp-settings-compat-'));
  process.env.DSH_HOME = tempHome;
  let fiber;
  try {
    const ctx = new Context();
    const events = [];
    const hostErrors = [];
    const calls = { configure: 0, describe: 0 };
    // 使用真实 SettingsForms 原型：它不是手写 mock，且没有旧的 register 方法。
    // 仅替身化外部宿主依赖（ownerContext/configEditor），并由 Cordis 真正注入 settings。
    const settings = Object.assign(Object.create(SettingsForms.prototype), {
      ownerContext: {
        fiber: { state: 2 },
        logger: { error: (...args) => hostErrors.push(args), warn() {}, info() {} },
        emit: (...args) => events.push(args),
      },
      presentations: new Map(),
      revisions: new Map(),
      closed: false,
      scheduled: false,
    });
    settings.configure = function (...args) {
      calls.configure += 1;
      return SettingsForms.prototype.configure.apply(this, args);
    };
    settings.describe = function (...args) {
      calls.describe += 1;
      return SettingsForms.prototype.describe.apply(this, args);
    };
    assert.equal(typeof settings.configure, 'function');
    assert.equal(typeof settings.describe, 'function');
    assert.equal(typeof settings.register, 'undefined', '现代 SettingsForms 不提供 register，不能误走旧宿主分支');
    ctx.provide('settings', settings);

    fiber = ctx.plugin({ name: 'dsh-git-push-regression', apply, Config }, {
      workspaceRoot: tempHome,
      preCommit: { enabled: false },
      injectSystemPrompt: false,
    });
    await fiber;
    // 给 configure()/invalidate() 可能排入的微任务一个执行机会；若插件误调用，计数/报错会暴露。
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fiber.state, 2, '插件 fiber 必须进入 ACTIVE');
    assert.equal(fiber.runtime.Config, Config);
    assert.equal(fiber.effectiveConfig.preCommit.enabled, false, 'Cordis 必须按真实 Schema 解析传入配置');
    assert.equal(fiber.effectiveConfig.injectSystemPrompt, false);
    assert.equal(fiber.effectiveConfig.maxCloneFileMB, 10, '未传字段应获得 Schema 默认值');
    assert.equal(calls.configure, 0, '启动期不得调用 SettingsForms.configure');
    assert.equal(calls.describe, 0, '启动期不得调用 SettingsForms.describe');
    assert.equal(settings.presentations.size, 0);
    assert.equal(settings.revisions.size, 0);
    assert.deepEqual(events, []);
    assert.deepEqual(hostErrors, []);

    // 用真实 Cordis fiber 作为配置条目，再让官方 SettingsForms.describe 投影；
    // Config 若仍有残缺结构或误标 volatile，此调用会在投影路径暴露。
    const entry = {
      id: GIT_PUSH_SETTINGS_NS,
      fiber,
      options: { id: GIT_PUSH_SETTINGS_NS, config: {} },
    };
    settings.ownerContext.configEditor = {
      configuration: () => [{ entry, inherited: {}, override: {} }],
    };
    assert.deepEqual(settings.describe({ redactSecrets: true }), []);
    assert.equal(calls.describe, 1, '上述 describe 只应是测试主动调用的一次');
    assert.deepEqual(events, []);
  } finally {
    if (fiber && fiber.state !== 4) await fiber.dispose();
    if (oldHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test('真实 Schema 形状：githubToken 保留字符串类型与 secret 标记', () => {
  const githubToken = Config.dict.githubToken;
  assert.ok(githubToken);
  assert.equal(githubToken.type, 'string');
  assert.equal(githubToken.meta.role, 'secret');
  const maxClone = Config.dict.maxCloneFileMB;
  assert.equal(maxClone.type, 'number');
});

test('真实 Schema 形状：容器把子 schema 挂在 dict / inner 上', () => {
  const extraRepos = Config.dict.extraRepos;
  assert.equal(extraRepos.type, 'array');
  assert.ok(extraRepos.inner);

  const preCommit = Config.dict.preCommit;
  assert.equal(preCommit.type, 'object');
  assert.ok(preCommit.dict?.stages);

  const stages = preCommit.dict.stages;
  assert.equal(stages.type, 'array');
  assert.equal(stages.inner?.type, 'object');
  assert.ok(stages.inner?.dict?.provider);
});

test('官方 redactSecrets：githubToken 被删、sshPub 与普通字段保留，入参不变', () => {
  const token = 'ghp_' + 'A'.repeat(36);
  const value = { githubToken: token, sshPub: 'ssh-ed25519 AAAAdemo', maxCloneFileMB: 10 };
  const { value: out, secrets: found } = redactSecrets(Config, value);
  assert.equal(out.githubToken, undefined);
  assert.equal(out.sshPub, 'ssh-ed25519 AAAAdemo');
  assert.equal(out.maxCloneFileMB, 10);
  assert.equal(value.githubToken, token, '脱敏只能返回副本');
  assert.deepEqual(found, [
    { path: ['githubToken'], set: true },
    { path: ['npmToken'], set: false },
  ], '官方脱敏还要报告另一个已声明的敏感槽位 npmToken 当前未设置');
});
