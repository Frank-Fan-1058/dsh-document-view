# 兼容性与安全说明

## 当前验证基线

| 项目 | 值 | 依据 |
| --- | --- | --- |
| 运行中的 DSH | `0.2.2-rc.5` | `dsh -V` 与本机安装包 |
| 插件版本 | `1.2.4`（1.3.0 待发） | `package.json` |
| Node.js | >= 20（仅构建时） | `engines.node` |
| 宿主要求 | `>=0.2.2-rc.3` | `dsh.engines.dsh` |

本插件就是在上述版本上开发并实际运行的，因此**与当前安装版本兼容**。DSH 内置插件清单里 `ui-sidebar-right`、`ui-sidebar-documentpreview`、`office-kit`、`ui-conversation` 等条目均存在，与本插件依赖的宿主能力一致。HTML 预览依赖宿主 `iframe[data-html-preview]` 标记（当前版本存在）；布局通过地址后缀与 DOM 双重判定，任一命中即生效。批注依赖宿主 PDF 预览的文字层（`data-pdf-page` / `data-pdf-text` / `data-document-zoom-surface`），文字层缺失时批注静默不生效，阅读与布局不受影响。

> 无法承诺「未来所有 DSH 版本都兼容」——插件依赖宿主内部 DOM 与 slot 名称，这些不属于公开稳定 API。下面说明失效时的行为与复核方法。

## 依赖的宿主契约

**Client 服务（通过 `ctx.inject` 注入）**

- `slots` — `inject()` / `register()`，注册槽位：
  - `conversation.session.header.actions`
  - `sidebar.right.tab.document.actions`
- `sidebarRight` — `mounted`（`getSnapshot` / `subscribe`）、`openTabs`（`getSnapshot` / `subscribe`）、`isExpanded()`、`active()`
- `sessions`（提交批注时按需读取，不参与激活检查）— `list.getSnapshot().byId`、`scope(sessionId).get('conversation').send(text)`

**Host 服务（`index.js`，通过 `ctx.inject` 注入）**

- `connection` — `fetch.register({ path, methods, requestBody, fetch })`，注册两条精确路由：`POST /api/dsh-document-view/saveText`（JSON 文本）与 `POST /api/dsh-document-view/saveBytes`（`application/octet-stream` 原始字节，`requestBody:'streaming'`）。路径必须在 `/api` 下、段字符集为 `[A-Za-z0-9_$.-]+`；同名路由已存在时注册会抛错，插件捕获后降级（保存不可用，其余功能不受影响）。命中该路由的请求在进入 handler 前已完成同源准入，且只有 `owner` 主体可达，因此插件不自建凭据。另有 SuperDoc 静态资源只读路由：`GET|HEAD /api/dsh-document-view/superdoc/status`、`/api/dsh-document-view/superdoc/ui/<file>`、`/api/dsh-document-view/superdoc/engine/<file>`（含引擎的 `assets/*` worker）——**每条都是精确路径**（`fetch.register` 不做前缀匹配），**且必须声明 `requestBody:'buffered'`**：省略该字段时载体按 `streaming` 处理，无请求体的 GET/HEAD 会在构造 WHATWG `Request` 时抛错并被兜底成空 **400**（真实故障就是这样让 SuperDoc 状态探测永远失败）。缓存策略 `Cache-Control: public, max-age=31536000, immutable`，流式返回并带 `content-length`，HEAD 无 body，非 GET/HEAD 返回 405，dispose 时逐条注销。
- `fs` — `resolve()`（内部 realpath）、`contains()`（工作区包含判定）、`stat()`（返回 `version` 游标）、`readBytes()`、`writeText(target, text, { kind:'replaceIfVersion', version }, signal, policy)`（文本路由用）、`processPath()`（取解析后的真实宿主路径）。**二进制（Word）不走 `fs`**：它只有 `writeText(string)`，且返回前会做换行归一化，传字节会抛错——宿主半部改用 `node:fs/promises` 写（同目录 `.tmp` + `rename` 原子替换、保留原权限），冲突检测仍用内容指纹。
- `sandboxPolicy` — `resolve({ session })` 取 `workspaceRoot`，并把同一份策略传给 `writeText`。
- `sessions` — `get(sessionId)` 取会话与 `header.cwd`。

写盘沿用宿主的原子写（同目录临时文件 + rename），版本不符时宿主抛 `FS_STALE_VERSION`，插件转成 409 冲突返回。

**客户端编辑器**

