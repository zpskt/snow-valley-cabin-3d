# AGENTS.md · 项目协作与多线程并行开发规则

本文件适用于「雪山木屋村落」3D 场景项目的所有参与者：人类开发者、AI 助手（ZCode / OpenCode / Kiro 等）与自动化脚本。

目标：多线程 / 多会话并行开发时互不干扰，`main` 分支始终保持可运行、可交付。

涉及单品模型精修时，开始前必须先阅读并遵守《[三维模型精修规范](./三维模型精修规范.md)》。

## 1. 铁律（强制）

1. **禁止直接在主分支 `main` 上修改任何受版本控制的文件**（代码、文档、配置、bundle 都包括），禁止直接在 `main` 上 `git commit` / `git push` 新改动。
2. **每个对话 / 线程在开始修改前**，必须先从最新 `origin/main` 创建独立分支和独立 Git 工作树（worktree），所有编辑、打包、测试都在该工作树内完成。
3. **一个分支只做一件事**；不同对话 / 线程使用不同分支、不同工作树，不共用、不切换同一工作树。
4. 修改完成并**在工作树内验证通过**后，才允许合并回 `main`；多个分支按顺序（串行）合并，合并前必须先同步最新 `main` 并重新验证。
5. 合并完成后，**立即清理**对应的工作树和分支（本地分支，以及若已推送过的远端分支）。
6. 只读查询（读代码、搜索、答疑、查看日志、截图）不需要建分支；只要会改动文件，一律走分支 + worktree，没有例外。
7. 禁止对 `main` 强推（`git push --force` / `--force-with-lease`）；禁止 `git reset --hard` 已推送的 `main`；需要回退用 `git revert`。
8. 禁止提交密钥、token、个人私有配置、`.opencode/`、`.worktrees/`、`node_modules/`、测试截图等临时产物。
9. **涉及任何单品模型精修**（几何、材质、贴图、结构、细节、风化、倒角等）前，必须先完整阅读并遵守《[三维模型精修规范](./三维模型精修规范.md)》；未阅读规范不得开始精修改动。精修须保持原有艺术风格 / 尺寸比例 / 整体造型，使用 PBR 物理材质与真实扫描贴图，按规范做同机位近景 / 远景对比与性能验收；未达到规范验收项不得合并。

## 2. 标准工作流

### 2.1 开始：同步主分支并创建工作树

在仓库主工作区（主工作区只用来同步 `main` 和合并，不改代码）：

```bash
git fetch origin --prune
git switch main
git pull --ff-only origin main
mkdir -p .worktrees
git worktree add --no-track -b <type>/<topic> .worktrees/<type>-<topic> origin/main
cd .worktrees/<type>-<topic>
```

- `--no-track` 避免把功能分支的上游设成 `origin/main`（否则在工作树里误执行 `git push` 可能尝试推到 `main`）。

- 分支命名：`feat/<topic>` 新功能、`fix/<topic>` 修 bug、`docs/<topic>` 文档、`refactor/<topic>` 重构、`chore/<topic>` 构建 / 配置；topic 用小写英文与连字符，如 `feat/console-mobile`。
- 工作树目录：`.worktrees/<type>-<topic>`（已在 `.gitignore` 中忽略）。工作树必须位于 `.worktrees/` 下，不要建在仓库外或 `main` 工作树里。
- 若 `.worktrees/<type>-<topic>` 或同名分支已存在，说明有未清理的并行任务：先 `git worktree list` / `git branch --list` 确认，不要复用别人的工作树。
- 工作树内可以放心重新打包、启动测试服务，不会影响 `main` 工作区里正在运行的预览。

### 2.2 开发与测试（在工作树内）

```bash
node --check valley-scene.js
node --check main.js
node --check console.js
node --check server.js
```

修改了场景 / 页面 / 样式后，必须重新打包对应离线脚本（使用国内 npm 镜像）：

