#!/usr/bin/env node
/**
 * 为维护版生成可发布的 npm 暂存目录（不修改源码仓库、不发布、不接触凭据）。
 *
 * 为什么需要：上游官方包 dsh-git-push 不属于本账号，维护版在 npm 上以别名
 *   dsh-git-push-local 发布。改名必须同时覆盖 package.json、cordis.patch.yml
 *   和 lib/client.js 的 __ModuleLoader__.load 注册 id：DSH 以 package.json 的
 *   name 作为客户端模块 id，只改前两处会让页面报 loaded without registering。
 *
 * 用法：
 *   node scripts/prepare-npm-release.mjs --out D:\dsh-home\cache\npm-fork-publish\local.5
 * 然后把 --out 指向的目录交给 npm_publish。目标目录必须不存在或为空，避免误删旧文件。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_PACKAGE = 'dsh-git-push';
export const PUBLISH_PACKAGE = 'dsh-git-push-local';
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, '..');

function parseArgs(argv) {
  const out = { out: '', root: DEFAULT_ROOT, packageName: PUBLISH_PACKAGE };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out.out = argv[++i] || '';
    else if (argv[i] === '--root') out.root = argv[++i] || '';
    else if (argv[i] === '--name') out.packageName = argv[++i] || '';
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
  }
  return out;
}

/**
 * 复制 runtime files 到空目录，并且只改写暂存副本的包身份。
 * @param {{root?:string,outDir:string,packageName?:string}} options
 */
export function prepareNpmRelease({ root = DEFAULT_ROOT, outDir, packageName = PUBLISH_PACKAGE } = {}) {
  if (!outDir) throw new Error('缺少输出目录（--out）');
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(packageName)) throw new Error(`发布包名不合法：${packageName}`);
  const rootAbs = resolve(root);
  const outAbs = resolve(outDir);
  const rootKey = rootAbs.toLowerCase();
  const outKey = outAbs.toLowerCase();
  if (outKey === rootKey || outKey.startsWith(rootKey + sep) || outKey === parse(outAbs).root.toLowerCase()) {
    throw new Error('输出目录必须位于源码仓库之外，且不能是磁盘根目录');
  }
  const pkgPath = join(rootAbs, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  if (pkg.name !== SOURCE_PACKAGE) {
    throw new Error(`源码包名应为 ${SOURCE_PACKAGE}，实际为 ${pkg.name}；拒绝生成发布物`);
  }
  if (!pkg.version || !Array.isArray(pkg.files)) throw new Error('源码 package.json 缺少 version 或 files');
  if (existsSync(outAbs)) {
    if (!statSync(outAbs).isDirectory() || readdirSync(outAbs).length) {
      throw new Error(`输出目录已存在且非空，请换一个全新目录：${outAbs}`);
    }
  } else {
    mkdirSync(outAbs, { recursive: true });
  }

  const copied = [];
  for (const entry of ['package.json', ...pkg.files]) {
    const normalized = String(entry).replace(/\\/g, '/');
    if (isAbsolute(normalized) || normalized.split('/').includes('..')) throw new Error(`files 条目不安全：${entry}`);
    const src = join(rootAbs, ...normalized.split('/'));
    const dst = join(outAbs, ...normalized.split('/'));
    if (!existsSync(src)) throw new Error(`缺少 files 声明的文件：${entry}`);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst, { recursive: true });
    copied.push(normalized);
  }

  // 1) 暂存副本改用维护版在 npm 上的真实包名，并规范化 bin（npm 不接受 ./ 前缀）。
  pkg.name = packageName;
  pkg.bin = Object.fromEntries(Object.entries(pkg.bin || {}).map(([key, value]) => [key, String(value).replace(/^\.\//, '')]));
  writeFileSync(join(outAbs, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  // 2) DSH 的 bundle patch 行名就是安装时查询的包名，必须与暂存 package.json 一致。
  const patchPath = join(outAbs, 'cordis.patch.yml');
  let patch = readFileSync(patchPath, 'utf8');
  const row = /^(\s*)name:\s*dsh-git-push\s*$/gm;
  const rows = [...patch.matchAll(row)];
  if (rows.length !== 1) throw new Error(`cordis.patch.yml 应恰有一行插件 name，实际 ${rows.length} 行`);
  patch = patch.replace(row, `$1name: ${packageName}`);
  if (!new RegExp(`^\\s*name:\\s*${packageName}\\s*$`, 'm').test(patch)) throw new Error('cordis.patch.yml 包名改写失败');
  writeFileSync(patchPath, patch, 'utf8');

  // 3) DSH client-modules 以 package.json 的 name 作为模块 id，并要求
  //    __ModuleLoader__.load({ id }) 用同一个 id 注册。只改包名会让浏览器报
  //    loaded without registering，因此发布副本必须同步改写客户端注册 id。
  //    仅改文件最前面的模块注册块，不能动后面的 UI slot id 等内部标识。
  const clientPath = join(outAbs, 'lib', 'client.js');
  if (!existsSync(clientPath)) throw new Error('发布副本缺少 lib/client.js');
  let client = readFileSync(clientPath, 'utf8');
  const loadHead = /^([ \t]*window\.__ModuleLoader__\.load\(\{[ \t]*\r?\n[ \t]*id:[ \t]*)(['"])dsh-git-push\2/m;
  const loadMatches = [...client.matchAll(new RegExp(loadHead.source, 'gm'))];
  if (loadMatches.length !== 1) {
    throw new Error(`lib/client.js 应恰有一处顶层 __ModuleLoader__.load 注册 id=dsh-git-push，实际 ${loadMatches.length} 处`);
  }
  client = client.replace(loadHead, (_matched, prefix) => `${prefix}'${packageName}'`);
  const registeredId = client.match(/^[ \t]*window\.__ModuleLoader__\.load\(\{[ \t]*\r?\n[ \t]*id:[ \t]*['"]([^'"]+)['"]/m)?.[1];
  if (registeredId !== packageName) throw new Error(`lib/client.js 客户端注册 id 改写失败（得到 ${registeredId ?? '无'}）`);
  writeFileSync(clientPath, client, 'utf8');

  return { ok: true, root: rootAbs, outDir: outAbs, name: packageName, clientModuleId: registeredId, version: pkg.version, copied };
}

const cli = parseArgs(process.argv.slice(2));
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (cli.help) {
    console.log('用法：node scripts/prepare-npm-release.mjs --out <仓库之外的全新目录> [--name dsh-git-push-local]');
  } else {
    try {
      const r = prepareNpmRelease({ root: cli.root, outDir: cli.out, packageName: cli.packageName });
      console.log(JSON.stringify(r, null, 2));
    } catch (e) {
      console.error(`生成 npm 发布暂存目录失败：${String(e?.message || e)}`);
      process.exitCode = 1;
    }
  }
}
