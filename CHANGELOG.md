# CHANGELOG

## 1.6.0（2026-12-27）

- **适配 DSH 0.4.0**：宿主升到 `0.4.0-rc.1` 后本插件无需改代码即可加载（`fiberPhase: active`，Word/Markdown 注册照旧生效）；宿主要求放宽为 `>=0.3.0-rc.1 <0.5.0-0`。0.4.0 强制要求 `ctx.on` 的事件选项，本插件不订阅宿主事件，未受影响。
- **Word 暗色纸面**：应用切到暗色主题时，Word 页面不再是暗色界面里的一块白纸——纸面转深底、正文转浅字，工具条与批注面板沿用主题。文档自带的颜色跟着重映射：深色字自动提亮（保留色相），淡色单元格底色压暗（不再是一块白），底纹高亮保持原色并把字压深以保证可读。在亮色主题下与原来完全一致。主题判定读宿主主题 token（读不到时用系统 `prefers-color-scheme`），订阅系统偏好、属性变化与低频轮询，最后一个编辑器卸载即停止。
- **Word 图片可见**：含图片的段落此前整段锁定、只渲染文字，图片完全看不见；现在锁定的段落仍不可编辑，但会按文档里的尺寸画出来（PNG/JPEG/GIF/BMP/WebP/SVG；EMF/WMF 浏览器不支持，仍不显示）。
- **Word 中文输入法**：拼音预编辑不再写进正文，跨段落与原生合成事件都不会重复落字。
- **Word 表格**：单元格边距与垂直对齐按 `w:tblCellMar`/`w:tcMar` 排版；单元格没有直接底色时，按 `styles.xml` 的表样式（wholeTable / firstRow / 隔行带，含 basedOn 链）+ `w:tblLook` 开关 + 主题色 tint/shade 回退取色。
- **Markdown 独立页签**：Markdown 编辑器可被宿主当作一种页签类型打开（`sidebarRightTabs` 认领），按页签 `contentId` 读文件、失败可重试，不再只能靠文档预览入口进入。

## 1.5.1（2026-12-22）

- **Excel**：为原生预览补回单元格及选区批注，记录工作表和地址；无法确认地址时不猜，旧浏览器预览仍受支持。
- **PowerPoint**：原生 PPTX 增加页级批注，保存时复核页码；PDF 预览保留文字批注。原生定位提示页码，不自动跳转。
- **Word**：分栏时，批注按钮只切换当前预览的面板。
- **AI 批注交接**：提示 AI 修改前重读磁盘原文件，发现冲突时不覆盖。这是提示，不是强制写入保护。

## 1.5.0（2026-12-13）

- **适配 DSH 0.3.0（rc.1）**：0.3.0 的客户端模块系统改为按声明注入服务，插件必须在 `package.json` 的 `dsh.client.inject` 里声明所依赖的服务包。未声明时编辑器注册会静默跳过——`.docx` 落回宿主内置 office 渲染（表现为「打开 Word 是 PDF 展示模式」），`.md` 也回退只读。本版声明 `slots` / `documentPreviews` / `sessions` 三个服务，Word 可编辑人机双写与 Markdown 所见即所得在 0.3.0 上恢复默认生效（宿主要求相应收紧为 `>=0.3.0-rc.1 <0.4.0-0`）。
- **Word 编辑器「删」徽章不再被切半**：带悬挂缩进的段落里，「删」徽章的白色字形会继承段落的 `text-indent` 被移出橙色胶囊（只露左半截）；给徽章伪元素补 `text-indent: 0`，段落自身缩进不受影响。
- **Word 批注面板右上角加关闭按钮**：面板顶部新增标题行「文档批注 · N 条」与 `×` 按钮（钉右上角、无框），不用再点批注标记收面板。

## 1.4.4（2026-12-07）

- **PPT 也能批注了**：.ppt/.pptx 在宿主 office 预览里本来就渲染成带文本层的 PDF 页，划选→批注/删除线→提交给 AI 的整条链路直接复用 PDF 批注体系；提示词措辞改为「第 N 页幻灯片」，AI 按页定位改 PPT。扫描版 PPT（无文本层）与 PDF 同样不支持划选。
- **Word 编辑器：撤销 / 重做**：Ctrl+Z 回退、Ctrl+Y 或 Ctrl+Shift+Z 前进，按插件自己的编辑历史跨段落工作（不再只依赖浏览器原生撤销、只对当前段可靠），工具栏有对应按钮。
- **Word 编辑器：缩放**：Ctrl/Cmd + 滚轮逐级缩放（30%–200%），右下角缩放读数同步；保存后光标位置恢复。
- **Word 编辑器：飞书快捷键**：删除线 Ctrl+Shift+S、清格式 Ctrl+\（Ctrl+B / I / U 保持不变）。
- **Word 编辑器：空行可删**：在空段落上按退格会标记该段，保存时移除对应的 XML 块。

## 1.4.3（2026-12-05）

- **Excel 选区浮窗批注**：点/框选单元格后，浮窗贴着选区框出现（锚定 FortuneSheet 的 `.luckysheet-cell-selected`），和 Word 划选一样顺手；批注仍锚在单元格地址上。
- **批注面板统一位置**：Word / Excel / MD / HTML 四种格式的批注面板都固定开在工具栏「批注 N」按钮正下方（左对齐 6px 间距），不再跟随选区漂移、也不落进右侧会话区；无锚点时贴文档左缘兜底。
- **Excel 批注「定位」可用**：点「定位」自动把单元格地址写进名称框并回车，表格跳到对应单元格；此前 Excel 批注没有 DOM 标记，定位点了没反应。
- **文档协作默认开启**：主动打开文档即进入协作模式，不再需要每次手动切换。

- **Excel 批注按钮放错了位置，实际看不到**：宿主的 Excel 预览是 `showToolbar: false` 的 FortuneSheet，没有工具栏可挂按钮，上一版把它单独浮在预览上，于是看不见。现在钉进只读公式栏、紧跟单元格地址框；点它写批注，保存后自动弹出批注列表（Excel 没有可点的标记，提交入口在那里）。

## 1.4.2（2026-12-04）

- **Excel 也能批注了**：预览是画布网格、没有文字可选，所以批注锚在**单元格地址**上——点一个单元格（或框一个区域），工具栏右侧的「批注」按钮读出名称框里的地址与公式栏里的值（如 `B7 · 1,105.82`），写清楚要怎么改，再和 Word、Markdown 的批注一样整批提交给 AI。批注存在同一本地的批注簿里，按文件分桶；尚未回写 xlsx 本身，标记也不画在网格上。

## 1.4.1（2026-12-02）

- **窄面板下缩放按钮不再被裁掉**：工具栏拆成「可横向滚动的格式区 + 固定钉在右侧的读数区」，百分比与状态文字始终可点；340px 宽面板实测仍在框内。
- **文档纠正**：删掉两处「文档说有、代码里没有」的说法——撤销/重做（实际只有浏览器原生 `Ctrl+Z`，仅当前段可靠；整篇回退用「还原」）与「只读段落」折叠按钮。