```bash
npm_config_registry=https://registry.npmmirror.com npx --yes esbuild main.js --bundle --format=iife --minify --target=es2020 --outfile=app.bundle.js
npm_config_registry=https://registry.npmmirror.com npx --yes esbuild console.js --bundle --format=iife --minify --target=es2020 --outfile=console.bundle.js
```

- 改 `valley-scene.js`：两个 bundle 都要重打。
- 改 `console.js` / `console.html`：重打 `console.bundle.js`。
- 改 `main.js` / `index.html`：重打 `app.bundle.js`。
- **不要手改** `app.bundle.js` / `console.bundle.js`；冲突时直接重新打包。

本地验收（工作树使用独立端口，禁止占用主工作区预览用的 8790）：

```bash
PORT=8791 node server.js 8791
# 浏览器打开 http://127.0.0.1:8791/ 与 http://127.0.0.1:8791/console.html
```

验收清单（按改动范围取舍；涉及 3D 代码时必须全部过一遍）：

- 页面能打开，`#loading` 正常消失，DevTools Console 无报错；
- 主场景：拖拽旋转 / 滚轮缩放 / 右键平移 / 自动旋转 / 重置视角正常；
- 管理台：物体清单 67 件齐全，点选物体能正确取景；分类筛选、搜索、上一个 / 下一个、重置视角、自动旋转、线框、包围盒、背景切换正常；
- 深链 `console.html#<id>` 与 `file://` 双击打开（`app.bundle.js` / `console.bundle.js` 离线可用）正常；
- 手机尺寸（约 390×844）主场景与管理台布局不溢出、不重叠；
- 涉及单品模型精修时：按《三维模型精修规范.md》完成改前 / 改后同机位近景与远景截图对比、PBR 材质 / 贴图 / 空间关系检查与性能对比，全部达标；
- 验收完毕关闭工作树里启动的测试服务（不要动 8790 上的服务）。

### 2.3 提交（在工作树内）

```bash
git status
git add -A
git commit -m "<type>(<scope>): <简明说明>"
```

- 提交前确认 `git status` 中没有 `.worktrees/`、`.opencode/`、测试截图、临时日志等无关文件。
- 一个分支可以包含多个小提交；合并前整理为清晰、可读的提交，不做无意义合并。
- 默认不推送功能分支；需要备份时可推送 `origin <branch>`，合并后必须删除远端分支。

### 2.4 合并前同步与复测

`main` 是共享分支，其他线程可能已经合并了新提交。合并前必须在工作树内变基到最新 `main` 并重新验证：

```bash
git fetch origin --prune
git rebase origin/main
# 解决冲突（见 3.2），然后重新执行 2.2 的全部校验与打包
```

**变基后必须重新测试**；如果改动涉及 bundle，变基后重新打包并确认 bundle 与源码一致。

### 2.5 串行合并回主分支

同一时间只允许一个线程执行合并（合并队列 / 锁）。在仓库主工作区执行：

```bash
git fetch origin --prune
git switch main
git pull --ff-only origin main
git status           # 必须是干净工作区
git merge --no-ff <type>/<topic> -m "merge: <type>/<topic> <简述>"
```

- 合并前确认该分支已经基于最新 `origin/main` 变基并测试通过；如果 `main` 在此期间又前进，回到工作树重新 `git rebase origin/main`、复测，再合并。
- 合并采用 `--no-ff`，保留分支边界，便于回溯与 revert。
- 冲突时不要在 `main` 工作区里硬解决：`git merge --abort` 回到合并前状态，到原工作树里 `git rebase origin/main` 解决冲突并复测后再合并（2.5 重来）。
- 合并成功后先推送 `main`：

```bash
git push origin main
```

### 2.6 清理工作树与分支

合并并推送成功后，立即清理该分支对应的工作树和分支：

```bash
git worktree remove .worktrees/<type>-<topic>
git branch -d <type>/<topic>
# 如果此前推送过该分支：
git push origin --delete <type>/<topic> 2>/dev/null || true
git worktree prune
git worktree list
git branch --list
```

