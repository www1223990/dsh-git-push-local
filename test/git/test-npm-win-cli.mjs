/**
 * 本地维护版回归：Windows 下 runNpm 必须真正启动 npm，而不是拿 npm.cmd 直接 spawnSync。
 * 在非 Windows 上也验证 PATH 兜底路径，不依赖任何 npm 登录凭据或网络。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderNpmAccountBlock } from '../../lib/npm/account.js';
import { NPM_MISSING_HINT, resolveNpmBin, runNpm, whoami } from '../../lib/npm/registry.js';

const VERSION = /^\d+\.\d+\.\d+/;

test('[local-win] resolveNpmBin 在空 PATH 时仍能找到 Node 同目录的 npm', () => {
  const bin = resolveNpmBin({ env: { PATH: '' } });
  assert.notEqual(bin, 'npm');
  assert.match(bin, /npm(?:\.cmd|\.exe)?$/i);
});

test('[local-win] runNpm 使用正常 PATH 可启动（Windows 下验证 .cmd 不会被直接 spawnSync）', () => {
  const r = runNpm(['--version'], { timeoutMs: 30_000 });
  assert.equal(r.ok, true, r.error || `exit ${r.code}`);
  assert.match(r.stdout, VERSION);
});

test('[local-win] runNpm 在 PATH 清空时可从 Node 标准安装兜底启动', () => {
  const r = runNpm(['--version'], { timeoutMs: 30_000, env: { PATH: '' } });
  assert.equal(r.ok, true, r.error || `exit ${r.code}`);
  assert.match(r.stdout, VERSION);
});

test('[local-win] 找不到 npm 时 whoami 明确报告环境缺少 npm CLI，而不是 token 错误', () => {
  const r = whoami({ env: { NPM_BIN: 'npm' } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'npm-missing');
  assert.match(r.error, /缺少 npm CLI/);
  assert.match(r.error, /Node\.js LTS/);
  assert.match(r.error, /NPM_BIN/);
  assert.match(r.error, /pnpm 不能替代 npm/);
  assert.ok(NPM_MISSING_HINT.length > 20);
});

test('[local-win] 无效 NPM_BIN 返回可操作提示，账号面板原样展示原因', () => {
  const missing = join(tmpdir(), 'dshgp-definitely-no-npm-dir', process.platform === 'win32' ? 'npm.cmd' : 'npm');
  const r = runNpm(['whoami'], { env: { NPM_BIN: missing }, timeoutMs: 2000 });
  assert.equal(r.ok, false);
  assert.ok(['npm-missing', 'npm-incomplete'].includes(r.reason), `实际 reason=${r.reason}`);
  assert.match(r.error, /缺少 npm CLI|安装不完整/);
  const block = renderNpmAccountBlock({ ok: false, error: r.error }, { configured: true, registry: 'https://registry.npmjs.org/' });
  assert.match(block, /缺少 npm CLI|安装不完整/);
  assert.match(block, /Node\.js LTS/);
});