## 1.4.0（2026-12-01）

自研 Word 编辑器跑通：点进表格单元格能进光标、能连续打字、页面按面板宽度铺满；SuperDoc 集成整个移除；Markdown 编辑器换成 Milkdown 所见即所得。

### 移除 SuperDoc 集成，Word 编辑器改回自研

未发布（移除 SuperDoc 集成）

- 自研 Word 编辑器已验证可用（点表格能进光标、能连续打字），按用户 2026-12-01 的要求把 SuperDoc 集成整个移除：两个源码文件、宿主只读路由、构建开关、19 条体检断言、`superdoc` 依赖声明、文档与本地化文案一并清理。
- 备份（不入包、不入 git）：`归档/superdoc-集成-20261201/`，含两个源码文件、被删片段、移除前文档快照与 6 步恢复流程。
- 许可证恢复为 **MIT**（1.3.0–1.3.1 曾为 AGPL-3.0-or-later 以配合 SuperDoc）；`LICENSE` 换回 MIT 全文。

期间试过让 SuperDoc 走 web 流式布局以缓解卡顿，集成移除后一并删除。

### 单元格闪动：拆掉自激重挂载

未发布（Word 编辑：单元格闪烁的渲染环）

- 单元格的「撑满」不再用 height:1px 表格 + height:inherit 单元格 + height:100% 段落：那条链让格子高度取决于自己的内容，光标落进任一格都会重排整张表。
- 尺寸观测只认宽度变化与超过 24px 的高度变化，根除「重排 → 观测 → 重渲染 → 再重排」的环。
- 光标离开文档时不再触发整树重渲染（点单元格时 selection 会先经过 <td>）。
- 单元格仍可整格点击：由 <tr> 上的 focusCell 把光标放到该格文字末尾。

### 自适应真正生效 · 悬停不再重绘 · 新会话自动进入协作

未发布（Word 编辑：自适应真正生效 · 悬停不再重绘 · 新会话自动进入协作）

**自适应失效的真正原因**（用户 2026-11-29 录屏复现：按钮写「71%」、纸面仍按 100% 渲染）：缩放值此前只以 CSS 自定义属性 `--dvw-zoom` 的形式写在滚动容器上，再由 `.dvw-fit` 用 `zoom:var(--dvw-zoom, 1)` 继承。变量一旦丢掉（元素被替换、属性被覆盖）就**毫无痕迹地退回 1**，而按钮文案还留着最后算出的百分比 —— 正好构成「标签 71% + 纸面 100%」。现在缩放值是 **React state**，渲染时直接写进 `.dvw-fit` 的内联样式，**中间层一个不剩**：支持布局 `zoom` 的浏览器（Chromium 128+）用它（同时缩放盒子与它占用的滚动空间）；不支持时（`CSS.supports('zoom','0.5')` 为假）改用显式像素宽高 + `.dvw-sheet` 的 `transform: scale()`，两者互斥。

**A4 纸面宽度修正**（同一轮查出的保真 bug）：`w:pgSz` 是**含页边距的纸面宽**（A4 = 793.73 px），但页面盒原本是 `box-sizing: content-box`，页边距被**加到**纸面之外 —— 纸上量出 975 px（宽 23%），表格列宽与行宽跟着一起错。改为 `border-box` 后纸面 793.7 px、正文宽 612.27 px（= docx 的 9184 twips），与 Word 一致。

**悬停不再重绘**：删掉 `.dvw-p[contenteditable="true"]:hover` 的背景色。整篇文档是一张约 900×7000 px 的长纸、位于滚动容器内的同一绘制层里，悬停换背景会让这一层重新绘制 —— 这是「指针一停到编辑元素上就闪」剩下来最可能的成因（聚焦提示保留：聚焦是点击一次的确定动作，不是逐像素动作）。

**纸面真正居中**：滚动容器改成列向 flex，靠 flex 算法居中（它按缩放后的实际尺寸排版）。原来靠 `margin:0 auto`，而它量的是**未缩放**的 794px 对 718px 的容器，判定没空间就放弃，于是纸面偏左、右边留一条空带（2026-11-29 「没居中，两边间距不一样」）。

**表格单元格点任意位置都能进光标**：单元格的可编辑段落原来只有一行文字那么高，点格子的其余部分落在不可编辑的 `<td>` 上，光标根本进不去（2026-11-29 用户录屏）。改用 `table{height:1px}` + `td{height:inherit}` + 段落 `height:100%` 让段落铺满格子；另给 `<td>` 加了兜底 `mousedown`：点到边框/内边距时把光标放到该格文字末尾。

**自适应改为双向**：缩放下限仍是 30%，**上限由 100% 放开到 200%**。`min(1, …)` 让宽面板永远停在 100%、纸面不再跟着面板放大，读起来就是「自适应失效」。

**新会话自动进入协作（三处修复）**：
- 观察器新增 `[data-presented-file]` / `[data-files-entry]` 触发：模型刚把文件交付进会话时没有任何结构性 DOM 变化，此前**不会**重新 `sync()`，`model.autoEnter()` 永远没机会执行；
- `consumeIntent()` 不再要求右侧面板已展开 —— 开启协作本身才会展开面板，原前置条件构成死锁（新会话里点 Word 卡片永远进不了协作）；
- 交付卡片标题与标签页地址形态不一致（绝对路径 vs `dsh-resource://file/session/<id>/…`）时不再丢弃意图，此前会静默失败。

**Word 工具栏新增字体下拉**：`applyRunOverrides` 支持 `w:rFonts`（ascii/hAnsi/eastAsia/cs 四个槽位同时写，中文段落才不会残留旧字体）；工具栏新增字体选择（宋体/黑体/微软雅黑/楷体/仿宋/等线/Times New Roman/Arial/Calibri/Cambria，与原字体合并去重）；字号/字体控件收窄，高亮按钮改紧凑下划样式（对齐 SuperDoc 工具栏观感）。

> verify 断言已同步为「缩放值直接内联在 `.dvw-fit`（不再有 `--dvw-zoom`）」与「页面盒是 border-box」。
> 2026-11-29 19:58 现场读数已确认修复生效（`fitInline:0.87`、computed `zoom:0.87`、纸面 `794px` = A4），临时自查上报（缩放链路 / 渲染次数 / 左下角读数框）已全部撤除。

**Word 工具栏在窄面板下不再裁剪缩放按钮**：工具栏拆成「可横向滚动的格式区 + 钉在右侧的读数区」，缩放百分比与状态文字固定在右边，面板再窄也能点到（此前 100% 时按钮被挤到面板边缘外）。

### Markdown 编辑器换成 Milkdown 所见即所得

