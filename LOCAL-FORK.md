# dsh-git-push Windows 维护版

当前版本：`3.2.4-local.6`。
上游基线：`dsh-git-push@3.2.4`，GitHub `EIGHTfs/dsh-git-push` 的 `master`（`140a9493e4f703071e7825f55d25ec917aaff1c7`）。  
公开仓库：<https://github.com/www1223990/dsh-git-push-local>。  
本机工作目录：`D:\dsh-home\dsh-git-push-local`。

## 为什么有这个版本

Windows 上原版通过 `spawnSync('npm.cmd', ...)` 启动 npm，桌面宿主可能报 `EINVAL` 或找不到 `npm`，于是插件误显示“配置失败”。实际上 npm 凭据是正常的。

第一项修复是 npm 的启动方式：先用配套的 `node.exe` 直接运行 `npm-cli.js`，找不到配套 Node 时再使用宿主可执行文件的 Node 模式。npm 的包、命令、token 存储位置和界面都没有改变，修复集中在 `lib/npm/registry.js`，并附带了回归测试。

`3.2.4-local.2` 紧急修复 DSH `0.3.0-rc.2` 下的启动崩溃：旧维护版使用手写 fallback Schema，并直接调用 `settings.configure()` / `settings.describe()`，与 SettingsForms 接口不兼容。现在 `Config` 使用真实 `@deepseek-ai/schemastery` 实例、保留官方 `role('secret')` 脱敏元数据；现代宿主不再调用这两个设置接口，由 SettingsForms 按官方约定读取，旧宿主仍保留 `register()` 兼容分支。

`3.2.4-local.3` 增加升级前兼容性自检：插件启动时先探测 Cordis Context、宿主工具接口与配置 Schema，**缺启动必需接口就安全停用并说明原因，不再继续硬接线**；可选接口缺失时进入降级模式并跳过相应功能；接线阶段抛出的异常会被拦截并写入诊断报告。新增只读命令 `npm run compat:check`（支持 `-- --json`），在升级 DSH 前可用当前 DSH 安装包中的真实 Cordis 环境预演检查，不必先启用插件冒险重启 Host。

`3.2.4-local.4` 修复 DSH `0.3.0-rc.3` 下本地仓库面板的回归：首次进入本地页会主动加载列表，不再一直停在“正在读取本地仓库列表”；Electron 宿主启动扫描子进程时显式启用 Node 模式，启动失败或非零退出会如实报错，不再误报扫描完成；扫描脚本改用统一的 JSONL 索引读写与文件 URL 动态导入，避免写出旧格式后界面读到 0 个仓库；Windows 完整路径优先匹配，盘符大小写与分隔符不再让索引误退回同名仓库。设置页、GitHub 凭据检测、云端仓库列表与本地扫描均在 rc.3 真机验证。

`3.2.4-local.5` 修复 npm 别名发布包的安装身份与缺 npm CLI 的诊断：仓库源码的包名仍是 `dsh-git-push`，但正式发布到 registry 的暂存副本会把 `package.json`、`bin` 路径与 `cordis.patch.yml` 的包名同步为 `dsh-git-push-local`，避免别名包安装后因内部名称不一致而再次失败，工具 ID 与运行逻辑保持 `dsh-git-push` 不变。缺少 npm CLI 时，`npm-check` 与账号面板会明确返回 `npm-missing` 或 `npm-incomplete`，提示安装带 npm 的 Node.js LTS 并重开 DSH；pnpm 不能替代 npm，特殊安装可用 `NPM_BIN` 指向 `npm-cli.js`。

`3.2.4-local.6` 补修 npm 别名包在浏览器端的加载身份：`local.5` 只同步了 `package.json` 与 `cordis.patch.yml`，但 DSH 以包名作为客户端模块 id，而发布副本里的 `lib/client.js` 仍注册为 `dsh-git-push`，安装别名包后会出现 `loaded without registering "dsh-git-push-local"`。现在暂存发布脚本会同时改写 `__ModuleLoader__.load` 顶层的注册 id 为 `dsh-git-push-local`，并保留 UI slot id、工具 ID 和源码仓库的 `dsh-git-push` 不变；回归测试会阻止再次漏改。

此外同步了维护版自身的版本声明（`lib/self/index.js`），并让克隆防护返回的 git 仓库根路径在 Windows 上统一为原生分隔符（`lib/git/clone.js`）；版本/路径相关的测试也改为接受预发布版本并读取本仓库实际的 `repository.url`，不再写死上游仓库。为了让 Git 安装不需要执行依赖构建脚本，这个 fork 把已构建的 `lib/client.js` 纳入仓库，并移除 `package.json` 的 `prepare` / `prepack` 生命周期脚本（`npm run build:client` 仍保留，改客户端分片后要手动运行并提交产物）。

## 谁可以直接用

- **同一个 DSH 安装里的其他智能体/会话**：它们共用 `desktop` profile，而本机已经装好并启用了这个版本，所以无需重复安装，直接调用 `git_commit_push`、`git_scan`、`npm_publish` 等原有工具即可。
- **另一台机器或独立的 DSH profile**：需要安装一次。代码安装后不包含任何人的 GitHub/npm 凭据；新机器仍要配置自己的凭据，凭据配置不属于安装仓库能代劳的部分。