- `documentPreviews` — `register({ id, extensions, priority:'extension', loading:'bytes-complete', ... })`，注册三个实现：Markdown（`md` / `markdown`）、Word 自带页面视图（`docx`，以上两者盖过内置只读 / 渲染预览）与 **SuperDoc（`docx`，注册在自带编辑器之前，因此是本机装了 `superdoc` 时的默认视图）**。页签工具栏的视图切换器可随时在它们与内置视图之间切换。**该服务缺失时：只读预览照旧，不显示编辑器，其余功能不受影响。**
- `slots` — 在 `sidebar.right.tab.document` 槽位按 definition.id 注册编辑器主体。

**DOM 钩子（稳定 data 属性，非构建哈希类名）**

`data-rightbar-col`、`data-sidebar-right-panel`、`data-sidebar-right-session`、`data-sidebar-right-mode`、`data-sidebar-collapsed`、`data-textpreview-tool`、`data-excel-preview`、`data-slot="conversation.session.header.actions"`、`.fortune-zoom-container`

批注额外依赖 PDF 预览层：`data-pdf-preview`、`data-pdf-page`、`data-pdf-text`、`data-document-zoom-surface`，以及 pdf.js 的文字层（`.textLayer`）。

## 失效时不会拖垮页面（v1.1.0 起）

两道保护，都是「 fail closed 」——宿主结构变了就安静停用，而不是抛错：

1. **契约检查**：`installDocumentCollaboration` 在执行前检查上述服务与方法是否齐全，缺失则打印一条 `console.warn` 并直接返回，不注入任何样式或监听。
2. **激活兜底**：`client.js` 的 `apply()` 用 `try/catch` 分别包住协作与编辑器的安装过程。即使 DSH 未来改了模块加载方式导致意外异常，也只停用对应那部分，**宿主页面照常可用**（不会出现白屏）。
3. **保存路由兜底**：宿主半部注册 `/api/dsh-document-view/saveText` 或 `/api/dsh-document-view/saveBytes` 失败（同名路由被占用、服务缺失）时只打印一条 `console.warn`，阅读、批注与分栏不受影响，编辑器会明确报出保存失败的原因。

因此升级 DSH 后最坏的结果是「插件暂时不生效」，而不是「DSH 起不来」。

## 宿主要求怎么声明

写在 `package.json` 的 `dsh.engines.dsh`，当前为 `>=0.2.2-rc.3`；上游已到 `0.2.2-rc.5`，本版在该版本上完整复核。

- 采用**下界**而非 `^` 或精确值：本插件的失效方式是「自动停用 + 页面照常可用」，不会拖垮宿主，所以新版本 DSH 不该被这个字段挡住。
- 这条声明的作用是：低于验证基线时由宿主直接拒绝安装并提示 `incompatible-version`，而不是装上去才发现不生效。
- 插件市场据此显示「符合宿主要求」，不再显示「未声明宿主要求」。

## 升级复核清单

DSH 发布新版本后，维护者按以下步骤复核（可提 PR）：

