/**
 * 维护版 npm 发布清单回归：暂存副本改包名时必须同时改 package.json、
 * cordis.patch.yml 与 __ModuleLoader__.load 的注册 id，且不能污染本地源码
 * （本地 link 安装仍用 dsh-git-push）。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareNpmRelease, PUBLISH_PACKAGE, SOURCE_PACKAGE } from '../../scripts/prepare-npm-release.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('[npm-release] 暂存副本使用 dsh-git-push-local，清单文件同步改名且源码不被修改', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dshgp-npm-release-'));
  try {
    const outDir = join(tmp, 'package');
    const r = prepareNpmRelease({ root: ROOT, outDir });
    const source = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const staged = JSON.parse(readFileSync(join(outDir, 'package.json'), 'utf8'));
    assert.equal(r.ok, true);
    assert.equal(staged.name, PUBLISH_PACKAGE);
    assert.equal(r.clientModuleId, PUBLISH_PACKAGE);
    assert.equal(staged.version, source.version);
    assert.deepEqual(staged.bin, { 'git-sluice': 'cli.mjs', 'tool-sluice': 'cli-tool.mjs' });
    assert.ok(staged.files.includes('cordis.patch.yml'));
    assert.ok(existsSync(join(outDir, 'lib', 'index.js')));
    assert.ok(existsSync(join(outDir, 'lib', 'client.js')));
    assert.equal(existsSync(join(outDir, 'test')), false);

    const patch = readFileSync(join(outDir, 'cordis.patch.yml'), 'utf8');
    assert.match(patch, /^\s*name: dsh-git-push-local\s*$/m);
    assert.doesNotMatch(patch, /^\s*name: dsh-git-push\s*$/m);
    assert.match(patch, /^\s*- id: dsh-git-push\s*$/m);

    const stagedClient = readFileSync(join(outDir, 'lib', 'client.js'), 'utf8');
    assert.match(stagedClient, /^window\.__ModuleLoader__\.load\(\{\r?\n\s*id: 'dsh-git-push-local',$/m);
    assert.doesNotMatch(stagedClient, /^window\.__ModuleLoader__\.load\(\{\r?\n\s*id: 'dsh-git-push',$/m);

    const original = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(original.name, SOURCE_PACKAGE);
    assert.match(readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8'), /^\s*name: dsh-git-push\s*$/m);
    assert.match(readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8'), /^window\.__ModuleLoader__\.load\(\{\r?\n\s*id: 'dsh-git-push',$/m);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('[npm-release] 拒绝写入源码仓库或复用已有发布目录', () => {
  assert.throws(() => prepareNpmRelease({ root: ROOT, outDir: join(ROOT, 'npm-release-tmp') }), /源码仓库之外/);
  const tmp = mkdtempSync(join(tmpdir(), 'dshgp-npm-release-nonempty-'));
  try {
    writeFileSync(join(tmp, 'old-artifact.txt'), 'must not be deleted\n', 'utf8');
    assert.throws(() => prepareNpmRelease({ root: ROOT, outDir: tmp }), /已存在且非空/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