- `git worktree remove` 前确认工作树内没有未提交 / 未跟踪的有用文件；若命令因未跟踪文件拒绝，先人工确认再删除，**不要直接 `--force`**。
- 清理后主工作区 `git status` 应为干净；`git worktree list` 只应剩下主工作区（和确实仍在进行的其他并行任务）。

## 3. 并行开发约束（多线程 / 多会话）

### 3.1 隔离

- 每个对话 / 子代理 / 线程：独立分支 + 独立工作树 + 独立测试端口（8791 起，依次 8792、8793…，或随机空闲端口）。
- 不要两个线程同时编辑同一个工作树；子代理不直接操作 `main` 工作区，版本控制动作由该分支负责人收口。
- 工作树里不要干扰主工作区 8790 端口上的预览服务；测试完只关闭自己启动的进程。

### 3.2 冲突处理

- 冲突在**源分支的工作树**里通过 `git rebase origin/main` 解决，保留双方有效改动；解决后重新打包、重新测试。
- 共享热点文件：`valley-scene.js`（全部 67 件物体的唯一来源）、`README.md`、`app.bundle.js`、`console.bundle.js`。分支拆分尽量按文件 / 功能划分，减少同一区域并行修改。
- `app.bundle.js` / `console.bundle.js` 是生成物，冲突时选任一版本后重新运行 esbuild，不要手工拼接压缩代码。
- 若 `main` 已合并了与当前分支重叠的改动，合并前必须重新评估并复测。

### 3.3 并行合并队列

- 多分支待合并时按顺序逐个成功：分支 A 合并 → 分支 B 变基到新 `main` 并复测 → 合并 B → 分支 C 同理，禁止并行直接合并。
- 每次合并后检查 `git log --oneline --graph -8` 与 `git status`，确认没有遗留冲突或未清理的 worktree。

## 4. 项目特定注意事项

- **模型精修前置**：任何单品模型精修前，必须先完整阅读并遵守 [《三维模型精修规范.md》](./三维模型精修规范.md)（保持原有风格与比例、真实 PBR 材质、Poly Haven 扫描贴图与 2K/1K 分辨率、金属度/粗糙度/反射与纹理校准、结构层次与风化、空间关系、同机位截图与性能验收等统一标准）；截图等证据放本地 `.refinement/`（已 gitignore），不提交入库。
- 入口与职责：`index.html` + `main.js` → `app.bundle.js`（主场景）；`console.html` + `console.js` → `console.bundle.js`（物件管理台）；`valley-scene.js` 是主场景与管理台共用的物体源；`server.js` 是本地静态服务器。
- 新增 / 修改物体只改 `valley-scene.js` 的生成逻辑与物件清单，保证主场景与管理台同时生效；改完重打两个 bundle。
- `start-console.command`、`start-lan-server.command` 需保留可执行权限（`chmod +x`，git 记录 `100755`）。
- 安装依赖 / 执行 npx 使用固定镜像源：npm `https://registry.npmmirror.com`；pip `https://mirrors.aliyun.com/pypi/simple/`；conda `https://mirrors.tuna.tsinghua.edu.cn/anaconda/pkgs/main/`，不要走默认源。
- 禁止把内网 IP、本地绝对路径、个人账号信息写进代码或文档（README 中用 `<本机局域网IP>` 这类占位符）。
- 本项目无数据库；如未来涉及数据，遵循「只查开发环境、写操作二次确认 + 回滚方案、禁止碰测试 / 生产」。

## 5. 会话收尾自检

- [ ] 所有改动都在独立分支 / worktree 中完成，`main` 没有被直接改动；
- [ ] 需要重新打包的 bundle 已重新生成并随源码一起提交；
- [ ] 在工作树中完成验证，变基后复测通过；
- [ ] 涉及模型精修时，已按《三维模型精修规范.md》完成改前 / 改后同机位截图对比与性能验收，且未提交 `.refinement/` 截图或临时素材；
- [ ] 已按顺序合并回 `main` 并推送；
- [ ] 对应 worktree 与分支已清理，`git worktree list` / `git branch --list` 干净。
