#!/usr/bin/env node
/**
 * 只读检查官方 npm 最新版是否已经包含 Windows npm 启动修复。
 * 不升级、不修改 profile、不读取凭据；CDN 短暂不可用时以“无法判断”退出。
 */
const PACKAGE = 'dsh-git-push';
const BASE_VERSION = '3.2.4';
const LOCAL_VERSION = '3.2.4-local.4';

async function getText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: '*/*', 'user-agent': 'dsh-git-push-local-check' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

let meta;
try {
  meta = JSON.parse(await getText(`https://registry.npmjs.org/${PACKAGE}/latest`));
} catch (e) {
  console.error(`UNKNOWN 无法读取 npm 最新版信息：${e?.message || e}`);
  process.exit(2);
}
const latest = String(meta.version || '');
console.log(`本地版 ${PACKAGE}@${LOCAL_VERSION}（基于官方 ${BASE_VERSION}）`);
console.log(`官方 npm 最新版：${latest || '（无版本号）'}`);

if (!latest) process.exit(2);
if (latest === BASE_VERSION) {
  console.log('→ 官方仍是本地 fork 所基于的版本；继续使用本地版。');
  process.exit(0);
}

// 官方新版：从公开 CDN 读取实际发布的启动代码，检查是否已含等价修复。
let source = '';
let sourceFrom = '';
for (const url of [
  `https://unpkg.com/${PACKAGE}@${encodeURIComponent(latest)}/lib/npm/registry.js`,
  `https://cdn.jsdelivr.net/npm/${PACKAGE}@${encodeURIComponent(latest)}/lib/npm/registry.js`,
]) {
  try {
    source = await getText(url);
    sourceFrom = url;
    break;
  } catch { /* 尝试下一个公开源 */ }
}
if (!source) {
  console.log('UNKNOWN 官方有新版，但读取发布代码失败；先不要切回，稍后重试或让助手核对。');
  process.exit(2);
}
const hasFix = source.includes('resolveNpmCli') && source.includes('spawnSync(command, spawnArgs');
if (hasFix) {
  console.log('→ 官方新版看起来已包含等价的 Windows npm 启动修复。');
  console.log('  切回前请先在 DSH 验证 npm-check；确认通过后可切回官方版。');
} else {
  console.log('→ 官方新版尚未包含本地修复；不要直接切回，先合并本地 fork 并重跑测试。');
}
console.log(`  （检查来源：${sourceFrom}；基于代码标记，仅作升级参考）`);
