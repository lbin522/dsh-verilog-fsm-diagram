# Verilog FSM Diagram

一个 DSH Web 插件：把 Verilog 代码中的状态机转换成可交互的状态跳转图；也可以从状态跳转表生成可综合 Verilog，并与图实时同步。附带一个无头 CLI，方便 agent/skill 直接渲染 SVG。

## 功能

- **Verilog → 状态机图**：识别三段式（`state <= next_state` + 组合 `case(state)`）和二段式（时序块内 `case(state)`）FSM，支持 `localparam` 编码、复位状态、`casez` 通配符、`if/else` 链、三元跳转、嵌套 case、`always_ff/always_comb` 等常见写法。
- **多状态机**：同一文件中的多个 module / 多个 FSM 都会识别；支持「全部图」网格视图。
- **Verilog ↔ 跳转表双向同步**：代码模式解析出的状态机会自动回填到表格；表格修改会实时更新隐藏的 Verilog 并刷新图；代码修改也会更新表格；切回代码时只替换当前状态机所属模块，保留文件中其它模块；只查看表格不编辑时不会改写原设计文件。图样调整（框位置、走线、连接点、标签、颜色、线型）在代码/表格之间切换不会丢失。
- **跳转表 → Verilog**：在「跳转表」模式编辑状态/条件/下一状态，或从文本导入（`A -> B : cond`、CSV、TSV、Markdown 表格），实时生成三段式可综合 Verilog 并绘制对应图。
- **条件编号**：一键全局切换文字/数字编号，也支持单独点击某条线切换该线；数字会嵌在线上，图内自动生成编号图例，下载的 SVG 同样包含。if/else 链中重复的 `!x` / `x` 条件会自动去重，避免出现 `x && x`。
- **布局调整**：拖动状态框可移动位置，工具栏「撤销上一个框」只回退最近一次移动；拖动连线可弯折走线，拖动线在框上的端点可调整连接点（始终贴框）；拖动编号/文字标签可让它沿所属连线滑动；按住 Shift 拖动框/连线/连接点会锁定在 X 或 Y 方向；「撤销上一条连线」只回退最近一次拖动，「重置连线」恢复该状态机全部自动走线/连接点/标签位置。所有这些操作都不改变缩放。
- **连线上色**：相邻连线自动使用不同颜色，线条、箭头、编号/文字标签颜色一致；明暗主题自适应。
- **可维护工程文件（与设计文件分离）**：顶部「保存工程」输出独立的 `*.vfsm.json`（可读 JSON，包含 Verilog 源码与图样元数据：框位置、走线、连接点、标签位置、编号、连线颜色/线型、跳转表等），不会修改设计 `.v`；用「打开文件」或拖入工程文件即可恢复图样并继续编辑。「导出 Verilog」只输出纯 Verilog（无图样信息）：打开设计 `.v` 后可覆盖该文件，打开工程文件时另存/下载 `.v`。支持文件系统访问 API 的浏览器可原地保存，否则下载。旧版把元数据嵌入 `.v` 注释块的文件仍可打开。
- **连线颜色与样式**：点击任意连线打开样式面板，可选预设色/自定义取色、实线/虚线/点线、线宽，以及走线形状（自动 / 曲线 / 直线 / 圆角直线）；样式随工程文件保存并进入下载的 SVG。
- **独立窗口**：工具栏「独立窗口」把面板放到单独的浏览器窗口，关闭后自动收回主面板，编辑状态保留。
- **自动布局避让**：跨级前向边与回边不穿过状态框；条件标签放置时避开其它连线、其它标签和状态框，必要时继续外移搜索空位，避免文字压线或压框。
- **走线拐点**：跨级边/回边优先采用 2 个拐点的侧边通道（H-V-H）或行间空隙（V-H-V），拐角均为 90°；只有同一行多个状态把两种 2 拐点路线都挡住时，才退回 4 个 90° 拐点的行间绕行。圆角折线的自动拐角不超过 90°。
- **交互**：缩放、拖拽、适应窗口、全屏、点击状态高亮其跳转、状态表（编码 + 完整跳转条件）、下载独立 SVG。
- 侧边栏入口默认折叠在「更多」菜单中（`client.js` 的 `SIDEBAR_FOLD` 改为 `'row'` 可恢复独立侧边栏行）。

## 安装（DSH Web）

本仓库是一个 DSH 插件 bundle（package.json 中声明 `dsh.bundle.patch` 和 `dsh.client`），不是独立网站。

