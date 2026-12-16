#!/usr/bin/env node
/**
 * 升级前兼容性自检（只读，不改 DSH、不写兼容状态、不读取凭据）。
 *
 * 用当前 DSH 安装包里的真实 Cordis Context 探测 dsh-git-push 启动所需接口：
 *   · 必需接口齐全 => READY（退出码 0；缺可选接口则为 DEGRADED，退出码仍为 0）
 *   · 缺必需接口 => BLOCKED（退出码 1，先别启用/升级插件，避免 Host 启动链路被拖垮）
 *
 * 用法：npm run compat:check            （人读摘要）
 *       npm run compat:check -- --json （机器可读 JSON）
 *
 * Windows 上 DSH 多打包在 app.asar 内：普通 Node 读不了 asar，脚本会自动用
 * DSH_NODE_EXECUTABLE（如 DSH_NODE_EXECUTABLE 或 DSH 提供的 node 路径）以
 * ELECTRON_RUN_AS_NODE=1 重新执行自己，再加载真实宿主模块。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), '..');
const argv = process.argv.slice(2);
const jsonMode = argv.includes('--json');

function fail(message) {
  console.error(`[compat:check] ${message}`);
  process.exit(1);
}

function printHuman(report, info) {
  console.log('dsh-git-push 升级前兼容性自检（只读）');
  console.log(`宿主版本：${report.hostVersion || '未知（DSH_INSTALL_DIR 未指向完整安装）'}`);
  console.log(`插件版本：${report.pluginVersion}`);
  console.log(`结论：${String(report.state || '').toUpperCase()} — ${report.summary}`);
  for (const item of report.interfaces || []) {
    const mark = item.ok ? 'OK' : (item.required ? '缺必需' : '缺可选');
    console.log(`  [${mark}] ${item.id}${item.detail ? ` — ${item.detail}` : ''}`);
  }
  if (info.hostDir) console.log(`宿主包目录：${info.hostDir}`);
  if (info.notices?.length) {
    console.log('诊断备注：');
    for (const line of info.notices) console.log(`  - ${line}`);
  }
  if (!report.ok) {
    console.log('处理建议：不要启用当前插件版本；升级 DSH 或修复兼容层后重新运行本命令。');
  }
}

try {
  // 1) 普通 Node 在 Windows 上无法读取 asar 内的宿主模块：切到真实 Electron Node。
  if (!process.versions.electron && process.env.DSH_GIT_PUSH_COMPAT_NO_REEXEC !== '1') {
    const nodeExe = String(process.env.DSH_NODE_EXECUTABLE || '').trim();
    const installed = String(process.env.DSH_INSTALL_DIR || '').trim();
    const exeOk = nodeExe && existsSync(nodeExe);
    const packagedHint = /\.asar([\\/]|$)/i.test(installed)
      || (nodeExe && existsSync(join(dirname(nodeExe), 'resources', 'app.asar')));
    if (exeOk && packagedHint) {
      const child = spawnSync(nodeExe, [SELF, ...argv], {
        cwd: ROOT,
        stdio: 'inherit',
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          DSH_GIT_PUSH_COMPAT_NO_REEXEC: '1',
          ...(installed ? {} : { DSH_INSTALL_DIR: join(dirname(nodeExe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh') }),
        },
      });
      process.exit(child.status ?? 1);
    }
  }

  function discoverInstallDir() {
    const env = String(process.env.DSH_INSTALL_DIR || '').trim();
    if (env && existsSync(join(env, 'package.json'))) return resolve(env);
    const exeDir = dirname(process.execPath);
    for (const candidate of [
      join(exeDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'),
      join(exeDir, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'),
    ]) {
      if (existsSync(join(candidate, 'package.json'))) return candidate;
    }
    return '';
  }

  const hostDir = discoverInstallDir();
  if (!hostDir) fail('未找到 DSH 安装包（需要 DSH_INSTALL_DIR 或从 DSH 提供的 node 环境运行）');

  // 2) 用宿主自己的 Cordis 创建空白诊断 Context（不挂在桌面 Host 上，不注册任何服务/工具）。
  const modulesRoot = resolve(hostDir, '..', '..');
  const cordisEntry = join(modulesRoot, '@deepseek-ai', 'cordis', 'lib', 'index.js');
  if (!existsSync(cordisEntry)) fail('未找到 DSH 内置 Cordis 模块');
  const { Context } = await import(pathToFileURL(cordisEntry).href);
  if (typeof Context !== 'function') fail('DSH 内置 Cordis 未导出 Context');

  const compat = await import(pathToFileURL(join(ROOT, 'lib', 'app', 'host-compat.js')).href);
  const plugin = await import(pathToFileURL(join(ROOT, 'lib', 'plugin', 'index.js')).href);
  const notices = [];
  const logger = {
    info() {},
    warn: (...args) => notices.push(args.map(String).join(' ')),
    error: (...args) => notices.push(args.map(String).join(' ')),
  };

  // 3) 与插件 apply() 完全同一套探测函数与加载器（含 DSH_INSTALL_DIR 回退加载）。
  const ctx = new Context();
  const checked = await compat.checkHostCompatibility(ctx, {
    logger,
    loadDefineTool: plugin.loadDefineTool,
    loadCreateUserMessage: plugin.loadCreateUserMessage,
    hostVersion: compat.detectHostVersion(),
  });
  const report = checked.report;
  const info = { hostDir, notices };

  if (jsonMode) console.log(JSON.stringify({ report, info }, null, 2));
  else printHuman(report, info);
  process.exit(report.ok ? 0 : 1);
} catch (error) {
  const message = String(error?.stack || error?.message || error).slice(0, 2000);
  if (jsonMode) console.log(JSON.stringify({ ok: false, state: 'failed', error: message }, null, 2));
  else console.error(`[compat:check] 自检脚本自身失败：${message}`);
  process.exit(1);
}
