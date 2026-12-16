/**
 * 本地维护版回归：Windows 下 runNpm 必须真正启动 npm，而不是拿 npm.cmd 直接 spawnSync。
 * 在非 Windows 上也验证 PATH 兜底路径，不依赖任何 npm 登录凭据或网络。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveNpmBin, runNpm } from '../../lib/npm/registry.js';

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
