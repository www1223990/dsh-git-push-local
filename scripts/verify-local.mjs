#!/usr/bin/env node
/**
 * 本地维护版自检：实际启动 npm 子进程，确认 Windows 不再因 npm.cmd/裸 npm 启动失败。
 * 只读执行 npm --version，不读取或输出任何凭据。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveNpmBin, runNpm } from '../lib/npm/registry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const expected = '3.2.4-local.3';
if (pkg.name !== 'dsh-git-push' || pkg.version !== expected) {
  console.error(`FAIL 包身份不符合预期：${pkg.name}@${pkg.version}（应为 dsh-git-push@${expected}）`);
  process.exit(1);
}

const cases = [
  ['正常 PATH', {}],
  ['空 PATH 兜底', { PATH: '' }],
];
let failed = 0;
for (const [label, env] of cases) {
  const r = runNpm(['--version'], { timeoutMs: 30_000, env });
  if (r.ok && /^\d+\.\d+\.\d+/.test(r.stdout)) {
    console.log(`PASS ${label}：npm ${r.stdout}（入口 ${r.bin}）`);
  } else {
    failed++;
    console.error(`FAIL ${label}：${r.error || `exit ${r.code}`}（入口 ${r.bin}）`);
  }
}
if (failed) process.exit(1);
console.log(`PASS 本地版 ${pkg.name}@${pkg.version} 的 npm 启动验证完成`);
