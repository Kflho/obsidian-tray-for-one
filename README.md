# Tray for One

桌面端 Obsidian 插件：多个库窗口共用一个系统托盘图标，支持按设置顺序切换库、倒序恢复隐藏窗口与两个全局快捷键。当前版本 0.1.2，独立实现，不包含 Tray 0.3.5 的源码。

## 功能

- **单托盘图标**：多个启用插件的库窗口同时打开时，只有一个库窗口创建托盘，其余窗口作为对等实例加入；持有托盘的窗口关闭或停用插件时，剩余窗口自动接管。
- **右键菜单**：列出全部已打开且启用插件的库，当前聚焦库打勾；点击后恢复并聚焦对应窗口。菜单另有「显示全部窗口」「隐藏全部窗口」与「退出 Obsidian」。
- **左键倒序恢复**：存在隐藏窗口时，左键单击每次恢复最近隐藏的一个；全部窗口可见时，左键单击隐藏全部窗口，最近聚焦的库最后隐藏，下一次最先恢复。
- **显示或隐藏快捷键**：与左键单击使用同一套倒序规则，仅由持有托盘的窗口注册一次。
- **切换到下一个库快捷键**：按设置中的「切换库顺序」列表顺序轮换；列表外的库不参与切换；当前聚焦库不在列表内时切到第一项；列表末尾回到第一项，不会关闭窗口。设置中的「切换范围」可选择仅在已打开的库中切换，或在设置记录的所有库中切换（未打开的库会在切换时打开）。
- **首次打开不回缩**：插件加载、首次打开库与启用插件时不调用隐藏或最小化。
- **库级窗口设置**：每个库单独设置「关闭窗口时隐藏到托盘」（默认开启）与「隐藏任务栏图标」（默认关闭）；关闭到托盘只隐藏窗口，应用退出仍走托盘菜单或正常退出。
- **重新加载不留双图标**：命令面板的「重新加载 Obsidian」与关闭窗口一样会触发页面卸载；插件在页面卸载时同步释放旧托盘与快捷键，重载命令也不会被关闭到托盘拦截，新页面重新选主后只保留一个托盘图标。

不在本期范围：左下角库切换入口、快速笔记、开机启动、启动时隐藏、重新启动或关闭库命令。

## 安装

1. 在 `src/` 运行 `npm install --include=dev` 与 `npm run build`，产物位于 `bin/exports/`。
2. 将 `bin/exports/main.js`、`manifest.json` 与 `styles.css` 复制到每个需要统一托盘的库的 `.obsidian/plugins/tray-for-one/`。
3. 在每个库中停用原版 Tray，启用 Tray for One。
4. 重启 Obsidian 或重新加载库窗口。

没有启用 Tray for One 的库不会加入对等表，也不会出现在右键菜单中；原版 Tray 仍启用时，该库仍会创建自己的托盘图标。

## 使用

### 托盘与快捷键

| 操作 | 单库 | 多库 |
| --- | --- | --- |
| 左键单击托盘（非 macOS） | 显示或隐藏当前库 | 有隐藏窗口时恢复最近隐藏的一个；全部可见时隐藏全部 |
| 右键菜单 | 显示全部、隐藏全部、当前库、退出 Obsidian | 显示全部、隐藏全部、全部已打开库、退出 Obsidian |
| display toggle 快捷键 | 显示或隐藏当前库 | 使用倒序恢复规则 |
| switch next 快捷键 | 聚焦当前库 | 按切换库顺序轮换已打开的库 |

两个全局快捷键使用 Electron accelerator 文本格式，例如 `CommandOrControl+Shift+Space` 与 `CommandOrControl+Shift+Tab`；留空即停用。快捷键被系统或其他程序占用时，插件会提示注册失败。开启“关闭窗口时隐藏到托盘”后，通过托盘右键菜单的“退出 Obsidian”完全退出应用。

### 设置

设置页分为两组：

- **所有库**：托盘开关、托盘图标、提示文字、显示或隐藏快捷键、切换到下一个库快捷键、切换范围、切换库顺序。全局设置保存在 Obsidian 用户数据目录的 `tray-for-one/settings.json`，由所有库共享。
- **当前库**：关闭窗口时隐藏到托盘、隐藏任务栏图标。库级设置保存在各库插件目录的 `data.json`，只作用于当前库窗口。

提示文字支持 `{{activeVault}}`、`{{vaultCount}}`、`{{vaults}}` 与 `{{vault}}`。

切换库列表只展示当前已打开且启用插件的库；已保存但当前未打开的条目保留在列表中并标记为未打开。切换范围为「仅在已打开的库中切换」时跳过未打开条目；切换范围为「在设置记录的所有库中切换」时通过 Obsidian 打开目标库窗口并聚焦。

## 开发与验证

```bash
cd src
npm install --include=dev
npm run build      # TypeScript 类型检查 + esbuild 生产构建 → bin/exports/
npm run lint       # eslint-plugin-obsidianmd
npm run icons      # 需要先运行 python src/scripts/build_icons.py 生成 src/assets/tray-for-one-*.png
```

- 单元测试位于独立的私有测试仓，测试仓通过目录联接引用本仓库的 `src/` 与 `src/node_modules/`，在其中运行 `npm test`。
- 热重载部署由 vault 内的 hot-reload 插件完成；部署目录由 `OBSIDIAN_PLUGIN_DIR` 或仓库根的 `deploy.local.json` 指定，模板见 `deploy.local.example.json`。
- 实机验证需要两个以上启用插件的库；测试时应停用原版 Tray，避免旧插件继续创建图标。

## 目录

```text
manifest.json / versions.json     Obsidian 元数据
src/                              TypeScript 源码、构建脚本、图标与测试入口
  main.ts                         插件入口
  coordinator.ts                  选主、托盘、快捷键与隐藏栈协调
  peer_bus.ts                     跨窗口消息
  window_manager.ts               窗口显隐、关闭到托盘与任务栏图标
  tray_controller.ts              托盘图标与菜单
  switch_cycle.ts                 切换库轮次
  tray_menu.ts                    菜单模型与提示文字
  visibility.ts                   隐藏栈与隐藏顺序
  settings_schema.ts              设置默认值与校验
  settings_store.ts               共享设置文件读写
  settings_tab.ts                 设置页
  icon_assets.ts                  默认图标与自定义图标
  scripts/                        构建、部署、图标生成与 lint 配置
  assets/                         源 SVG 与生成的多尺寸 PNG
bin/exports/                      构建产物（不提交）
dev/technical_solution_docs/      设计方案
```

## 已知限制

- 仅支持桌面端 Obsidian；使用 `@electron/remote`、系统托盘与全局快捷键。
- 只有在每个库都启用 Tray for One 并停用原版 Tray 后，才能保证稳定状态只有一个托盘图标。
- 窗口异常崩溃时，其他窗口依赖焦点、可见性变化与低频核对接管托盘。
- 默认图标保留 Obsidian 外轮廓的四个极值锚点并用简单二次曲线连接，属于对 Obsidian 标志轮廓的简化近似；本仓库按本机自用处理，公开上架前需要另行核对图标、名称与社区目录政策。

## 许可

本项目源码与图标采用 MIT 许可，见 `LICENSE`。行为设计参考公开的 Tray 插件，不包含其源码文件。
