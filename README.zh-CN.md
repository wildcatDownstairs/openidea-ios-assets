# OpenIDEA iOS Asset Catalogs

[English](https://github.com/wildcatDownstairs/openidea-ios-assets/blob/main/README.md) · 简体中文

**在哪里找到它**（任选其一）：

- 在项目视图里打开（双击）`.xcassets` 文件夹里的任意 `Contents.json`：目录自己的 `Contents.json` 打开整个目录，
  某个资源的（`Logo.imageset/Contents.json`）打开目录并选中这个资源
- 项目视图右键 › _iOS Assets: Open Asset Catalog…_（在 `.xcassets` 文件夹或其中任何文件上打开那个目录；
  在别处则列出项目里的所有目录）
- _Tools › iOS Assets: Open Asset Catalog…_，或在 Find Action / Search Everywhere 里搜同名命令
- 左侧的 **Asset Catalogs** 工具窗口：项目里有 `.xcassets` 文件夹、并且打开过 Swift 或 Objective-C 文件后出现

在 [OpenIDEA](https://github.com/l0ng-ai/openidea) 里查看 Xcode 资源目录（`.xcassets`）：

- **图片集**：缩略图网格，浅色和深色并排；详情里列出每张图的外观（Any、Dark、High Contrast…）、设备类型和倍率（1x/2x/3x）
- **颜色集**：色块和数值——颜色空间（sRGB、Display P3、灰度…）、`Contents.json` 里写的分量原文、`#RRGGBB` 和 alpha，
  每种外观各一行；系统颜色显示名称
- **App 图标**：每个槽位和应有的像素尺寸；标出空槽、不存在的文件和尺寸不对的图（单尺寸图标的 Dark、Tinted
  空槽可以不填，只做提示）
- **数据集、符号集**和其他类型按名称列出，附文件
- 资源文件夹里没写进 `Contents.json` 的文件，以及不是合法 JSON 的 `Contents.json`
- 选中资源后显示它的文件、`properties` 和完整的 `Contents.json`
- **Validate**（编辑器里的按钮、打开时自动运行一次，以及检查项目所有目录的 _Tools › iOS Assets: Validate Asset
  Catalogs_）用 `xcrun actool` 把目录编译到临时文件夹。错误和警告进 **Problems** 视图，挂在对应资源的
  `Contents.json` 上（整个目录的问题挂在目录自己的 `Contents.json` 上）；同时列在网格下方，点击选中对应资源。

**目前只读。** 编辑功能——把图片拖进槽位、修改颜色、新增、重命名、删除资源——计划在 v0.2 实现。在此之前，
可以用标签页菜单里的 _Open as Text_ 以文本方式编辑 `Contents.json`。

插件是一个网页（自定义编辑器，带 `web` 的 `[[contributes.customEditors]]`）加一个读取目录、运行 `actool` 的
WebAssembly 组件，需要插件 API 1.16 及以上的 OpenIDEA。检查功能需要装有 Xcode 的 macOS。能力：

| 能力                       | 风险 | 用途                                                                    |
| -------------------------- | ---- | ----------------------------------------------------------------------- |
| `project.read`（必需）     | 低   | 列出目录里的文件，读取 `Contents.json` 和图片，发布问题                 |
| `process:xcrun`（可选）    | 高   | Validate 用的 `actool`，以及临时文件夹用的 `mktemp` / `rm`（经 `xcrun`） |

`process:xcrun` 是可选能力，默认关闭：第一次 Validate（打开目录时也会自动运行一次）会提示
_Allow process:xcrun in Settings › Plugins to validate with actool_。在 Settings › Plugins › iOS Asset Catalogs
里开启后再点 Validate 即可。不开启时目录照常显示。插件不访问网络。

![为测试生成的资源目录：浅色和深色图片集、颜色集、App 图标、actool 警告](https://raw.githubusercontent.com/wildcatDownstairs/openidea-ios-assets/main/docs/screenshot.png)

## 安装

在 Settings › Plugins › Available 搜索 iOS Asset Catalogs；或从
[Releases](https://github.com/wildcatDownstairs/openidea-ios-assets/releases) 下载 `.oiplugin`，用
_Install Plugin from Package File…_ 安装。

## 限制

插件 API 目前缺少的能力，以及插件的替代做法：

1. **自定义编辑器只能在文件上打开，不能在文件夹上打开**：`customEditors` 的 patterns 只匹配文件名，项目视图也
   不会让编辑器打开目录。双击 `.xcassets` 文件夹本身仍是展开它，所以编辑器挂在 `Contents.json` 上——也就会接管
   **所有**名为 `Contents.json` 的文件；不在 `.xcassets` 里的会显示提示，可用 _Open as Text_ 打开。
2. **菜单的 `when` 条件无法判断右键的是哪一项**（只能对上下文键做 `==` / `!=`，没有文件名或扩展名的键）：
   右键菜单项出现在项目视图的每一项上；不在目录里时打开项目里的目录（有多个就列出来选）。
3. **没有「这是 Xcode 项目」的上下文键**：插件启动时（打开 Swift 或 Objective-C 文件时）如果打开的项目里有资源
   目录，就设置自己的键，这个键对所有窗口生效。

其他限制：

- 检查固定用 `--platform iphoneos --minimum-deployment-target 15.0`；其他平台的目录也按 iOS 规则检查。
- `gray-gamma-22` 和扩展范围颜色空间的色块按 sRGB 绘制（数值按原文显示）。
- 超过 4 MB 的图片、超过 20000 个文件的目录只显示一部分。

## 目录结构

```
plugin.toml          清单
icon.svg             插件图标（深色主题用 icon_dark.svg）
icons/               工具窗口图标
src/lib.rs           组件：列出和读取目录、actool 及其输出解析、Problems（Rust → wasm32-wasip2）
web-src/             页面源码（TypeScript + Vite）
  main.ts            绘制界面、和组件通信
  catalog.ts         解析 Contents.json：资源、槽位、外观、颜色、App 图标尺寸
tests/
  catalog.test.ts    catalog.ts 的测试，用下面的示例目录
  fixtures/          Sample.xcassets（为测试生成的临时目录）和 actool 对它的真实输出
web/、dist/          构建产物，即打包的内容（不提交；打包前先 yarn build）
docs/                README 截图（不进包）
```

## 构建

需要 Node 24（测试直接运行 TypeScript）、Yarn 4，以及带 `wasm32-wasip2` 目标的 Rust。

```bash
yarn install
```

```bash
yarn build    # 类型检查，页面输出到 web/，组件输出到 dist/plugin.wasm
```

```bash
yarn test     # 页面和组件的测试
```

## 在 IDE 中调试

1. `yarn build`
2. 用支持 API 1.16 的 `openidea-plugin` 检查并链接（随 OpenIDEA 发布，或在 OpenIDEA 仓库里
   `cargo run -p ide-host --bin openidea-plugin --`）：

   ```bash
   openidea-plugin check .
   ```

   ```bash
   openidea-plugin link .
   ```

   `link` 默认写入正式版 IDE 的插件目录；只想链接到 `pnpm dev:app` 启动的开发版，请设置
   `OPENIDEA_PLUGINS_DIR=<开发版数据目录>/plugins`。
3. 打开一个 iOS 项目，再打开其 `.xcassets` 文件夹里的 `Contents.json`。
4. 改完代码后 `yarn build`，在 Settings › Plugins 里点 _Reload_，重新打开目录。

## 发布

```bash
yarn build
```

```bash
openidea-plugin pack . --key <发布者私钥> --publisher wildcatdownstairs
```

把生成的 `wildcatdownstairs.ios-assets-<版本>.oiplugin` 附到 GitHub Release，再向
[openidea-plugins](https://github.com/l0ng-ai/openidea-plugins) 提 PR 更新 `[[versions]]`。

## 实现说明

- 目录格式见 Apple 公开的 _Asset Catalog Format Reference_：一层层文件夹，每个都有 `Contents.json`。带扩展名的
  文件夹（`.imageset`、`.colorset`、`.appiconset`…）是资源，不带扩展名的（以及 `.spriteatlas`）是分组。
  资源内部的文件夹（`.imagestack` 的图层）归属于该资源。
- 组件用项目的文件搜索列出目录，把每个 `Contents.json` 和文件名发给页面，再按页面的请求把图片以 `data:` URL 发过去
  （页面所在的 iframe 不能读文件）。
- `actool --output-format human-readable-text --errors --warnings --notices` 每行一个问题，格式为
  `<目录>:./<资源文件夹>/[<槽位>]: warning: <信息>`，位于 `/* com.apple.actool.*warnings */` 等标题下，
  同一条有时重复多次；组件只保留一条。
- `tests/fixtures` 里的示例目录是为测试生成的（纯色 PNG）：带 1x/2x/3x 和深色图、外加一个多余文件的图片集；
  引用了不存在文件的图片集；sRGB / Display P3 / 灰度颜色集；深色和着色槽为空的单尺寸 App 图标；有空槽和一张
  尺寸不对的图的旧式多尺寸 App 图标；一个数据集和一个符号集。

## 联系

问题、Bug 和建议：[GitHub Issues](https://github.com/wildcatDownstairs/openidea-ios-assets/issues)。

## 许可证

[MIT](LICENSE)