1. 克隆或下载本仓库到本机，例如 `~/dsh-verilog-fsm-diagram`。
2. 在 DSH Web 环境中安装该目录为 bundle，例如使用插件的 `plugin_manager`：

   ```
   action: install_bundle
   target: /absolute/path/to/dsh-verilog-fsm-diagram
   ```

   或者把该目录链接到 DSH profile 的 `node_modules` 并加入 profile bundles（参考你的 DSH 安装方式）。
3. 刷新 DSH Web 页面，侧边栏「更多」菜单里会出现「状态机图」入口。

> 依赖 DSH Web 的 Client 插件机制（`window.__ModuleLoader__`），需要包含 `ui-sidebar` / `ui-layout` 的 Web profile。

## 使用

- 顶部「Verilog 代码 / 跳转表」切换输入方式。
- 代码模式：粘贴或打开 `.v`/`.sv` 设计文件，或打开 `*.vfsm.json` 工程文件；图会随编辑自动更新。
- 跳转表模式：编辑表格或导入文本；左侧「生成的 Verilog」可查看、复制、在代码模式打开。
- 顶部按钮：打开文件（设计 `.v` 或工程 `*.vfsm.json`）、保存工程（独立 `.vfsm.json`）、导出 Verilog（纯 `.v`）、样例。
- 工具栏：适应窗口、条件编号、全部图、状态表、撤销/重置、独立窗口、全屏、下载 SVG。
- 点击状态节点高亮相关跳转；点击连线切换该线的编号/文字并打开样式面板；拖动状态框/连线/端点/标签可调整布局。

## 无头 CLI

```bash
node cli.mjs <verilog.v> --list                       # 列出文件中的 FSM
node cli.mjs <verilog.v> --out <dir> --numbered       # 渲染 SVG（数字编号 + 图例）
node cli.mjs <verilog.v> --fsm <module|stateVar>      # 选择某个 FSM
node cli.mjs <verilog.v> --all --out <dir>            # 每个 FSM 各一张
```

- 默认输出文本条件标签；`--numbered` 输出数字编号 + 图例（适合大 FSM）。
- CLI 复用插件的解析/布局/渲染纯函数，随插件版本升级。

## 目录

```
client.js          # 浏览器端插件：解析器、布局、SVG、React UI（单文件）
cli.mjs            # 无头 CLI（复用 client.js 的纯函数）
index.js           # Host 端空壳（bundle 需要一条 Host row）
cordis.patch.yml   # bundle patch
package.json       # bundle manifest
locale/            # 插件显示名/描述的 en/zh
icon.svg           # 侧栏图标
tests/             # Node/jsdom 开发测试（需要 DSH checkout 的 node_modules）
```

## 开发与测试

测试使用 Node ≥ 20，并复用本机 DSH checkout 中的 React / jsdom：

```bash
DSH_CHECKOUT=/path/to/dsh-checkout node tests/test.mjs
DSH_CHECKOUT=/path/to/dsh-checkout node tests/ssr-test.mjs
DSH_CHECKOUT=/path/to/dsh-checkout node tests/edge-test.mjs
DSH_CHECKOUT=/path/to/dsh-checkout node tests/feature-test.mjs
DSH_CHECKOUT=/path/to/dsh-checkout node tests/dom-feature-test.mjs
```

- `test.mjs`：解析器核心用例
- `ssr-test.mjs`：注册 + React SSR 渲染
- `edge-test.mjs`：畸形输入、性能、400 状态图布局
- `feature-test.mjs`：跳转表生成、编号/图例、多 FSM、边颜色
- `dom-feature-test.mjs`：jsdom 交互（表格、编号点击、连线拖动、全部图、全屏、缩放保持）

## 已知限制

- 只绘制基于 `case` 的状态机；纯 `if/else` 链式 FSM 会给出提示但不绘图。
- 跳转表生成的 RTL 是可用脚手架：复位按低有效异步复位，条件信号自动推断为输入端口（位宽按位选/带位宽字面量推断），函数调用会替换为同名输入并告警；复杂设计请在代码模式继续修改。
- 同一状态上超过调色板颜色数（12）的连线会复用颜色。
- 同一模块内有多个状态机时，编辑表格会用当前状态机重新生成整个模块（表格上方会提示），其它同模块状态机需先备份；不同模块会被保留。

## License

未声明 License。如需开源发布，请补充许可证文件。