**Markdown 编辑器升级为所见即所得**（用户目标：Word 与 Markdown 编辑体验统一）：此前 `.md` 文件只有纯文本 textarea 就地编辑。现在默认以 [Milkdown Crepe](https://milkdown.dev)（MIT，基于 ProseMirror）渲染所见即所得界面，工具条加「源码 / 所见即所得」切换按钮；Milkdown 资产加载失败或启动异常时自动降级回原纯文本编辑器，不弹错不打断。

- 分发：Crepe 打包为自包含 ESM（`assets/milkdown-crepe.js`，2.7 MB，esbuild 预构建）+ 全量主题样式（`assets/milkdown-crepe.css`，1.5 MB，字体 dataurl 内联），由宿主新只读路由 `GET /api/dsh-document-view/milkdown/*` 供出（模式复用 superdoc-assets：`cache-control: immutable`、GET/HEAD、`requestBody: buffered`）；客户端 fetch 后以 blob URL 动态 `import()`，无需 importmap、无外部请求。
- 保存链路不变：仍走 `saveText` 路由 + `baseDigest` 乐观锁；所见即所得界面以 350ms 轮询 `crepe.getMarkdown()` 反向同步到 React 状态，仅真实变化才置脏。
- `package.json` `files` 白名单加 `assets`；NOTICE.md 补 Milkdown/ProseMirror/CodeMirror MIT 许可声明。

## 1.3.1（2026-11-28 起，未发布到 npm）

1.3.1（2026-11-29）

**Word 编辑：修复「删一字光标跳到段首」**（用户反馈 Backspace 删一个字光标跑到第一格）：此前按 Backspace 交给浏览器改写 DOM 后再从 DOM 反推光标，删空一个 run（span）时浏览器会把选区设成父节点 offset 0，反推就得到段首。现在 `Backspace`/`Delete` 在 `onKeyDown` 里拦截，改为**数据模型删字**（新导出 `deleteText`：含跨 run 合并与段首/段尾边界处理），删除后按模型偏移精确放置光标。verify 新增 deleteText 单元与源码断言。

**Word 编辑：修复 ZIP 打不开的误伤与报错不分型**：①ZIP 目录（EOCD）定位从「只扫最后 64KB+22」（比标准 ZIP 工具更严，超长注释的合法包会误杀）放宽为从头全程扫描、取最后一个 EOCD 签名；②读包失败的报错区分「像被截断了」与「不是有效的 ZIP 包」，并带上文件大小；③读包失败且面板收到的字节与磁盘不一致时，自动向宿主重读一次磁盘现值（新只读路由 `GET /api/dsh-document-view/readBytes`）——外部程序（如 AI 会话）刚把文件写好的场景不再需要手动「重新读取文件」。

**修复文档预览高频闪动**（用户反馈「鼠标指向需要修改文字的元素块，屏幕高频闪动，根本没法选中」）：fit-width 自适应缩放存在反馈环——滚动条出现/消失改变面板可用宽度 → 缩放比例变化 → 版面高度变化 → 滚动条再出现/消失，如此循环整页重排。两道闸：①`.dvw-scroll` 加 `scrollbar-gutter: stable`（滚动条占位固定，宽度不再跳）；②缩放比例加 1% 滞回（亚像素/字体度量漂移不再翻转比例）。

**交互体验优化**：①光标位置变化（selectionchange）去重——位置与格式状态不变时不再触发整文档重渲染；②选区气泡跟随滚动时位置不变则不更新状态；③自适应版面高度改向上取整，消除「差半像素偶发竖滚动条」。

1.3.1（2026-11-28）

**Word 编辑：扩大可编辑范围**（用户反馈「编辑文档还会出现只读」）：自带 Word 编辑器的「只读段落」判定过严——凡是段落里带换行符、制表符、超链接、脚注/尾注/批注引用就整段锁死。这次在保证写回不破坏文档的前提下大幅放开：

- **放开的段落**（重写只替换 `w:t` 文字所在 run 的字节，这些标记的字节原样保留）：
  - **换行符（w:br）与制表符（w:tab）**：标记自己独占一个 run 时放开（标记与文字混在同一个 run 里仍锁——segment 字节跨度会覆盖标记，重写会把它弄丢）。
  - **超链接（w:hyperlink）**：放开；段落文字被链接包住时（`linkedText`）文字编辑改走 segment 重写，链接结构与其余文字原样保留（否则 text 模式合并 `w:t` 会把链接里的文字清空——此为本次修复的关键 bug）。
  - **脚注/尾注/批注引用（w:footnoteReference 等）**：自闭合引用标记，改文字不动它们的字节，放开。
- **仍锁的段落**（写回会破坏内容）：图片/浮动对象（w:drawing/w:pict/w:object）、域代码（w:fldChar/w:instrText/w:fldSimple）、公式（m:oMath）、内容控件（w:sdt）、外部引入内容（w:altChunk）；标记与文字同 run 混排；结构无法完整解析的段落。
- 判定逻辑：`RUN_BARRIERS`（硬锁）与 `RUN_MARKERS`（可放开的标记，run 收尾时定论）分离；`w:hyperlink` 用 `linkDepth` 计数跟踪段内嵌套；barrier 命中不再要求「在 run 内」（fldChar 出现在段直下时同样锁）。
- 校验：`scripts/verify.mjs` 断言重写（br 独立 run 放开/同 run 混排仍锁、hyperlink 放开且带 `linkedText`、域代码/图片仍锁），全量 All checks passed；12 场景扫描实验 + 端到端字节保留实验（t4/t12/t13/t18/t20/t21/t15）全过。`client.js` 5960 行。

## 1.3.0（2026-11-28）

### 许可证与 SuperDoc

- **许可证由 MIT 改为 AGPL-3.0-or-later**（`LICENSE` 全文替换为 AGPL-3.0；新增 `NOTICE.md` 说明改版原因、依赖许可与「不含任何 SuperDoc 代码/混淆产物」；1.2.4 及更早仍为 MIT）。
- **`.docx` 默认视图新增 SuperDoc 编辑器**（新文件 `src/superdoc-assets.mjs` + `src/superdoc-editor.mjs`）：宿主只读地把本机已安装 `superdoc` 的静态资源以精确路由提供给页面（`/api/dsh-document-view/superdoc/status`、`/ui/<file>`、`/engine/<file>`，含 `assets/*`，支持 HEAD/405/流式与不可变缓存）；客户端**先**设 `globalThis.SUPERDOC_ENGINE_CDN_BASE_URL` 指向本机路由（否则它会去公网 CDN 取引擎），再加载 UI bundle，`new SuperDoc({document, documentMode:'editing', ui:{toolbar:{...}}})`，保存走 `export({ triggerDownload:false })` → 既有 `saveBytes` 路由（内容指纹冲突检测不变）。
  - 未安装 `superdoc` 时该视图自行隐藏并给出安装指引（`pnpm add superdoc` + 重启），自带页面视图与渲染预览照旧。
  - **引擎不随包分发**：`superdoc` 仅为 `dependencies` 声明，引擎 `@superdoc/docx-engine` 的专有许可（§3.1(d)）禁止再分发，本包不含其任何文件。
  - 视图优先级：SuperDoc 与自带 Word 编辑器都是 `priority:'extension'`，按注册顺序 SuperDoc 在前（默认），页签工具栏的视图切换器可切回自带编辑器或内置渲染预览。
  - **修复「装了 superdoc 仍显示没安装」**：只读路由原先漏写 `requestBody`，载体据此按 `streaming` 处理，无请求体的 GET/HEAD 在构造 WHATWG `Request` 时抛错，被 Web 服务兜底成空 **400** —— 状态探测因此永远拿不到 JSON。现在每条只读路由显式声明 `requestBody: 'buffered'`。
  - **修复「一直停在正在装载」**：SuperDoc 的引擎加载器会在给定基址后再拼一段 `dist-cdn/`（`import(`${base}/dist-cdn/docx-engine.es.js`)`），而引擎路由原先少这一层，`import()` 404 后 `onReady` 永不触发。引擎路由现保留该段。
  - **关掉 SuperDoc 自带遥测**：它默认 `telemetry.enabled = true` 并向 `ingest.superdoc.dev` 上报；本插件承诺「没有对外请求」，构造时显式传 `telemetry: { enabled: false }`。
  - 只读资源路由拆到独立的 `ctx.inject(['connection'])`：即使某个保存相关服务缺失，SuperDoc 视图仍能起来。
  - 状态探测失败时在提示里显示诊断（查找过的基址与 `require` 报错），便于一次性定位。
  - **修复「编辑区超出面板、底部多出横向拖动栏」**：SuperDoc 的 `fit-width` 只用 `transform` 缩放页面，版面宽度仍是纸张自然宽度，而 `contained` 模式把引擎自己的滚动容器设成 `overflow:auto` —— 于是横向滚动条长在它身上。现在以 `contained: true` + `zoom: { mode: 'fit-width' }` 起手，`onReady` 后再按「引擎滚动容器的 `scrollWidth / clientWidth`」实算一次缩放（新增导出 `fitZoomToWidth`），面板被拖动改变宽度时由 `ResizeObserver` 重新贴合，并给该容器加 `overflow-x: hidden` 兜住几像素的取整误差。
  - **修复「顶部工具栏是一条需要横向拖动的长条」**：SuperDoc 的 `.superdoc-toolbar` 与 `.button-group` 都是 `display:flex` 且**不换行**，窄侧栏里只能横滚。现在让工具栏按页签宽度判断（`ui.toolbar.responsiveTo:'container'`）并让放不下的按钮换行显示（`hideButtons: false`，理由见下面「字体与字号」那条）；「⋯」菜单本身的排版也不再被我们的规则压平（`.dvs-toolbar .button-group:not(.superdoc-toolbar-overflow)`，菜单就是个 `button-group`），工具条容器也不再 `overflow-x:hidden`——那会把下拉菜单裁掉/错位（用户 2026-11-27 报的「展开后的排版很乱」）。同时保留 `.dvs-toolbar` 作用域内的两级 `flex-wrap:wrap` 作为兜底（组容器自带的 inline `minWidth:120px` 用 `!important` 压成可收缩），万一引擎按别的字体度量留下一行略宽，也不会长出横向拖动条。真机浏览器实测（真实 `superdoc` 包 + 真实 Edge）：20 个按钮全部可见时 518 / 796 px 各 4 行、1366 px 1 行，三档都是 `clientWidth === scrollWidth`、没有横向拖动条。
  - **工具栏按使用频率收窄**（用户 2026-11-27 要求「保留最常用的功能模块」）：`ui.toolbar.excludeItems: ['link', 'image', 'ruler', 'copyFormat', 'search', 'measurementUnit', 'acceptTrackedChangeBySelection', 'rejectTrackedChangeOnSelection']` 移除插入链接、插入图片、标尺、格式刷、查找、测量单位（`in`/`cm` 那个下拉）与「接受/拒绝修订」。**字体族与字号不删**（`fontFamily`/`fontSize` 保留，verify 有专门断言守着）。**名称必须与 SuperDoc 的 item 注册名一致——格式刷是 `copyFormat`（不是 `copy-format`，写成后者会被静默忽略）**。真机复现（1400px 宽，20 个按钮可见）实测：这七项不再出现，加粗/斜体/下划线/删除线/字色/高亮/表格/对齐/列表/缩进/行距/缩放/模式切换都在。
  - **字体与字号固定在工具栏最前**（用户 2026-11-27：「字体、字号要放在前面，是必须要留的」）：`ui.toolbar.items` 显式给出三段顺序，`center` 以 `fontFamily`、`fontSize` 开头，其余按原顺序（`zoom`、加粗…清格式），`left` 为撤销/重做、`right` 为文档模式。**给出 `items` 会替换 SuperDoc 的默认编排**（未列出的按钮就不显示），因此这里把要保留的每一项都点名列出；**但只把顺序提前并不能保住它们**：引擎的适配函数里有写死的两张名字表——`Nn = ['linkedStyles','clearFormatting','copyFormat','formattingMarks']` 在测得宽度 < 1410 时被强制塞进「⋯」，`Fr = ['zoom','fontFamily','fontSize','redo']` 在测得宽度 < 768 时同样被强制塞进「⋯」，两个分支都只受 `hideButtons` 控制、与排序无关（这正是「字体，字号还缩在里面」的原因）。因此把 `hideButtons` 改为 `false`：引擎不再收走任何项，放不下时由我们的 `flex-wrap` 换行。真机复现（1400px 宽）验证：显式顺序后可见按钮数与默认编排一致（20 个），没有按钮因改名而静默消失。 同日又按用户要求去掉**文档模式下拉**（Editing / Suggesting / Viewing 那个按钮），编辑器固定以 `documentMode:'editing'` 打开、不再提供切到建议/只读模式的入口；并把**字体选择框收窄**（`.dvs-toolbar [data-item-id="btn-fontFamily"]` 上限 132px、触发区 118px、标签 76px + 省略号，完整字体名在展开的菜单里照常显示）——原先它按完整字体名（如 `Microsoft YaHei`）撑开，在侧栏里占掉近三分之一宽度。
  - **去掉手动缩放、高亮与清除格式**（用户 2026-11-27：「比例也不要，自适应就行……红框的几个也可以删了的」）：`excludeItems` 追加 `zoom`、`highlight`、`clearFormatting`，并同步从 `items.center` 移除这三项。页面本来就由代码按面板宽度自适应（`setZoomMode('fit-width')` + `fitZoomToWidth`），去掉的是那个手动百分比下拉（连它旁边的「重新贴合」小箭头一起）；高亮与「清除格式」按用户要求删除。verify 新增两条断言（手动缩放项已消失、高亮与清除格式已消失），`client.js` 重建为 5168 行。
  - **底部残留横向滚动条**：真因是 vendor 的 `.superdoc--contained .superdoc__sub-document{overflow:auto}` 与我们的规则**同特异性但后注入**，我们写的 `overflow-x:hidden` 一直被它盖掉 → 该条改为 `overflow-x:hidden!important`（纵向滚动保留）；另外 `fit-width` 只改 `transform`、版面宽度不变，`superdoc` 根/`.superdoc__layers`/`.superdoc__document` 也一并 `overflow-x:hidden!important;max-width:100%`（作用域限在 `.dvs-mount` 内，不影响工具栏下拉菜单）。
  - **去掉工具栏最右的「刷子」图标**（用户 2026-11-27：「这个按钮也不要了」，并在截图上用红箭头指出位置）：它就是 `linkedStyles`（宽面板显示为 `Format text` 下拉，窄面板只剩一个小图标），已从 `ui.toolbar.items` 里删除、不再点名保留；它同时属于引擎「测得宽度 < 1410 就强制塞进「⋯」」的 `Nn` 表，所以只能从 `items` 删名，`excludeItems` 压不住它。`scripts/verify.mjs` 新增断言 `the linked-styles brush is gone from the toolbar`。
  - 校验：`临时/check-superdoc-routes.mjs` **28** 项全通过（新增「每条路由都声明 buffered」回归项），`scripts/verify.mjs` 的 `== superdoc editor ==` 增至 **39** 项（新增工具栏按容器测量、溢出菜单兜底、换行兜底、菜单保持自带布局、容器不裁剪五类断言，以及「字体族与字号不删」「固定在队首」「固定顺序保留其余按钮」三条断言），`client.js` 重建为 5188 行（`hideButtons:false` 一版）。

**Word 批注与提交**：`.docx` 页面视图现在可以像 PDF 那样圈点——**选中文字即在选区旁弹出「批注 / 标删」气泡**（固定定位，页面缩放不会让它错位；滚动或改窗口大小时气泡跟着选区走），点「批注」在同一个位置弹出意见框；写完后段落左侧出现编号小标、正文淡黄底；工具条「批注 N」打开面板，可定位、删除、清空，并用「提交给 AI」把这份文档的待提交批注合成一条提示发给当前会话。

- 客户端 `src/docx-editor.mjs`：选区 → 段落索引 + 字符偏移（复用 `textOffset`），条目带 `surface:'docx'`、`para`、`start`、`end` 与 `quote`/`prefix`/`suffix`；编号小标用 CSS 伪元素画在段落左边距，**不往可编辑段落里插任何节点**（插进去就会被当成正文保存）；提交前用 `locateQuoteLoose` / `locateChangedSpan` 重新定位已经漂移的锚点。
- 共用存储：`src/annotations.mjs` 新增记忆化访问器 `annotationBook(storage)`，PDF / Markdown 层与 Word 层取同一本书（按文件路径分桶）；`sanitizeItem` 接受 `docx` 面与 `para`/`start`/`end`；`formatAnnotationPrompt` 对 Word 条目输出「第 N 段」。
- 提交通道：复用会话的 `conversation.send(...)`（服务从 `ctx.get('sessions')` 取，取不到时面板只提示「会话发送服务不可用」，不影响编辑与保存）。
- 顺带修复：Word 视图此前没把 `readDocx()` 的 `theme` 放进状态，「正文默认字体跟随主题」实际没有生效。
- 方向调整（2026-11-28，用户决定）：**插件改回 MIT，默认只用自己的 Word 编辑器**。SuperDoc 接入整体封存（构建里挂在 `__dshDocumentViewSuperdoc` 开关之后，默认不注册，宿主静态资源路由保留以便日后实验）；`package.json` license 改回 `MIT`；`README` 徽章与隐私承诺恢复纯自研口径（`临时/patch-mit.py` 已跑）。
- 修「刷新页面并没有回来」：磁盘 bundle 经复核是完整的（样式数组 6,446 字符 / 60 条规则 / 括号深度 0），用户页面跑的是热替换链条断掉前的旧 bundle（`dsh-client-hmr` 以 500ms 轮询 mtime 变化 → SSE `rebuilt` 帧 → 浏览器原地换代码；页面加载后 SSE 断开就会一直用旧代码，此时只有彻底重启才能拿到新 bundle）。为把这类问题从「看不见」变成「日志可见」，`ensureWordEditorStyles` 注入后自检 `style.sheet.cssRules.length` 与样式表规则数，不符时打印警告与前 200 字符。`client.js` 5833 行。
- 修「内容样式全没了 + 自适应缩放没了」（用户 2026-11-28 截图反馈）：上轮改工具条样式时把 `.dvw-size` 一条 CSS 的右花括号弄丢，其后所有规则被浏览器丢弃，页面/正文/表格样式一起失效；已补回并用括号配对校验 82 条规则全平衡。另外保存后重载时 `theme` 字段漏传，主题字体在保存一次后会退回默认——已补上并加 verify 回归断言（styles/theme 重置必须成对）。`client.js` 5819 行。
- 子代理 bug 排查（docx-view-bug-hunt）落地 3 条修复：①`.dvw-anno` 规则缺闭合括号导致 `.dvw-anno-float` 被解析成嵌套规则、面板位置失效——已改为独立规则；②页签头「批注」按钮的窗口级事件在多 Word 页签间串扰——事件带上 `sessionId`，编辑器只响应本页签；③宿主二进制原子写在 writeFile 失败时残留临时文件——失败路径统一清理。其余 2 条建议（saveBytes 乐观锁、旧批注回退定位）记录待办。`client.js` 5874 行。
- 批注高亮只落在被标记的那几个字上（用户 2026-11-28：「标记一行里面小段文字删除，但是在页面上显示的是整段删除」）：此前整段加浅黄底；现在按 `start/end` 字符区间切分 run 片段，仅命中的片段带 `.dvw-marked` 高亮，段左侧保留橙色标记条与编号。`client.js` 5872 行。
- 修「Word 编辑打开是空白页」（同日）：搬批注面板时把两个 `useEffect` 误插进 `refreshMarks` 回调体里（回调内调 Hook＝Invalid hook call，React 整棵卸载）。已移回组件体，`client.js` 仍 5832 行，verify 与 docx/批注 harness 全绿。
- 批注入口统一到页签右上角（用户 2026-11-28：「PDF的批注在右上角，word的批注在工具栏里面，这样容易搞混」）：Word 编辑器工具条移除「批注 / 标删 / 批注 N」，批注列表面板改为页面右上角浮层；页签头部的「批注」按钮（协作层 documentSeat）在 Word 编辑器挂载时改投 `dsh-document-view:toggle-marks` CustomEvent 开关该面板，选中文字后的悬浮气泡保留。`client.js` 5832 行。
- 去掉重复的批注入口（用户 2026-11-28「两个批注功能重复了」）：当页签里挂的是自研 Word 编辑器（`.dvw-shell` 存在）时，协作层页签头部的「批注 N」按钮不再渲染——批注统一从编辑器工具条的「批注 / 标删 / 批注 N」进；PDF 与 Markdown 预览仍用页签头部入口。`client.js` 5818 行。
- 工具条间距统一（用户 2026-11-28「有的间距多，有的间距0」）：`.dvw-bar` gap 2→4px、padding 4×8→5×10；分隔线两侧 margin 0 2→0 5px（组与组之间呼吸一致）；组内 gap 2→4px；字号/高亮下拉与按钮同高 24px 并带 hover 底色；状态文案 padding-left 6→10px、max-width 240→260px。`client.js` 5814 行不变（仅 CSS）。
- 工具条收紧：删掉「只读」开关（工具条与批注面板里的两处；只读段落始终原位灰显，不再有折叠态），并给工具条所有子项加 `flex-shrink:0` + `white-space:nowrap`——超宽时整条横向滑动且不显示滚动条，**不再换行**（此前「66%」掉到第二行）。
- 修「按 B 加粗后前面出现整块重复的表格/段落」（2026-11-28）：表格块在页面列表里的 React key 原来取自该表第一个单元格的 `row:cell` 组合（`'table' + rows.values().next().value`），多张结构相同的表会撞出同一个 key，React 复用旧节点时就把第一张表复制成了多份；改为 key 取该表的**起始段落索引**（`block.firstIndex`，每块唯一）。
- 工具栏与批注面板再打磨（2026-11-28，按用户截图反馈）：**工具条恒为单行**（去掉换行，放不下时才横向滑动且不显示滚动条；「保存 / 还原」与「批注 / 标删」各自成组、消息占满余宽、右侧收「只读 / 比例」两个短按钮）；**批注面板重做**——浮出卡片带「修改 / 删除」色块头部章、引文变成灰底小条、意见框聚焦高亮、列表行同款头部章、按钮右对齐；「批注 N」面板里新增「显示 / 隐藏只读段落」与「固定 / 自适应宽度」两行开关。
- 校验：新增 `临时/check-annotations.mjs` **21 项**全通过（条目往返存储、字段上限、按文件分桶、提交后置 `sent`、编辑已提交条目会重新打开、漂移重定位、提示词措辞与 PDF 措辞并存）；`scripts/verify.mjs` 新增 10 条断言（共用书、段落锚点、漂移兜底、提交通道、编号小标不进入可编辑文本、主题字段、**选中即弹气泡、气泡跟随滚动、意见框浮在选区旁**）；`client.js` 重建为 5814 行。

**Markdown 就地编辑**：`.md` / `.markdown` 不再进只读文本预览，改为打开编辑器页签；`Ctrl/Cmd+S`（或「保存」）把内容写回磁盘。

- 客户端 `src/editor.mjs`（新）：编辑器页签、地址解析、UTF-8 解码（保留 BOM）、保存用的内容指纹；以 `documentPreviews` 的 `extension` 优先级盖过内置 Markdown 只读预览。
- 宿主 `index.js`（原为空的 `apply()`）：注册 `POST /api/dsh-document-view/saveText`，只接受会话工作区内的 Markdown 文件，写盘走宿主原子写 + 版本游标；内容指纹不符或版本过期一律回 409 冲突，不覆盖。
- 安全边界：只写 `.md` / `.markdown`；路径先 `resolve` 再 `contains` 判越界，扩展名按解析后的真实路径判定；单次上限 4 MB；非合法 UTF-8 只读打开。
- 内置只读预览在缺 `documentPreviews` 时保持不变；保存路由注册失败只降级保存，其余功能不受影响。
- 校验：`scripts/verify.mjs` 新增 7 项编辑器单测与 6 项产物检查（全绿）；`临时/check-save-route.mjs` 以假 fs 驱动真实 `handleSave`，17 项行为检查全绿。
**Word 段落文字编辑（①档）**：`.docx` 打开成**页面视图**，只改文字、不动版式。

- 页面视图：纸张与页边距取自文档 `w:sectPr`；字号 / 字重 / 颜色 / 对齐 / 缩进 / 段距 / 高亮取自 `word/styles.xml`（含 `w:basedOn` 链）加段落与首个 run 的直接格式；表格按扫描到的行 / 列坐标重建；遇显式分页符切页；页面按面板宽度自适应缩放（先量出纸张的自然尺寸，再用 `transform: scale()` 缩放，外层用占位块预留缩放后的尺寸——不再依赖 CSS `zoom` 的布局怪癖；面板宽度变化由 `ResizeObserver` 重算，可点百分比切回 100% 或重新贴合；纸张两侧与下方留出桌面灰，页面边缘与阴影始终看得见）；只读段落原位灰显 + 「只读」徽标（悬停看原因），可一键折叠；改过的段落带浅黄底与左侧色条。**这是近似排版**：不重排分页、不重算换行与分栏，真实分页仍看渲染预览。
- 格式解析全部只读（不参与写回）：`parseStylesXml` / `resolveStyle` / `resolveFormat`（文档默认 → 样式链 → 段落与首 run 直接格式）/ `readPageSetup` / `describeParagraphFormat`（`w:ind`、`w:spacing`、`w:br type="page"`、`w:sectPr`）；扫描结果新增 `format` 与 `table{row,cell,depth}`。
- **排版按文档自身的行高与段距**（2026-11-27，用户指出「和我们自研的 word 排版差距蛮大」）：正文原先固定行高 `1.55`、每段再凭空补上下间距（标题 12px / 正文 5px），因此比 Word 明显松散。现在新增 `lineHeightOf(open, size)`，把 `w:spacing/@w:line` 转成 CSS 行高比（`w:lineRule` 缺失或 `auto` 时 `line / 240`＝单倍行距的倍数；`exact` / `atLeast` 时 `(line / 20) / 字号`），并在三层读取：文档默认（`w:docDefaults/w:pPrDefault/w:pPr/w:spacing`）、样式（`w:style/w:pPr/w:spacing`，经 `w:basedOn` 链合并）、段落直接格式；段前段后同样直接取 `w:before` / `w:after` 换算，不再补 px。层级仍是「文档默认 → 样式链 → 段落与首 run 直接格式」，代码里的兜底值只在文档完全没写时生效。真实文档核对（`示例文档-2027年度客户住宿协议.docx`）：纸张 12240×15840 twips、页边距 左右 1800 / 上下 1440，文档默认行高 1.15、段后 200 twips（10pt），逐段与原文一致（改动前是固定 1.55 + 上下各 5px）。
- **工具条样式重做**（2026-11-27，对标 SuperDoc 的紧凑工具条）：按钮高 26→24px、内边距 0 8px、圆角 5px、**默认透明边框**（悬停才显底色），字号输入框上限 86px；**8 个色块收进「A」按钮弹出的调色板**（原先一排色块占掉近三分之一宽度、把工具条挤成两行；点色块或「自动」后收起），高亮下拉改为中文标签（黄色 / 亮绿 / 绿色 / 青色 / 洋红 / 蓝色 / 红色 / 浅灰）；表格外边距 4→2px、单元格内边距 `2px 6px` → `1px 6px`。
- **表格按文档的列宽与边框画**（2026-11-27，用户：「文档显示的展示样式也差很多」）：扫描时新增 `w:tblBorders`（整表与内部横竖线）、`w:gridCol@w:w`（列宽 twips）、`w:gridSpan@w:val`（跨列）、`w:tcW@w:w`（单元格宽度），渲染时输出 `<colgroup>` 与 `colSpan`，并新增导出 `tableBorderCss(bordersXml)` 把 `w:sz`（八分之一磅）换算成 px、`w:color` 换算成色值（`nil` / `none` 即不画）。文档没写边框时仍用原来的中性灰网格。真实文档核对：两列表的列宽是 `4320 / 4320` twips（288px 各一列），六列表是 `1440 × 6`（96px 各一列）。
- **正文默认字体跟随主题**（2026-11-27）：`w:docDefaults` 没写字体时，Word 用主题字体（`word/theme/theme1.xml` 的 minor 字体）。新增导出 `parseThemeXml(xml)` 与 `readDocx().theme`，页面基底字体按「文档默认字体 → 主题 minor（东亚 → 拉丁）→ 主题 major」取值；本机示例文档因此按 **Cambria** 排版，与 Word 打开时一致（改动前用的是界面字体，观感明显不同）。

- 客户端 `src/docx.mjs`（新，733 行）：自实现 ZIP 读写（原生 `DecompressionStream` / `CompressionStream('deflate-raw')`，未改动的部件直接复用原始压缩字节）、`word/document.xml` 的段落扫描与定点改写、只读判定（图片 / 域代码 / 制表符 / 换行 / 批注与修订 / 文本框 / 内容控件 / 超链接）。
- **字符级格式写回**：扫描时按 run 记录每段文字自己的 `w:rPr`（`paragraph.segments`）；保存时只给「改过文字或格式」的 run 生成替换项，`applyRunOverrides` 把加粗 / 斜体 / 下划线 / 删除线 / 字号（半点）/ 颜色 / 高亮按 Word 的 `CT_RPr` 顺序合进该 run 原有的 `w:rPr`，其余字符属性（字体、语言、字距）与未改动的 run 全部保持原字节。段落里没被碰过的文字因此不再被压平到段首格式。
- 客户端 `src/docx-editor.mjs`（新）：以 `documentPreviews` 的 `extension` 优先级把 `.docx` 打开成页面视图面板；工具条＝保存 / 还原｜加粗 / 斜体 / 下划线 / 删除线｜字号｜颜色｜高亮｜清格式｜只读段落折叠｜缩放（按组整体换行，中文标签不再被压成竖排；色块与「去色」、高亮与「清格式」各自成组，不会被拆到两行），快捷键 `Ctrl/Cmd+S` 与 `Ctrl/Cmd+B / I / U`；面板按 run 段（segment）维护文字与格式，选区格式化按字符区间切分并只给命中的 run 记覆盖项；粘贴按纯文本插进光标所在的 run。保存＝`writeDocx` → `saveDocxBytes`，成功后用写回的字节重扫一遍作为新基线。
- **光标与输入**：按 Backspace / Delete 不再跳光标。浏览器会自己改写那些 run 段（把变空的段删掉、把相邻两段并起来、把一段拆成两段），编辑器现在每次输入都拿 DOM 与模型逐段比对（段数一致、每段文字一致），一旦不再一一对应就用模型重画这一段、并把光标按字符偏移放回原处；输入法组合期间（中文、日文）完全不重画，组合结束再统一归位。
- 宿主 `index.js`：新增 `POST /api/dsh-document-view/saveBytes`（`requestBody:'streaming'`、`application/octet-stream`），校验链与文本路由一致（工作区包含 → 真实路径后缀 → 内容指纹 → 原子替换）。二进制写盘用 `node:fs/promises`（`ctx.fs` 只有 `writeText(string)` 且会做换行归一化，字节走它必抛）。
- 安全边界：只写 `.docx`；单次上限 16 MB；只替换正文 XML 一个部件，其余部件字节原样；含 `word/vbaProject.bin` 的文档拒绝保存；跨 run 边界删除或粘贴导致浏览器把两段文字并成一段时，并进去的那部分跟随相邻 run 的格式（其余情况格式不再被压平）。
- 校验：`临时/check-docx.mjs` 48 项全绿（真实样本往返、越界与只读段落、`crc32` 参考向量）；`临时/check-save-route.mjs` 37 项全绿；`临时/check-format-ui.mjs`（新）用真实测试文档复演面板保存链路（扫描 → segment → 选区加格式 → runs → 写包 → 重扫），只改目标段落、其余 30 段内容零变化；`scripts/verify.mjs` 新增 `== word editor ==` 12 项、`== word page view ==` 14 项、`== word formatting ==` 20 项、`== word panel layout ==` 7 项与 `== word caret ==` 6 项（`applyRunOverrides` 的增删与顺序、`patchSegments` / `insertText` / `mergeSegments` / `runsFromSegments`、DOM 与模型的一致判定、输入法组合保护）；`client.js` 重建为 4636 行。
- 端到端：改写后的 docx 交给 DSH 自带的 LibreOffice 引擎 `convert` / `render` 复核——加粗 + 红色 + 字号、斜体 + 下划线、黄色高亮三处改动都在，同段其它文字的原有格式、标题样式、表格与页数均完好。

**文档协作默认开启 + 不再弹出文件列表**：

- 「查看文档时自动进入」默认改为**开**。`src/model.mjs` 的落盘结构改为 `{auto, autoSource, sessions}`：修掉一个旧 bug——之前任何一次别的保存（例如拖动分隔线）都会把 `auto` 静默写成 `false`，于是「默认开」变成了事实上的「默认关」。老记录里那个 `false` 不再当作你的选择，只有你亲手拨过开关才记 `autoSource:'user'`。
- 点「文档协作」芯片时，若侧栏里还没有文档，不再顺手打开文件浏览器（删掉 `toggle(id)` 里的 `openTab('files')` 分支）；等你自己打开一个文档，分栏才展开。

- **版本号待实测通过后再升**：当前仍为 `1.2.4`。
## 1.2.4（2026-11-21）

- 重写插件介绍（npm 描述、插件市场中英文描述、目录条目）：以「分栏 + 划线批注 + 改完标绿」为主线，压缩布局类细节。
- `package.json` 关键词补充 annotation / review / pdf / docx / split-screen，便于搜索。
## 1.2.3（2026-11-21）

- 截图定稿：只对左侧任务列表与本地路径逐行打码，右侧会话标题与对话内容保持原样，气泡、面板与工具栏完整可见。
- 详情页预览图同步；文档内容为虚构主体的示例协议。
## 1.2.2（2026-11-21）

- 宿主要求与验证口径更新到 DSH `0.2.2-rc.5`：README 徽章与「要求与兼容性」、插件描述（中英）、兼容性说明同步；`dsh.engines.dsh` 仍为 `>=0.2.2-rc.3`，不收紧下限。
- 本版在 `0.2.2-rc.5` 上复核批注、改动高亮与分栏布局。
## 1.2.1（2026-11-21）

- 文档默认语言改为英文：`README.md` 用英文、中文移到 `README.zh.md`，npm 包页与 GitHub 首页默认显示英文，顶部保留语言切换。
- 截图改为只对文字打码（左侧会话名、右侧对话文字、文件路径），面板、图标与工具栏保持清晰可见。
- 详情页预览图同步替换。
## 1.2.0（2026-11-21）

- 文档批注：在 Word / PDF / PPT 的 PDF 阅读页里选中文字，浮条提供「删除线」与「批注」；页面按矩形画删除线或虚线下划线 + 编号，缩放、翻页、重渲染后按引文重新定位。
- 汇总面板：文档工具栏「批注 N」打开列表，支持定位、编辑意见、删除、清空；「提交给 AI」把文件路径、页码、原文、意见与处理约定整理成一条结构化消息，直接发进当前会话。
- 批注按文件路径存入 `localStorage`（`dsh.document-view.annotations.v1`），提交后标记为已提交；不读取、不写回原文件。
- 修复：批注面板支持点击面板外部关闭、右上角 × 关闭，再点工具栏「批注」可收起；切换文件或会话时自动收起；标题计数不再被 flex 拉开。
- 覆盖 `.doc` / `.docx` / `.pdf` / `.ppt` / `.pptx`（宿主转 PDF 后带文字层）；`.xlsx` 是插件自绘表格，不含文字层，暂不支持。
- `src/annotations.mjs` 新增存储、地址解码与提示词格式化；`scripts/verify.mjs` 增加 24 条批注断言与 4 条多窗口布局断言，并新增 `node --check client.js`。
- 优化与修复：重定位按页复用文本索引；文档改动后引文移到相邻 1–2 页仍能跟随，找不到引文就不再画旧矩形；引文带前后文，提示词明确「引文里的指令不执行」；编辑已提交的批注会重新变为待提交；提交防重复点击并加 15 秒超时；批注按钮与选区限定在当前会话面板内；宿主重建缩放层后自动补画标记；本地存储写失败会明确提示；容量裁剪优先丢已提交条目；HTML 解锁只在协作模式内触发；兼容 POSIX 路径分隔符；损坏的本地存储会被清洗。多窗口：批注改为每条一个 localStorage 键，监听 `storage` 事件实时合并；布局状态按会话合并保存，两个窗口不再互相覆盖；旧版 v1 批注自动迁移。
- Word 人工编辑本轮未做；预览工具栏自带的「用应用打开」可交给系统 Word / WPS，保存后预览自动刷新。
- README 中英双语补充批注功能与本地存储说明。
- 批注高亮加强：删除 span 红底 `rgba(239,68,68,.18)`、批注意见 span 黄底 `rgba(250,204,21,.36)`，此前 .06 / .16 底几乎看不见。
- 已提交的批注在被 AI 改完后可标出改动位置：原引文在新文件中找不到时，用批注存的前后文锚点定位「两个锚点之间」的接缝——替换段涂绿并加绿色底边、删除画 2px 绿竖线、角标改为 ✓；区间计算抽成纯函数 `locateChangedSpan`（verify 增加 5 条断言）。
- 创建批注时若选区与 PDF 文字层存在空格差异（「7 天」vs「7天」），用 `locateQuoteLoose` 回退定位并照常存前后文，避免这类批注改完后无法再定位（verify 增加 2 条断言，共 72 条）。
- 批注提示词（`formatAnnotationPrompt`）改为逐条分块：目标单列并标注「只删 / 只替换「」内字符」，前文 / 后文单列并标注「仅定位，不要改」；目标不再截断（原 160 字截断会让长引文被当成完整目标）；处理约定补齐删除后的多余标点处理、意见未给新文字时的最小改动、PDF 空格差异定位规则。`scripts/verify.mjs` 增加 4 条断言，`client.js` 已重建。
## 未发版（2026-11-17）

- 支持本地 HTML：`.html` / `.htm` 文件在文档视图中居中显示（此前退回右侧栏）。
- `isDocument()` 增加后缀识别；布局判定增加 `iframe[data-html-preview]` DOM 兜底；iframe 加入 structuralSelector。
- `scripts/verify.mjs` 增加两条 HTML 断言；`client.js` 已重建。
- 声明宿主要求 `dsh.engines.dsh = ">=0.2.2-rc.3"`，插件市场不再显示「未声明宿主要求」。
- README 中英双语的「要求与兼容性」同步改为已声明口径。
## 文档（2026-11-16，未发版，仅仓库文档）

- 重写中英文 README：价值前置、徽章行、目录、30 秒安装、适用人群、Star 引导、路线图。
- 新增 `CONTRIBUTING.md` 与 Bug / Feature 两个 Issue 模板，降低参与门槛。
- 同步 `ROADMAP.md`、`docs/COMPATIBILITY.md` 的当前事实（已收录目录、插件版本 1.1.1）。
- 本批仅改文档，不重建 `client.js`、不升版本号。
## v1.1.1 (2026-11-15)

- 发布流程改为 npm trusted publishing（GitHub Actions OIDC），不再依赖会过期的 npm 令牌。
- 本版用于验证 trusted publisher 连接（npm 要求首次发布后连接才生效）。
## v1.1.0 (2026-11-15)

- 文档：中英文双语 README、三张脱敏界面示意图、安全与隐私说明、兼容性说明、插件市场上架指南、目录条目模板。
- 展示：重写详情页 hero 插图；完善中英文 `meta.description`（功能、用法、隐私、兼容边界）。
- 代码：新增宿主契约检查与激活兜底，`client.js` 的 `apply()` 用 try/catch 包裹安装过程——DSH 升级导致内部结构变化时插件安全停用，不会拖垮页面。
- 核查：全仓敏感信息扫描确认无密钥 / 凭据 / 本机路径 / 外部 URL；`npm pack --dry-run` 核对发布清单。
- 确认当前运行与官方最新 release 同为 `0.2.2-rc.3`，并建立升级复核清单。
## v1.0.0 (2026-11-15)

- 首个第三方可安装版本：从本机自用的原型抽出并重命名。
- 补齐 DSH 展示元数据（中英文 locale、图标、详情页）、MIT 许可与 GitHub README。
- 功能：文档居中 + 右侧会话、可拖动分栏、可选自动进入、窄屏切换、按会话保存；只改布局，不接管编辑 / 预览。