1. 记录新版本号，确认 `app.asar` 内的实际版本。
2. 打开任一文件，启用「文档视图」，确认中间文档 / 右侧对话同时可见。
3. 拖动分隔线，确认比例变化且刷新后保持；`←` / `→` / `Home` / 双击复位逐一验证。
4. 打开设置，验证自动进入、三种布局预设、自动更新 / 暂停。
5. 缩窄窗口，验证「文档 / 对话」切换、未发送输入保留、焦点不丢失。
6. 在 Word 或 PDF 里选中文字，验证浮条出现「删除线 / 批注」，保存后页面出现标记，缩放后标记仍贴合原文。
7. 打开「批注 N」面板，验证定位、编辑、删除与「提交给 AI」；提交后右侧会话收到结构化清单，批注变为已提交。
8. 退出 / 停用插件，确认宿主原生布局完全恢复、无残留样式与属性。
9. 检查浏览器 Console 是否出现 `[dsh-document-view] client host contract changed` 警告——出现即表示宿主契约已变，需对照上表适配选择器。
10. 打开一个 `.md` 文件，确认进的是「Markdown 编辑」页签而不是只读文本预览；改字 + `Ctrl/Cmd+S`，确认磁盘内容已变；再用外部命令改同一个文件后按保存，确认返回冲突提示且磁盘内容未被覆盖。
11. 打开一个 `.docx` 文件，确认进的是「Word 编辑」页签，且**页面视图**成立（有纸张白底与页边距、标题按文档样式加粗变色、表格是表格而不是纯文字行）；**表格的列宽、边框与正文默认字体应与 Word 一致**——列宽取自 `w:gridCol`（缺省时用 `w:tcW`）、边框取自 `w:tblBorders`（文档没写才回落中性灰网格）、基底字体按「`w:docDefaults/rPrDefault` → 主题 `word/theme/theme1.xml` 的 minor（东亚 → 拉丁）→ major」取值；若版面明显比 Word 松，先查行高解析：`w:spacing/@w:line` 在 `w:lineRule` 缺失或 `auto` 时是 `line / 240` 倍行距，`exact` / `atLeast` 时是 `(line / 20) / 字号`，且必须能读到该段**首个 run 的字号**（`describeParagraphFormat` 里合并首 run 的步骤若在函数末尾，会按 11pt 回退算错）；页面随面板宽度缩放（改窗口宽度看百分比变化，点百分比可切回 100%）；用工具栏视图切换器能切回内置渲染预览；改一段文字 + `Ctrl/Cmd+S`，确认磁盘文件仍能被 Word / LibreOffice 打开且样式与表格完好；选中一段文字加粗 / 改字号 / 改颜色后保存，确认该段其它文字的格式与其它段落都没变（这是 `w:rPr` 逐 run 写回的关键回归点）；**在一段混排文字里连续按 Backspace / Delete 删到 run 边界前后，光标应停在删除处、不该跳到别处、也不该多删**；用中文输入法在那一段里打字，确认组合过程不被打断（不得丢字）；再用外部命令改同一个文件后按保存，确认返回冲突提示且文件未被覆盖。**批注**：在正文里**选中一段文字**，确认选区旁**立刻浮出「批注 / 标删」气泡**（不是只靠工具条按钮；工具条的「批注 / 标删」在没选中时是灰的），且滚动页面或改窗口大小时气泡跟着选区走、选区失效时自动收起；写一条意见后该段左侧应出现编号小标、正文淡黄底，且**这段文字本身一个字都没变**（编号是 CSS 伪元素画的，插进段落里就会被当成正文保存）；「批注 N」面板能定位、删除、清空；点「提交给 AI」后当前会话应收到一条带「第 N 段 · 修改/删除」与目标引文的提示，且已提交的条目标为灰、再次编辑它会重新变回待提交；与 PDF / Markdown 视图的批注应共用同一份存储（同一个文件在两处标注都能看到）。若提交提示「会话发送服务不可用」，查 `ctx.get('sessions')` 是否拿得到服务。
12. 确认「查看文档时自动进入」为默认开启（设置里是 on，且打开文档会自动展开分栏）；在没打开任何文档时点「文档协作」，确认**不会**打开文件列表。
13. 装了 `superdoc` 时，打开 `.docx` 应默认进 **SuperDoc 编辑器**（像 Word 的工具条可见）；改字后用保存按钮或 `Ctrl/Cmd+S` 写回磁盘，Word / LibreOffice 仍能打开；页签的视图切换器能切回自带页面视图与内置渲染预览。**未安装 `superdoc` 时**，该视图应显示安装指引且不影响自带编辑器。若发现它去公网 CDN 拉引擎或加载失败，先检查插件是否在加载前设了 `globalThis.SUPERDOC_ENGINE_CDN_BASE_URL`；若界面停在「正在装载 Word 编辑器…」，查引擎路由是否少了 `dist-cdn` 这一层（加载器会在基址后自己再拼 `dist-cdn/`）。**纸张被裁在面板右侧或底部出现横向拖动栏**时，检查 `fitZoomToWidth` 量的是不是引擎的滚动容器 `.superdoc__sub-document`：`fit-width` 只做 `transform` 缩放、版面宽度不变，只量我们自己的挂载盒是量不出溢出的；面板拖宽后还要确认 `ResizeObserver` 重新贴合过。**顶部工具栏变成一条需要横向拖动的长条**时，检查两点：`ui.toolbar` 有没有传 `responsiveTo:'container'`（不传就按窗口宽度判断紧凑布局，窄侧栏里永远不紧凑），以及 `hideButtons` 的取值：设为 `true` 时引擎会按两张写死的名字表强制隐藏——**测得宽度 < 768 时把 `fontFamily`/`fontSize`/`zoom`/`redo` 塞进「⋯」**，< 1410 时把 `linkedStyles`/`clearFormatting`/`copyFormat`/`formattingMarks` 也塞进去（与排序无关，所以「把字体排到最前」并不能保住它）；要让字体、字号常驻工具栏就必须 `hideButtons:false`，代价是放不下的按钮会换行（实测 518 / 796 px 各 4 行、1366 px 1 行，均无横向滚动）。若确实要换行兜底，`.dvs-toolbar` 作用域内需对 `.superdoc-toolbar` 与 `.button-group` 设 `flex-wrap:wrap`，并用 `!important` 压掉组容器的 inline `minWidth:120px`。**底部残留一条横向滚动条**时，先确认 `.dvs-mount .superdoc__sub-document{overflow-x:hidden}` 带了 `!important`——vendor 的 `.superdoc--contained .superdoc__sub-document{overflow:auto}` 与我们同特异性、且后注入，不加 `!important` 会被盖掉（真实故障）；另外除 `fitZoomToWidth` 量的 `.superdoc__sub-document` 外，还要给 `.dvs-mount` 里的 `.superdoc` 根、`.superdoc__layers`、`.superdoc__document` 设 `overflow-x:hidden`——`fit-width` 只做 `transform` 缩放，这些层仍按纸张自然宽度参与布局。想少几个按钮就用 `ui.toolbar.excludeItems`（如 `link` / `image` / `ruler` / `copyFormat` / `search` / `measurementUnit` / `acceptTrackedChangeBySelection` / `rejectTrackedChangeOnSelection`；`fontFamily`/`fontSize` 这类要留的不要放进去；本插件还去掉了 `zoom`（页面自适应由代码负责，不需要手动比例下拉）、`highlight`、`clearFormatting`），它会整项移除、不是丢进「⋯」；**名字必须是 SuperDoc 的 item 注册名，写错会被静默忽略**（格式刷是 `copyFormat`，不是 `copy-format`）。**点开「⋯」后菜单排版散乱**时，查两点：①工具条容器（`.dvs-toolbar`）不能设 `overflow-x:hidden`——菜单就渲染在这个容器里，裁剪会让它被切掉或错位；②覆盖 `.button-group` 的规则必须用 `:not(.superdoc-toolbar-overflow)` 把菜单排除，因为菜单本身就是个 `button-group`，被我们的 `justify-content`/`flex`/`row-gap` 覆盖后会丢掉自带布局。 想调**顺序**（例如把字体、字号提到最前）就用 `ui.toolbar.items`，按 `left` / `center` / `right` 列出项名；注意它会**替换**默认编排——没列出的按钮就不显示，所以要把想保留的每一项都点名（名字同样必须与 item 注册名一致），裁剪是从队尾往前丢，队首的项在窄面板里一定保留。
14. 更新本文件与 `locale/*.json` 的验证版本，发新版。

