# dsh-document-view 工作指引

- 这是可独立分发给第三方的 DSH bundle（不是本机 `file:` 私有插件）；包名 = 仓库名 = 插件 row id = `dsh-document-view`。
- 运行时只需 `index.js` / `client.js` / `cordis.patch.yml` / `locale/` / `icon.svg` / `docs/`；`src/` 是源码，`scripts/build.mjs` 把 `src/` 拼成自包含 `client.js`。
- 改 `src/` 后必须 `node scripts/build.mjs` 重建 `client.js`；不要手改 `client.js`。
- `client.js` 内联全部 CSS，不引用任何外部 `.css`；`dataset.pluginCss` 只是标记字符串，不是文件依赖。
- `dsh.client` 必须含 `platform: 'web'` **和 `inject` 服务声明**（DSH 0.3.0 起：客户端服务按声明注入，缺 `inject` = 拿到空服务上下文，Word/Markdown 编辑器静默失效，.docx 落回内置 PDF 渲染——v1.5.0 实测踩坑）。当前声明 `["@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-sidebar-documentpreview", "@deepseek-ai/dsh-api-session-controller"]`；不要加 `immediately`。
- 宿主要求写在 `package.json` 的 `dsh.engines.dsh`（当前 `>=0.3.0-rc.1 <0.5.0-0`，v1.6.0 起）。**写错或过窄会直接拒绝安装**，改动前先在本机实测；细则仍写进 README / `docs/COMPATIBILITY.md`。
- 展示元数据在 `locale/en.json` / `locale/zh.json`；详情页单图在 `docs/DETAIL*.md` → `screenshots/preview.png`（640×300、无文字层依赖）。
- `docs/screenshots/*.png` 是**打了码的真实界面截图**（左侧任务列表、右侧对话、会话标题、本机路径逐行模糊；文档用虚构主体的示例协议）；**绝不放入真实会话、文件名、账号、路径或个人数据**，上传前逐张核对。旧的手绘示意图留在 `docs/screenshots/archive/`。插件详情页单图仍用 `docs/DETAIL*.md` → `screenshots/preview.png`（640×300）。
- 公开仓库不得出现密钥、凭据、本机绝对路径、内网地址、私有仓库地址；发版前按 `docs/COMPATIBILITY.md` 的核查命令扫一遍。
- 版本与进展记在 `CHANGELOG.md` / `PROJECT.md`；`git tag vN` 才算正式发版。
- **发版必须同时更新本机（2026-12-28 用户定）**：发版不止推 npm/GitHub，还要把本机运行副本（`D:\DSH\home\profiles\desktop\node_modules\dsh-document-view`，实体拷贝或 `file:` 重链）升到同一版本，并**让 DSH 重启/刷新**使宿主重新读取 `package.json` 与客户端包。只换磁盘文件不重启，界面仍显示旧版本号（v1.6.0 踩坑：副本已是 1.6.0，但 DSH 进程 16:07 启动早于 17:55 发版，界面仍显示 1.5.1）。交付前核对三处一致：仓库 `package.json`、本机副本 `package.json`、界面显示的版本。
