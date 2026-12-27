# 兼容性与安全说明

## 当前验证基线

| 项目 | 值 | 依据 |
| --- | --- | --- |
| 运行中的 DSH | `0.4.0-rc.1` | `dsh -V` 与本机安装包 |
| 插件版本 | `1.6.0` | `package.json` |
| Node.js | >= 20（仅构建时） | `engines.node` |
| 宿主要求 | `>=0.3.0-rc.1 <0.5.0-0` | `dsh.engines.dsh` |

**0.4.0 复核（2026-12-27，v1.6.0）**：宿主升到 `0.4.0-rc.1` 后本插件无需改代码即可加载——`plugin_manager` 显示本插件 `fiberPhase: active`，`documentPreviews.register` 与 `slots.register` 都在同一会话内生效。0.4.0 让 `ctx.on` 的事件选项变为必填，本插件只用 `ctx.inject` / `ctx.effect` / `scoped.slots.*`，不受影响；宿主要求同步放宽为 `>=0.3.0-rc.1 <0.5.0-0`。Word 页面另跟进宿主主题（暗色纸面），读的是主题 token `--dsw-alias-bg-base` 等，token 一个都读不到时退回 `prefers-color-scheme`。

本插件就是在上述版本上开发并实际运行的，因此**与当前安装版本兼容**。DSH 内置插件清单里 `ui-sidebar-right`、`ui-sidebar-documentpreview`、`office-kit`、`ui-conversation` 等条目均存在，与本插件依赖的宿主能力一致。HTML 预览依赖宿主 `iframe[data-html-preview]` 标记（当前版本存在）；布局通过地址后缀与 DOM 双重判定，任一命中即生效。批注依赖宿主 PDF 预览的文字层（`data-pdf-page` / `data-pdf-text` / `data-document-zoom-surface`），文字层缺失时批注静默不生效，阅读与布局不受影响。

> 无法承诺「未来所有 DSH 版本都兼容」——插件依赖宿主内部 DOM 与 slot 名称，这些不属于公开稳定 API。下面说明失效时的行为与复核方法。

## 依赖的宿主契约

**Client 服务（通过 `ctx.inject` 注入）**

- `slots` — `inject()` / `register()`，注册槽位：
  - `conversation.session.header.actions`
  - `sidebar.right.tab.document.actions`
- `sidebarRight` — `mounted`（`getSnapshot` / `subscribe`）、`openTabs`（`getSnapshot` / `subscribe`）、`isExpanded()`、`active()`
- `sessions`（提交批注时按需读取，不参与激活检查）— `list.getSnapshot().byId`、`scope(sessionId).get('conversation').send(text)`

**0.3.0 起的服务声明（v1.5.0 踩坑记录）**

DSH 0.3.0 的客户端模块系统改为**按声明注入**：宿主启动时从每个插件 `package.json` 的 `dsh.client.inject` 读取服务包列表，只为插件装配声明的服务。未声明时插件拿到**空服务上下文**——`ctx.inject(['slots', 'documentPreviews'], …)` 的回调收到的 scope 里两个服务都是 `undefined`，本插件的守卫会静默返回，Word/Markdown 编辑器不注册，`.docx` 落回宿主内置 office 渲染（DOCX→PDF，表现为「打开 Word 是 PDF 展示模式」）。v1.5.0 起声明：

```json
"client": {
  "platform": "web",
  "inject": [
    "@deepseek-ai/dsh-client-ui-slots",
    "@deepseek-ai/dsh-client-ui-sidebar-documentpreview",
    "@deepseek-ai/dsh-api-session-controller"
  ]
}
```

三行分别提供 `slots`、`documentPreviews`（由 `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 的模块 `ctx.reflect.provide('documentPreviews', …)` 提供）、`sessions`。0.2.x 宿主不读 `inject` 字段（服务全量注入），声明不影响旧行为。

**Host 服务（`index.js`，通过 `ctx.inject` 注入）**

- `connection` — `fetch.register({ path, methods, requestBody, fetch })`，注册两条精确路由：`POST /api/dsh-document-view/saveText`（JSON 文本）与 `POST /api/dsh-document-view/saveBytes`（`application/octet-stream` 原始字节，`requestBody:'streaming'`）。路径必须在 `/api` 下、段字符集为 `[A-Za-z0-9_$.-]+`；同名路由已存在时注册会抛错，插件捕获后降级（保存不可用，其余功能不受影响）。命中该路由的请求在进入 handler 前已完成同源准入，且只有 `owner` 主体可达，因此插件不自建凭据。另有本插件自己的静态资源只读路由（Markdown 编辑器用的 `/api/dsh-document-view/milkdown/*`）——**每条都是精确路径**（`fetch.register` 不做前缀匹配），**且必须声明 `requestBody:'buffered'`**：省略该字段时载体按 `streaming` 处理，无请求体的 GET/HEAD 会在构造 WHATWG `Request` 时抛错并被兜底成空 **400**。缓存策略 `Cache-Control: public, max-age=31536000, immutable`，流式返回并带 `content-length`，HEAD 无 body，非 GET/HEAD 返回 405，dispose 时逐条注销。
- `fs` — `resolve()`（内部 realpath）、`contains()`（工作区包含判定）、`stat()`（返回 `version` 游标）、`readBytes()`、`writeText(target, text, { kind:'replaceIfVersion', version }, signal, policy)`（文本路由用）、`processPath()`（取解析后的真实宿主路径）。**二进制（Word）不走 `fs`**：它只有 `writeText(string)`，且返回前会做换行归一化，传字节会抛错——宿主半部改用 `node:fs/promises` 写（同目录 `.tmp` + `rename` 原子替换、保留原权限），冲突检测仍用内容指纹。
- `sandboxPolicy` — `resolve({ session })` 取 `workspaceRoot`，并把同一份策略传给 `writeText`。
- `sessions` — `get(sessionId)` 取会话与 `header.cwd`。

写盘沿用宿主的原子写（同目录临时文件 + rename），版本不符时宿主抛 `FS_STALE_VERSION`，插件转成 409 冲突返回。

**客户端编辑器**

- `documentPreviews` — `register({ id, extensions, priority:'extension', loading:'bytes-complete', ... })`，注册三个实现：Markdown（`md` / `markdown`）、Word 自带页面视图（`docx`，以上两者盖过内置只读 / 渲染预览）与内置渲染预览。页签工具栏的视图切换器可随时在它们与内置视图之间切换。**该服务缺失时：只读预览照旧，不显示编辑器，其余功能不受影响。**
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

写在 `package.json` 的 `dsh.engines.dsh`，当前为 `>=0.3.0-rc.1 <0.4.0-0`；本版在 `0.3.0-rc.1` 上完整复核（含 `dsh.client.inject` 服务声明契约）。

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
13. 更新本文件与 `locale/*.json` 的验证版本，发新版。

## 许可与第三方组件

- **本插件**为 **MIT**（1.3.0–1.3.1 曾为 AGPL-3.0-or-later 以配合已移除的 SuperDoc），全文见 `LICENSE`，第三方组件说明见 `NOTICE.md`。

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