## 给其他智能体 / 其他机器安装

前提：DSH 所在机器能访问 GitHub，目标 profile 支持安装 bundle。安装前先备份该 profile（本目录只覆盖了本机安装前的备份）。如果 profile 已装官方同名包 `dsh-git-push`，建议先移除它，再安装本 fork，避免同名包冲突。

维护版也发布在 npm registry，包名是 `dsh-git-push-local`，当前版本为 `dsh-git-push-local@3.2.4-local.6`。它只是发布别名：暂存发布副本会把 `package.json`、`bin`、`cordis.patch.yml` 的包名以及 `lib/client.js` 的顶层模块注册 id 同步为别名，源码、工具 ID 与本地 link 安装的 bundle 名仍是 `dsh-git-push`。如果使用 npm 包或该 Git 仓库安装，机器上都需要完整 npm CLI（仅装 pnpm 不等于安装 npm）。

最省事的做法是直接把下面的话交给另一个 DSH 智能体：

> 请先移除已有的 `dsh-git-push` bundle，再用 `plugin_manager` 的 `install_bundle` 安装下面这个 Git 目标，并确认结果来自 Git 仓库、版本为 `3.2.4-local.6`：
> `https://github.com/www1223990/dsh-git-push-local.git#v3.2.4-local.6`

`<提交哈希>` 可在仓库页 Commits 看到，也可以在任一克隆里运行 `git rev-parse HEAD`。固定完整 40 位哈希可复现，DSH 也会把它标记为可更新的 Git 源；想直接跟最新 `main` 可以把 `#<提交哈希>` 换成 `#main`，但每次安装到的内容可能变化。手动安装入口位置取决于 DSH 版本：支持时可在插件页粘贴同一个 Git 地址，或让智能体调用 `plugin_manager` / `install_bundle`（参数名 `target`）。

安装后建议做三步确认：

1. `plugin_manager` 的 `list_plugins` / `list_bundles` 能看到 `dsh-git-push`，版本 `3.2.4-local.6`，依赖来源是 Git 地址而不是 registry 官方包。
2. 实际调用一次 `git_api` 的 `npm-check`：Windows 上不应再出现 npm 启动的 `EINVAL`。如果已配置 npm 凭据，应返回 `ok: true` 和正确的 npm 用户名；如果没有配置，返回未登录也说明启动修复已经生效，只差按 DSH 的账号设置授权（不影响插件安装本身）。
3. 调用 `git_scan` 确认工具已正常注册；提交、推送与 npm 发布再使用该机器自己的 GitHub/npm 凭据。

> 仓库是公开的，所以其他机器/匿名智能体拉代码不需要你的 GitHub token；但 GitHub/npm 凭据不会、也不应该提交进仓库。`audit-sluice` 仍是可选依赖，装不上时只会缺少审计增强，不影响 Git 提交/推送和 Windows npm 修复。

## 本机已经是链接安装

本机的 `D:\dsh-home\dsh-git-push-local` 已经作为本地插件链接到 `desktop` profile，所以：

- 不需要手工复制补丁到 `profiles\desktop\node_modules`；
- 普通升级 DSH 或重新解析 profile 依赖，不会把链接替换成官方包；
- 从 Git 重新安装到本机等于改用 Git 来源，和当前本地链接安装不是同一个依赖来源。

本地 `node_modules` 已安装并锁定可选的 `audit-sluice@0.1.6`（与切换前 profile 中使用的版本一致）；不要删除它，否则审计预处理这类可选能力会缺少实现包。它被 `.gitignore` 排除，不会进入 Git 仓库；其他机器安装时由可选依赖自动解析。

## 本机怎么用与验证

**平时完全照旧。** 在 DSH 里正常说“提交并推送”“扫描仓库”“发布 npm 包”等即可，调用的仍是 `git_commit_push`、`git_scan`、`npm_publish` 等同一组工具。已有的 token、设置、远端仓库和会话都不需要迁移。

在 DSH 的插件管理里，`dsh-git-push` 的版本应显示为 `3.2.4-local.6`，来源是本地目录。也可以在本地目录做启动自检：

```powershell
cd D:\dsh-home\dsh-git-push-local
npm run verify:local
```

自检会实际启动两次 npm 子进程：一次使用正常的 PATH，一次故意把 PATH 清空以验证 Windows 标准安装目录兜底。两项都输出 `PASS` 才算通过。

要验证 DSH 实际使用的凭据，不必再跑 npm 命令；让助手调用一次 `git_api` 的 `npm-check` 即可，应该返回 `ok: true` 和已登录用户名。

### 升级 DSH 前先做兼容性自检

```powershell
cd D:\\dsh-home\\dsh-git-push-local
npm run compat:check            # 人读摘要
npm run compat:check -- --json  # 机器可读结果
```