## 许可与第三方组件

- **本插件**自 1.3.0 起为 **AGPL-3.0-or-later**（1.2.4 及更早为 MIT），全文见 `LICENSE`，第三方组件说明见 `NOTICE.md`。
- **`superdoc`（编辑器外壳）**：AGPL-3.0，作为本插件的 `dependencies` 声明，**由用户的包管理器在安装时拉取**，本插件不打包、不镜像。
- **`@superdoc/docx-engine`（排版引擎，专有）**：许可为《SuperDoc DOCX Engine Proprietary License》，§1.5 允许「作为 SuperDoc 的依赖安装使用」，§3.1(d) **禁止再分发**、§3.1(a)(e)(f) **禁止反编译 / 去混淆 / 克隆（含用 AI 分析以重建）**。因此本插件只读地把用户本机 `node_modules` 里的文件通过同源路由提供给页面，**包内不含其任何文件**；也不对其做实现层分析。
- **运行时拿不到引擎 = 联网失败**：`SUPERDOC_ENGINE_CDN_BASE_URL` 必须由插件在加载 UI bundle 之前设置；未设置时 SuperDoc 会退回 `cdn.jsdelivr.net` 公网地址（本插件不会这样做）。
- **遥测默认开着**：SuperDoc 构造参数 `telemetry` 缺省为 `{ enabled: true }`，会向 `ingest.superdoc.dev` 上报（含 UA、当前 origin、版本号）。本插件在构造时显式传 `telemetry: { enabled: false }`，否则「没有对外请求」这条承诺就不成立。
- **正式商用**：SuperDoc 官方对生产环境商业使用要求签约（公开报价见其官网）；决定对外分发前请确认使用场景。

## 密钥与个人信息核查

发布前已对全仓（含 `src/`、`client.js`、`index.js`、`cordis.patch.yml`、`locale/`、`docs/`）做扫描：

- 无 API Key、Token、密码、私钥、Cookie、`.env`、凭据文件；
- 无本机绝对路径、用户名目录、内网地址、私有仓库地址；
- 代码内无外部 URL（仅 README / docs 中的公开文档链接，以及 `package.json` 的公开仓库字段）；
- 三张界面图为通用占位内容绘制的脱敏示意图，不含真实会话、文件名、账号或个人数据。

复核命令：

```sh
grep -rniE "api[_-]?key|secret|token|password|bearer|ghp_|BEGIN .*PRIVATE" . --exclude-dir=.git
npm pack --dry-run
```
