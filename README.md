# 雪山下的木屋村落 · Three.js 交互场景

参考「雪山 · 溪流 · 牧场 · 木屋」原型图，用 Three.js 程序化生成的 3D 山谷场景，附带一个可逐件查看物体的**物件管理台**。

## 打开方式

**直接双击 `index.html`** 即可查看主场景（已打包为离线脚本 `app.bundle.js`，不需要联网、不需要启动服务器）。

**双击 `console.html`** 即可打开物件管理台（同样离线可开，脚本为 `console.bundle.js`）。

也可以启动本地服务后访问（推荐，同时支持手机 / 局域网）：

```bash
node server.js 8790
# 主场景：    http://127.0.0.1:8790/
# 物件管理台：http://127.0.0.1:8790/console.html
```

或双击 `start-console.command`（启动服务并打开管理台）。

## 手机 / 局域网访问

同一 Wi-Fi 下，手机浏览器直接打开（IP 由路由器 DHCP 分配，以 `node server.js` 启动日志打印的「局域网」地址为准）：

```
主场景：    http://<本机局域网IP>:8790/
物件管理台：http://<本机局域网IP>:8790/console.html
```

服务停止后，在项目目录执行任意一种方式重新启动：

```bash
node server.js 8790
# 或双击 start-lan-server.command（仅启动服务）
# 或双击 start-console.command（启动服务并打开管理台）
```

手机端已适配：主场景竖屏自动切换更远的初始视角，单指拖拽旋转、双指缩放 / 平移；管理台使用抽屉式物体列表。

## 主场景交互

| 操作 | 效果 |
| --- | --- |
| 左键拖拽 | 旋转视角 |
| 滚轮 / 双指捏合 | 缩放 |
| 右键拖拽 | 平移 |
| 右上角「自动旋转」 | 开启 / 关闭自动环绕 |
| 右上角「重置视角」 | 平滑回到初始构图 |
| 右上角「物件管理台」 | 打开管理台逐件查看物体 |

## 物件管理台（`console.html`）

把场景里的每件物体单独拿出来，在干净的棚拍背景里查看，方便逐件精修。

- **共用一套物体**：主场景和管理台都从 `valley-scene.js` 的 `buildValleySet()` 取物体，共 67 件：地形 1、水系 3、建筑 19（13 木屋 + 4 石墙 + 2 木栅栏）、动物 28（牦牛）、植被 6（灌木 / 松林 / 草 / 野花）、云朵 10。
- **干净背景**：独立查看场景，不带天空 / 雾 / 地形背景；透明画布叠在纯 CSS 棚拍渐变上，按物体自动推荐浅色或深色背景，也可手动切换。
- **旋转缩放**：左键拖拽旋转、滚轮缩放、右键拖拽平移；默认自动环绕，拖动画布即停；远近裁剪面跟随距离自动调整，拉近看细节不穿帮。
- **自动取景**：按物体包围盒自动构图；草 / 野花 / 灌木 / 河石 / 松林这类散布型实例默认聚焦到最密的一小片（状态栏标注「取景 局部聚焦」），滚轮拉远可看整体分布。
- **查看工具**：重置视角、自动旋转、线框、包围盒、背景切换。
- **物体信息**：定义来源（如 `CABINS[4]`）、三角面 / 实例 / 网格数、尺寸与中心、主场景原始参数（位置、朝向、缩放、种子等）。
- **定位与切换**：分类筛选、关键词搜索、上一个 / 下一个、深链（如 `console.html#cabin-05`）；支持键盘 `←` / `→` 切换物体、`R` 重置视角、`W` 线框、`B` 包围盒。

### 修改后重新打包

```bash
# 使用国内 npm 镜像
npm_config_registry=https://registry.npmmirror.com npx --yes esbuild main.js --bundle --format=iife --minify --target=es2020 --outfile=app.bundle.js
npm_config_registry=https://registry.npmmirror.com npx --yes esbuild console.js --bundle --format=iife --minify --target=es2020 --outfile=console.bundle.js
```