退出码 `0` 且结论为 `READY`（或缺少可选能力时的 `DEGRADED`）才表示当前插件可以在这套 DSH 上加载；退出码 `1` 且结论为 `BLOCKED` 时，先别重新启用或升级插件。升级前先备份 `profiles\\desktop`（当前可回退的备份见文末）；升级 DSH 后如果自检变为 `BLOCKED`，保持插件禁用，等适配新接口后再启用。

运行中的插件会执行同一套预检，并在每次预检/接线后更新 `<DSH_HOME>\\git-push\\compat-status.json`（本机即 `D:\\dsh-home\\git-push\\compat-status.json`）。这份文件只记录插件/宿主版本、`state`（`ready` / `degraded` / `blocked` / `failed`）、`stage`、接口名和脱敏后的摘要/错误，不包含 token 或配置对象。常见状态：

- `ready` / `stage: wired`：必需和可选接口都可用，插件正常接线。
- `degraded`：缺少可选接口；核心功能照常，缺的能力会写进 `warnings` 并跳过对应接线。
- `blocked`：缺少启动必需接口；插件不调用设置/工具注册入口并直接返回，不抛错到 Host。按 `missingRequired` 指向的接口适配插件后再启用。
- `failed`：预检或接线本身抛错；`stage` 标明失败阶段，`error` 是脱敏摘要。先看该文件与插件日志，再决定回退版本还是修复。

`compat:check` 是只读诊断：不改 profile、不写 `compat-status.json`、不读取凭据，也不会连接正在运行的 Host。若从普通终端启动，脚本会尝试用 `DSH_NODE_EXECUTABLE`（或 `DSH_INSTALL_DIR`）定位并切换到 DSH 自带的 Electron Node 来读取 `app.asar`；找不到安装包时可能误报 `BLOCKED`，此时请在 DSH 提供的终端环境里运行。

## 修改本地代码或重跑检查

```powershell
cd D:\dsh-home\dsh-git-push-local
npm run check       # 语法、JSON、客户端构建等仓库检查
npm run test:local  # 专项回归：Windows npm 启动
npm run build:client
```

改 `lib/client-parts/**` 后要运行 `npm run build:client`，并把更新后的 `lib/client.js` 一起提交。改 `lib` 下的运行时代码后，让助手在插件管理里对 `dsh-git-push` 重新启用一次，触发 profile 重载；必要时重启 DSH。目录是链接安装，不涉及重新打包或重新安装。

## 以后怎么更新

### 1. 升级 DSH 前先预检；再看官方有没有包含修复的新版

每次升级 DSH 前，先运行上面的 `npm run compat:check` 并备份 `profiles\desktop`。装好新 DSH 后、启用插件前再跑一次；若结论为 `BLOCKED`，不要启用该版本。若已启用，查看 `<DSH_HOME>\git-push\compat-status.json` 的 `state` / `stage` / `missingRequired`；状态为 `blocked` 或 `failed` 时先在插件管理里停用或回退到升级前备份，再针对缺失接口修复插件。

```powershell
cd D:\dsh-home\dsh-git-push-local
npm run check:upstream
```

它只读查询 npm 上的官方最新版及其 npm 启动代码，不会改动当前插件：

- 官方仍是 `3.2.4` 且不含修复：继续用当前维护版，不要直接切回官方版。
- 官方出现新版：还要看它是否已经包含等价修复。脚本会给出红/绿提示；无论提示如何，真正切回前都应验证 `npm-check` 成功。

### 2. 官方新版已包含修复：换回官方版

在 DSH 插件管理里移除 `dsh-git-push` 的当前 bundle，再安装/启用 registry 的官方 `dsh-git-push`。或者把下面这句话交给助手执行：

> 把 dsh-git-push 从当前维护版切回官方最新版，保留现有配置并验证 npm-check。

切换只会解除 profile 的链接/依赖，不会删除 `D:\dsh-home\dsh-git-push-local` 目录。需要再切回来时，重新安装这个本地目录即可；其他机器也可以从维护版仓库安装对应提交。

### 3. 官方有新版但还没修 Windows 问题：合并到维护版

把官方新版源码取下来，合入本目录，保留 `lib/npm/registry.js` 的 Windows npm 启动修复，以及本 fork 的入库客户端/无安装期构建脚本的分发调整，然后运行：

```powershell
npm run build:client
npm run check
npm run test:local
npm run verify:local
```

再让助手在 DSH 里做一次真实的 `npm-check`。合并后提交并推送维护版仓库；本机链接安装会立即读取新文件，必要时重新启用插件触发重载。专项修复的独立补丁保存在 `patches/windows-npm-launcher.patch`，方便核对改了什么；如果官方重构了 `registry.js`，以测试通过为准，不要机械套用旧补丁。

## 权限与备份

- 插件仍使用各台机器自己的 npm 与 GitHub 凭据，凭据没有写入本仓库或说明。
- 本机升级/切换前的 profile 清单、锁文件和安装目录备份位于 `D:\dsh-home\backups\dsh-git-push-pre-local-20261216`。
- 本仓库是公开的 GitHub fork，不是 EIGHTfs 的 npm 官方发布包；维护版另以 registry 别名包 `dsh-git-push-local` 发布，源码与工具名仍为 `dsh-git-push`。版本号中的 `local.5` 仅用于区分维护版构建。
