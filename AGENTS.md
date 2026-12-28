# Tray for One 仓库约定

Obsidian 桌面端插件 `tray-for-one`：多个库共用一个托盘图标，支持按设置顺序切换库、倒序恢复隐藏窗口与两个全局快捷键。独立实现，不复制 Tray 0.3.5 的源码。

## 先读

| 文件 | 何时读 |
| --- | --- |
| `dev/technical_solution_docs/tray_for_one_design.md` | 修改托盘、选主、快捷键、隐藏栈或设置作用域前 |
| `src/package.json` 与 `src/tsconfig.json` | 修改构建、类型或依赖前 |
| `src/scripts/eslint.config.mts` | 新增或修改 lint 规则前 |

## 构建与部署

- npm 工程根是 `src/`，命令都在 `src/` 下执行；本机 npm 配置省略 dev 依赖，安装时使用 `npm install --include=dev`。
- `npm run build`：`tsc -noEmit` 后由 esbuild 打包到 `bin/exports/main.js`，同时复制 `manifest.json` 与 `src/styles.css`。
- `npm run lint`：`eslint-plugin-obsidianmd` recommended，0 error 才算通过；`prefer-setting-definitions` 因兼容 `minAppVersion: 1.5.0` 的命令式设置页而关闭。
- `npm run icons`：读取 `src/assets/tray-for-one-32.png` 生成 `src/generated/icon_data.ts`。修改 SVG 后先运行 `python src/scripts/build_icons.py` 重生成 PNG（需要 cairosvg），再运行 `npm run icons`；PNG 与预览是生成物，不提交到 Git。
- `npm run deploy`：由 `OBSIDIAN_PLUGIN_DIR` 或仓库根 `deploy.local.json` 指定部署目录；目录不存在时跳过，构建仍成功。
- 测试位于独立私有测试仓，测试仓通过目录联接引用本仓 `src/` 与 `src/node_modules/`，在该测试仓运行 `npm test`。

## 目录

- `src/`：插件 TypeScript 源码、样式、图标与脚本。
- `bin/exports/`：构建产物，不提交。
- `dev/technical_solution_docs/`：设计方案与图标预览。
- `dev/dialogues/`：开发日志，收尾时补当日记录。

## 硬约束

1. **独立实现**：不引入 `dragonwocky/obsidian-tray` 的源码文件或大段复制代码；行为对照只写在设计文档中。
2. **单一 leader**：只有 leader 创建托盘与注册全局快捷键；`onload`、`layoutReady` 与首次打开库窗口不调用隐藏或最小化。
3. **两个快捷键语义分开**：显示或隐藏快捷键有可见窗口时隐藏全部可见窗口，全部窗口都隐藏时显示全部，托盘左键仍按隐藏时间倒序栈恢复；切换到下一个库与托盘库列表点击采用原地切换，按设置列表轮换，目标窗口继承来源窗口的位置、尺寸、最大化与左右侧栏折叠状态，来源窗口按该库关闭到托盘设置处理（开启时隐藏到托盘，关闭时真正关闭），目标未打开时先打开再应用布局；没有聚焦来源时只显示目标。切换范围默认仅在已打开的库中切换，另可选在设置记录的所有库中切换并在目标未打开时打开它；列表外的库不参与切换。
4. **设置作用域**：共享设置写 `remote.app.getPath("userData")/tray-for-one/settings.json`；库级设置写各库 `data.json`。
5. **不加回已移除功能**：左下角库切换、快速笔记、开机启动、启动时隐藏与命令面板中的关闭当前库命令不在本期范围；托盘右键菜单保留「打开单个库」「退出单个库」与「重新启动 Obsidian」入口，其中「打开单个库」与切换库共用「切换库顺序」列表。
6. **图标来源**：默认图标保留简化外轮廓（Obsidian 外轮廓四极值锚点与简单二次曲线），内部用原 Obsidian 纹路四个边界端点与合并后的中心点连接出简单几何曲线纹路，仅按本机自用处理；修改图标后重新生成 PNG、内嵌数据与预览。
7. **界面文字**：设置页与通知使用中文；报错给原因与下一步，例行成功不弹通知。
8. **修改后检查**：每次改动在 `src/` 运行 `npm run lint` 与 `npm run build`；收尾运行 `python <kf-personal-development>/scripts/check_all.py --project .`，error 为 0。

## 命令

```bash
cd src
npm run build
npm run lint
npm run icons
npm run deploy
```

测试：

```bash
cd <test-repo>
npm test
```
