<div align="center">
  <img src="icon.svg" alt="dsh-document-view" width="96" />

  <h1>dsh-document-view</h1>

  <p><strong>边看文档，边聊 AI，边划批注。</strong><br />文档居中显示，当前会话留在右侧；在页面上划线批注，一键交给 AI 逐条改，改完改动处标绿。</p>

  <p>简体中文 · <a href="README.md">English →</a></p>
</div>

[![Stars](https://img.shields.io/github/stars/Frank-Fan-1058/dsh-document-view?style=flat-square&logo=github)](https://github.com/Frank-Fan-1058/dsh-document-view/stargazers)
[![Forks](https://img.shields.io/github/forks/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/network/members)
[![Issues](https://img.shields.io/github/issues/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/issues)
[![npm](https://img.shields.io/npm/v/dsh-document-view?style=flat-square)](https://www.npmjs.com/package/dsh-document-view)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-4c51bf?style=flat-square)](https://github.com/deepseek-ai/DeepSeek-Harness)
[![零网络请求](https://img.shields.io/badge/network-zero-2e7d32?style=flat-square)](SECURITY.md)

> ⭐ 如果它帮你省下了来回切换，给仓库点个 Star —— 这能让更多 DSH 用户在插件市场里发现它。

![文档视图：中间是文档，右侧是当前会话](docs/screenshots/01-overview.png)

> 以上为**真实界面截图**：会话栏与对话内容已打码，文档为示例协议（主体与价格均为虚构）。

<details>
<summary>目录</summary>

- [30 秒装上](#30-秒装上)
- [为什么需要它](#为什么需要它)
- [适合谁](#适合谁)
- [核心能力](#核心能力)
- [隐私与安全](#隐私与安全)
- [要求与兼容性](#要求与兼容性)
- [安装](#安装)
- [使用](#使用)
- [常见问题](#常见问题)
- [路线图](#路线图)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

</details>

---

## 30 秒装上

已发布到 npm，一行命令即可：

```sh
# 官方 CLI
dsh plugin --profile web add dsh-document-view

# 或 1024 Store
dsh1024 plugin --profile web add dsh-document-view
```

包地址：[npm / dsh-document-view](https://www.npmjs.com/package/dsh-document-view)（当前 `1.2.0`）。装完在 DSH 插件列表启用、刷新页面即可。其它装法见 [安装](#安装)。

## 为什么需要它

在 DSH 里打开一个文件，文档会占满右侧栏，正在进行的对话被挤走。想让 AI 对照文档解释、总结、改写，只能在「看文档」和「看对话」之间反复切换，上下文一直在丢；把内容复制进对话，又得反复粘贴、还容易截断。

`dsh-document-view` 只做一件事：**把这两块同时留在屏幕上**。它不接管编辑器、不改动保存逻辑、也不碰你的文件 —— 只是重新排布窗口，让 DSH 原生的文档 / Office 预览和对话框并排工作。

| | 默认布局 | 开启文档视图 |
| --- | --- | --- |
| 看文档 | 右侧栏独占 | 中间区域显示 |
| 当前对话 | 被挤走，需要切回 | 右侧始终可见 |
| 让 AI 对照文档回答 | 来回切换 / 反复粘贴 | 同屏完成 |
| 编辑、保存、预览 | 原生功能 | **仍是原生功能** |

## 适合谁

- 读论文、报告、合同、需求文档时，想让 AI 边看边解释
- 对着 Excel / PPT 核对数据，随时追问某一行、某一页
- 一边改代码或 Markdown，一边让 AI 评审，不想来回切标签
- 用大屏或多显示器，希望文档和对话各占一块

## 核心能力

### 1. 文档与对话同屏

![文档视图：文档在中间并带三处批注标记，右侧是当前会话](docs/screenshots/01-overview.png)

打开任意文件后，在会话头部或文件标签的操作区点 **「文档协作」** 即可开启。拖动分隔线调整宽度，也可以用 `←` / `→` 微调、`Home` 复位、双击分隔线恢复默认比例。开关和比例**按会话分别记住**。

### 2. 划线批注，一键交给 AI

![批注面板：三处标记按页列出，可定位、编辑、删除，底部是「提交给 AI」](docs/screenshots/02-annotations.png)

在 Word / PDF / PPT 的阅读页里选中文字，浮条上会出现两个动作：

- **删除线**：标记这段应删掉，页面上直接画删除线。
- **批注**：写一句修改意见，页面上以黄底虚线下划线加编号标出。

文档工具栏的 **「批注 N」** 打开汇总面板：按页列出每条批注，可定位、改意见、删除。点 **「提交给 AI」**，插件把「文件路径 + 页码 + 目标原文 + 前后文 + 意见 + 处理约定」整理成一条结构化消息发进右侧对话，AI 按条改原文件，改完原生预览自动跟随磁盘更新。批注按文件路径保存在浏览器本地，刷新或重启后仍在。

> Excel 预览是插件自绘表格，没有文字层，因此不在本版批注范围内。
> Word 的人工编辑本轮未做：预览工具栏自带的「用应用打开」可把文件交给系统 Word / WPS，保存后预览会自动刷新。**Markdown 可直接在编辑器里改，见第 7 条。**

### 3. 改完的位置会标绿

批注提交后，原引文在新文件里已经找不到（说明这段被改过），插件就用批注存下的前后文锚点重新定位：

- 被替换的段落：绿色底 + 绿底边，角标变成 **✓**；
- 整段被删：前文与后文的接缝处一条 2px 绿色竖线；
- 文字没动的批注保持原样（变淡显示），不会误标。

多处批注各自独立定位；找不到前后文的批注不猜、不标。

### 4. 设置与自动进入

![文档协作设置：自动进入开关与三种布局预设](docs/screenshots/03-settings.png)

开关旁的箭头打开设置：

- **查看文档时自动进入**（默认开启）：只在你主动点击文件或文件标签时触发，后台文件操作不会打扰你；手动退出后，同一个文件不会反复自动打开。刚打开插件、还没点任何文档时，它不会替你打开文件列表——等你自己打开一个文档，分栏才展开。
- **文档优先 / 均衡 / 对话优先** 三种预设，按会话保存。
- **自动更新 / 已暂停**：沿用宿主原生的文件变化监听，需要仔细阅读时可暂停跟随，继续后显示最新内容，并保留原生预览的页码与缩放状态。

### 5. 窄窗口也能用

窗口不够宽时自动切换为「文档 / 对话」单栏切换，**未发送的输入不会丢**；宽转窄时若焦点落在即将隐藏的区域，会移到可见的切换按钮上。

### 6. 只用原生能力

PDF、Word、Excel、PPT 与**本地 HTML 文件**的渲染、转换与预览，全部继续由 DSH 自带的查看器和 Office 引擎负责，本插件不重复实现任何 Office 功能。例外只有两处：**Markdown 编辑**（第 7 条）与 **Word 段落文字编辑**（第 8 条）——宿主都没有提供编辑入口，所以由本插件补上。停用插件即恢复默认布局与只读预览。

### 7. 直接编辑 Markdown

`.md` 文件不再进只读文本预览，而是打开成一个编辑器页签。改完按 **Ctrl/Cmd+S**（或点「保存」），磁盘上的文件立刻更新，AI 也马上能看到新内容。

- **只对 Markdown 生效**：`.md` / `.markdown`。PDF、Excel、PPT、HTML 与以前一样只读；Word 见第 8 条。
- **只写会话工作区内**：路径越出工作区、解析后的真实文件不是 Markdown、文本超过 4 MB，保存会被拒绝。
- **不会覆盖更新过的文件**：编辑器记着打开时的内容指纹；若这期间文件被改过（AI 改的、另一个窗口存的），保存会被判为冲突并拒绝，而不是覆盖——重新加载即可拿到新内容。
- **字节级保真**：按 UTF-8 解码、原样写回，BOM 与 CRLF 行尾都不会被改；不是合法 UTF-8 的文件只读打开。
- **拒绝有原因**：编辑器会写明为什么存不了，不会悄悄丢掉你的修改。

### 8. 直接改 Word 里的文字

`.docx` 打开成**页面视图**：按文档自己的纸张尺寸与样式表排版，文字就在页面上改，改完按 **Ctrl/Cmd+S**（或点「保存」）写回磁盘。

> SuperDoc 接入已封存：`.docx` 一律用下面的自带页面视图打开（第 9 条保留为历史记录，默认不生效）。

> SuperDoc 接入已封存：`.docx` 一律用下面的自带页面视图打开（第 9 条保留为历史记录，默认不生效）。

- **像文档，不是表单**：纸张与页边距取自文档的 `sectPr`，字号、字重、颜色、对齐、缩进、段距、高亮取自文档自己的 `styles.xml` 加段落自身的直接格式；表格还原成表格；遇显式分页符切成多页。页面默认按面板宽度缩放，点缩放按钮可切回 100%。
- **文字格式可以直接改**：选中文字后用工具条的加粗、斜体、下划线、删除线、字号、颜色、高亮与「清格式」（快捷键 **Ctrl/Cmd+B / I / U**）。这些属性写进该段每个 run 自己的 `w:rPr`，Word 原先写的其它字符属性（字体、语言、字距等）原样保留。
- **这是一层近似排版**：它只保证与文档一致的字体、字号、段距、缩进、对齐与表格结构；不重排分页、不重算换行与分栏。看真实分页仍请用渲染预览。
- **改过的地方有标记**：编辑过的段落带浅黄底与左侧色条，页脚显示未保存的改动数；「还原」一键回到磁盘上的版本。
- **只读段落在原位标出**：含图片、域代码、制表符、换行符、批注或修订标记、文本框的段落灰显并挂「只读」徽标（悬停看原因），「只读段落」按钮可把它们折叠成一行提示。

- **只改文字，不动版式**：v1 的范围是 Word 正文里「纯文字段落」的文字（包括表格单元格）。段落里含图片、域代码、制表符、换行符、批注或修订标记、文本框的，直接标为只读并写明原因，不会冒险改写。
- **其余字节原样写回**：Word 文件是一个 zip 包，只替换其中的正文 XML 部件，图片与其它部件按原始压缩字节复制，不会因重新压缩而漂移。
- **格式跟着文字走，不再压平**：Word 会把混排段落切成多个 run；编辑器按 run 记住每段文字自己的格式，改字与加格式都只影响对应的 run，同段里其它文字的格式不受影响。唯一例外是你在两个 run 的边界上删除或粘贴、让浏览器把两段文字并成一段时，并进去的那部分会跟随相邻 run 的格式。
- **同样的三道保护**：只在会话工作区内、同样的内容指纹冲突检测、同目录临时文件 + rename 原子替换。
- **不保存带宏的文档**：含 `vbaProject.bin` 的文档会被拒绝，避免破坏宏与签名。
- **随时切回渲染预览**：内置的 Word 渲染预览还在，用页签工具栏的视图切换器一键切回；批注照旧在渲染视图里做。

具体依赖宿主哪些服务，见 [兼容性说明](docs/COMPATIBILITY.md)。

### 9. 用 SuperDoc 编辑 Word（可选，需本机安装）

装上 `superdoc` 后，`.docx` 的默认视图就是 SuperDoc 的编辑器：真的像 Word 一样的工具条（样式、字体、表格、批注、修订、查找替换），排版保真度远高于第 8 条的近似页面视图。

```sh
pnpm add superdoc    # 在 DSH 的 profile 目录里执行；装完重启 DSH
```

- **不装也能用**：没装 `superdoc` 时插件会说明怎么装，并继续使用第 8 条自带页面视图与内置渲染预览，不会报错。
- **引擎不随本插件分发**：`superdoc` 的编辑器是 MIT；它真正干活的排版引擎 `@superdoc/docx-engine` 是**专有商业软件**，其许可禁止我们再分发，所以本插件只在运行时从你本机已安装的 `node_modules` 里读取，不打包、不镜像、不转售。
- **本插件按 MIT 发布**（1.2.4 曾短暂改为 AGPL，2026-11-28 起改回；SuperDoc 支持已封存，见下）。
- **商用注意**：正式商业使用 SuperDoc 可能需与其签约（价格见其官网）；引擎条款见依赖内的 `DOCX-ENGINE-LICENSE.md`。

### 9. 用 SuperDoc 编辑 Word（可选，需本机安装）

装上 `superdoc` 后，`.docx` 的默认视图就是 SuperDoc 的编辑器：真的像 Word 一样的工具条（样式、字体、表格、批注、修订、查找替换），排版保真度远高于第 8 条的近似页面视图。

```sh
pnpm add superdoc    # 在 DSH 的 profile 目录里执行；装完重启 DSH
```

- **不装也能用**：没装 `superdoc` 时插件会说明怎么装，并继续使用第 8 条自带页面视图与内置渲染预览，不会报错。
- **引擎不随本插件分发**：`superdoc` 的编辑器是 MIT；它真正干活的排版引擎 `@superdoc/docx-engine` 是**专有商业软件**，其许可禁止我们再分发，所以本插件只在运行时从你本机已安装的 `node_modules` 里读取，不打包、不镜像、不转售。
- **本插件按 MIT 发布**（1.2.4 曾短暂改为 AGPL，2026-11-28 起改回；SuperDoc 支持已封存，见下）。
- **商用注意**：正式商业使用 SuperDoc 可能需与其签约（价格见其官网）；引擎条款见依赖内的 `DOCX-ENGINE-LICENSE.md`。

## 隐私与安全

插件会接触你的工作界面，所以这一点值得单独说清楚 —— 以下每条都能从源码核对：

- **没有对外请求**：包内没有任何 `http(s)://` 地址，也没有 `XMLHttpRequest`、`WebSocket`。所有请求都是同源相对路径：读你刚打开的那个 HTML 文件（走宿主自己的 `dsh-resource://` 本地协议）、把你的保存 POST 到本插件自己的宿主路由（`/api` 下，一处传 Markdown 文本，一处传 Word 文件的原始字节）、以及打开 Word 时的一条 SuperDoc 可用性探测与从**你本机已安装的** `superdoc` 目录读取的静态资源（`/api/dsh-document-view/superdoc/*`，只读）。SuperDoc 自带遥测默认开启并会上报，本插件在构造时显式关掉了它（`telemetry: { enabled: false }`）。
- **只写两类文件，且只在你按下保存时**：宿主半部能写的就是会话工作区里的 `.md` / `.markdown` 与 `.docx`（你在编辑器里点保存时）——Word 只替换正文 XML 部件，其余字节原样不动。批注仍然只读取页面文字层里的选中文字，不打开、不修改其他文件。
- **零凭据**：包内不含 API Key、Token、密码、Cookie 或任何密钥；没有 `.env`、没有配置文件。
- **只存两类本地数据**：`dsh.document-view.v1` 保存「自动进入开关 + 每个会话的分栏比例」；`dsh.document-view.annotations.v2/` 下每条批注一个键（文件路径、页码、选中文字、意见与状态），多个窗口同时打开时互不覆盖；两者都只在浏览器 `localStorage`，不上传、不写回文件。
- **作用域收窄**：所有样式限定在插件自己加的 `[data-fdc-*]` 属性下，不改宿主全局样式；不移动、不克隆、不重新挂载任何 React 组件，只调整窗口网格的几何尺寸。

详见 [SECURITY.md](SECURITY.md) 与 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。

## 要求与兼容性

- [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) 桌面版 / Web 版，已在 **v0.2.2-rc.5** 上验证通过。
- Node.js >= 20 —— **仅从源码重建时需要**；单纯安装使用不需要 Node.js。
- **Markdown 编辑需要宿主开放可配置的文档预览注册表**（`documentPreviews`）。若某个 DSH 版本没有这个服务，插件会保持内置只读预览、不显示编辑器，其余不受影响。
- **Word 编辑同样需要 `documentPreviews`，外加保存路由**：宿主不开放 `connection.fetch.register` 时，编辑器不会出现，只读预览照旧。
- **SuperDoc 视图需要本机装 `superdoc`**（`pnpm add superdoc`，装完重启 DSH）。没装时自动落回自带页面视图与渲染预览；插件不会替你去网上取引擎。
- **许可证**：本插件为 **MIT**。SuperDoc 接入已封存（默认不加载）；若日后重新启用，其许可另议，详见 [NOTICE.md](NOTICE.md)。
- **SuperDoc 视图需要本机装 `superdoc`**（`pnpm add superdoc`，装完重启 DSH）。没装时自动落回自带页面视图与渲染预览；插件不会替你去网上取引擎。
- **许可证**：本插件为 **MIT**。SuperDoc 接入已封存（默认不加载）；若日后重新启用，其许可另议，详见 [NOTICE.md](NOTICE.md)。
- **已声明宿主要求**：`dsh.engines.dsh = ">=0.2.2-rc.3"`（已验证到 rc.5）——低于该版本 DSH 会拒绝安装并提示 `incompatible-version`，避免装上去白屏。更细的兼容边界见 [兼容性说明](docs/COMPATIBILITY.md)。

> 插件依赖宿主的 DOM 结构与 slot 名称。DSH 升级后若这些内部结构变化，插件会**自动停用并保持页面可用**（不会白屏），随后按 [升级复核清单](docs/COMPATIBILITY.md#升级复核清单) 重验即可。

## 安装

**方式零：从 npm 安装（推荐，解锁一键安装）**

```sh
dsh1024 plugin --profile web add dsh-document-view
# 或
dsh plugin --profile web add dsh-document-view
```

**方式一：本地目录安装**

```sh
git clone https://github.com/Frank-Fan-1058/dsh-document-view.git
```

然后打开 DSH → **插件 → 添加插件**，选中 `dsh-document-view` 目录 → 在插件列表启用 → 刷新页面（或重启 DSH）。

**方式二：打包成 tarball**

```sh
npm pack
```

把生成的 `dsh-document-view-*.tgz` 解压到任意目录，再按方式一第 2 步指向该目录。

**方式三：从源码构建**

```sh
npm install            # 仅构建时需要
node scripts/build.mjs
node scripts/verify.mjs
```

`src/` 是源码，`client.js` 是自包含构建产物（内联全部 CSS，无运行时依赖）。**改了 `src/` 必须重建** `client.js`，不要手改产物。

> `file:` 依赖是实体拷贝：改了源码要删掉 `node_modules/<包名>` 再重装，运行副本才会更新。

**可选：想要「像 Word 一样」的 Word 编辑**，在 DSH 的 profile 目录里执行 `pnpm add superdoc` 后重启 DSH——插件会自动把 `.docx` 的默认视图换成 SuperDoc（见[第 9 条](#9-用-superdoc-编辑-word可选需本机安装)）。不装也不影响其它功能。

**可选：想要「像 Word 一样」的 Word 编辑**，在 DSH 的 profile 目录里执行 `pnpm add superdoc` 后重启 DSH——插件会自动把 `.docx` 的默认视图换成 SuperDoc（见[第 9 条](#9-用-superdoc-编辑-word可选需本机安装)）。不装也不影响其它功能。

## 使用

1. 在右侧栏打开一个文件（Markdown / PDF / Office 均可）。
2. 点会话头部或文件标签上的 **「文档视图」**。
3. 拖动分隔线调宽度；`←` / `→` 微调，`Home` 或双击分隔线复位。
4. 点开关旁的箭头进设置，按需开启「自动进入」或选布局预设。
5. 再点一次开关（或会话顶部 / 文件顶部的退出入口）即可退出，恢复默认布局。

## 常见问题

**会影响我已有的文档编辑器或 Office 插件吗？** 不会。本插件不改 Univer、Office 转换服务或任何原生编辑器，只调整窗口布局。

**我的文件会被读取或上传吗？** 不会。插件不发网络请求、不读写文件，只保存开关与比例两项偏好。

**关掉插件后布局会残留吗？** 不会。卸载时会移除所有注入的样式、属性、分隔线与监听，恢复宿主原生布局。

**升级 DSH 后失效了怎么办？** 插件会安全地自动停用（页面照常可用）。请提 [Issue](https://github.com/Frank-Fan-1058/dsh-document-view/issues) 并附上 DSH 版本，维护者按 [升级复核清单](docs/COMPATIBILITY.md#升级复核清单) 适配。

**支持哪些文件类型？** 宿主原生支持什么就支持什么：Markdown、PDF、Word、Excel、PPT、本地 HTML 等，本插件不做格式限制。

## 路线图

已发布：v1.0.0 首个第三方可安装版本、v1.1.0 双语文档与安全兜底、v1.1.1 npm trusted publishing、v1.2.0 文档批注与改动高亮。

已收录：npm 包、1024 Store / awesome 目录（PR #942 已合并）、GitHub `dsh-plugin` topic。接下来（按反馈排期）：跟进 dsh-market 目录 PR 审核；DSH 新版本发布后按升级复核清单重验；视反馈补充更多语言与布局预设。完整清单见 [ROADMAP.md](ROADMAP.md)，版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 参与贡献

欢迎提 [Issue](https://github.com/Frank-Fan-1058/dsh-document-view/issues) 与 PR，流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。改 `src/` 后请一并提交重建后的 `client.js`；涉及界面文案时同步更新 `locale/en.json` 与 `locale/zh.json`。提交界面截图前请先对会话、文件名、账号等打码。

想让更多人在 DSH 内直接搜到并安装？完整流程（1024 Store / dsh-market 的收录方式、`dsh-plugin` topic、npm 发布、目录 PR 模板）见 **[docs/PUBLISHING.md](docs/PUBLISHING.md)**，仓库内已备好可直接复用的 [目录条目](docs/awesome-dsh-catalog-entry.json)。

## 许可证

[MIT](LICENSE) © 2026 dsh-document-view contributors · 第三方组件与许可说明见 [NOTICE.md](NOTICE.md)

---

<p align="center">觉得有用？<a href="https://github.com/Frank-Fan-1058/dsh-document-view">给个 ⭐ Star</a> · <a href="https://github.com/Frank-Fan-1058/dsh-document-view/issues">反馈问题</a> · <a href="README.md">English README</a></p>