`app.bundle.js` 与 `console.bundle.js` 各自打包了一份 `valley-scene.js`，所以离线双击也能打开；改动物体后需要分别重新打包（或只运行 `node server.js` 后把 HTML 里的打包脚本改成 `<script type="module" src="./main.js">` / `console.js` 调试源码）。

## 场景内容

- 程序化高度场地形：远处雪山群峰（按高度 / 坡度着色为雪、岩石、森林、草甸）与两侧绿色山坡
- 蜿蜒溪流：河岸卵石带、流动水纹、岸边石块
- 牧场：28 头黑牦牛（部分低头吃草、甩尾动画）、草丛、野花、河岸灌木、远山松林
- 村落：13 栋原木木屋（石砌地基、原木墙、木瓦 / 苔藓屋顶、石烟囱、门窗、探头原木端头）
- 干砌石墙、木栅栏、积云、渐变天空、动态阴影

全部纹理由 Canvas 实时生成，无外部图片 / 模型依赖。

## 目录结构

```
AGENTS.md                项目协作与多线程并行开发规则（分支 + worktree 工作流）
三维模型精修规范.md      单品三维模型精修统一标准（每次精修前必读）
index.html               主场景页面、UI 与样式（加载 app.bundle.js）
app.bundle.js            主场景打包脚本（含 three.js，可离线直接打开）
console.html             物件管理台页面、UI 与样式（加载 console.bundle.js）
console.bundle.js        管理台打包脚本（含 three.js，可离线直接打开）
valley-scene.js          共用物体源：程序化生成全部 67 件物体并输出物件清单
main.js                  主场景源码（场景装配 / 相机 / 交互）
console.js               管理台源码（列表 / 独立查看器 / 取景 / 工具）
server.js                本地 / 局域网静态服务器（监听 0.0.0.0:8790）
start-lan-server.command 双击启动本地服务（macOS）
start-console.command    双击启动服务并打开管理台（macOS）
lib/                     three.js r160 模块、OrbitControls、BufferGeometryUtils
```

### 共用物体源约定

`valley-scene.js` 导出 `buildValleySet()`，返回：

```js
{
  categories: ['地形', '水系', '建筑', '动物', '植被', '云朵'],
  items: [{
    id, name, category, meta, desc,
    root,        // THREE.Object3D，主场景和管理台复用同一个对象
    source,      // 定义位置，如 'CABINS[4]' / 'YAK_DEFS[0]'
    bg,          // 推荐查看背景：'light' | 'slate'
    params,      // 主场景原始参数，管理台直接展示
    // viewBox?: 可选（云朵精灵）：手工包围盒 { center, size }
  }],
  animate(t, dt) // 水面流动、云朵漂移、牦牛甩尾（仅主场景调用）
}
```

新增或修改物体只需改 `valley-scene.js`，再重新打包两个入口脚本，主场景与管理台自动保持一致。

## 模型精修

所有单品模型精修统一遵循《三维模型精修规范.md》：保持原有艺术风格、尺寸比例与整体造型；按真实材质属性使用 PBR 物理材质；优先使用 Poly Haven 等 CC0 真实扫描贴图（颜色 / 法线 / 粗糙度，主体近景 2K、其他 1K，按性能调整）；合理设置金属度、粗糙度、反射强度并校准纹理尺度；补充结构层次、倒角、接缝、磨损与自然风化；保持物体间空间关系合理；每次精修后用相同机位做近景 / 远景截图对比并检查运行性能。规范全文见 [三维模型精修规范](./三维模型精修规范.md)；每次精修前必须完整阅读并遵守，同时遵守 `AGENTS.md` 的分支 + worktree 流程。

## 协作开发

所有修改（含代码、文档、配置）禁止直接改 `main`：每个对话 / 线程先从最新 `main` 创建独立分支与 Git 工作树，在工作树内完成修改、打包和测试，验证通过后按顺序合并回 `main`，并清理对应分支与工作树。完整流程、命令与验收清单见 [AGENTS.md](./AGENTS.md)。
