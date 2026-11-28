# ROADMAP

## 已发布

- v1.1.1 npm trusted publishing（GitHub Actions OIDC），不再依赖会过期的 npm 令牌
- v1.1.0 双语文档、脱敏界面图、安全与兼容性说明、上架指南、宿主契约兜底
- v1.0.0 首个第三方可安装版本（文档居中 + 右侧会话、可拖动分栏、可选自动进入、窄屏切换、按会话保存）
- 已发布到 npm（当前 1.1.1）、已加 `dsh-plugin` topic、已有 v1.0.0 / v1.1.0 / v1.1.1 三个 tag 与 Release
- 已被 1024 Store / awesome 目录收录（PR #942 已合并）；Discussions 介绍帖已发布

## 计划中（按反馈排期）

- **SuperDoc 编辑器 + 许可证改 AGPL**（2026-11-26 代码已落盘，**待本机实测**）：本机装了 `superdoc` 时，`.docx` 默认视图交给 SuperDoc（像 Word 的工具条、真实排版保真），自带页面视图与内置渲染预览仍可一键切换；未安装则自动落回并给安装指引。插件改为 **AGPL-3.0-or-later**（1.2.4 及更早为 MIT），引擎 `@superdoc/docx-engine` 不随包分发（仅声明依赖、运行时从本机读取）。装法：profile 目录执行 `pnpm add superdoc` 后重启 DSH。**已修「装了仍显示没安装」**（只读路由漏写 `requestBody` → 无请求体的 GET 被兜底成空 400）、**已修「停在正在装载」**（引擎路由少了加载器自拼的 `dist-cdn/` 一层）、**已修「编辑区超出面板/底部横向拖动栏」**（`fit-width` 只缩放不改变版面宽度，改为按引擎滚动容器实算 `setZoom` + `ResizeObserver` 跟随面板宽度）、**已修「顶部工具栏是一条需要横向拖动的长条」**（`.superdoc-toolbar`/`.button-group` 都不换行，改为两级 `flex-wrap` + 覆盖 inline `minWidth`，并传 `responsiveTo:'container'` 按页签宽度测量）。随 **1.3.0** 发布。
- **Word 段落文字编辑（①档）**（2026-11-26 代码已落盘，**待本机实测**）：`.docx` 打开为**页面视图**（按文档自身纸张与样式表排版：字号 / 字重 / 颜色 / 对齐 / 缩进 / 段距 / 高亮 / 表格 / 分页符，并按面板宽度自适应缩放）；**文字与字符级格式都能改**（加粗 / 斜体 / 下划线 / 删除线 / 字号 / 颜色 / 高亮，写进该 run 自己的 `w:rPr`，混排不再被压平），其余部件字节原样写回；宿主路由 `/api/dsh-document-view/saveBytes`（octet-stream、上限 16 MB、拒绝带宏文档）；改写结果已用 DSH 自带 LibreOffice 引擎复核（新增的格式与原有版式都完好）。实测通过后随 **1.3.0** 发布。
- **文档协作默认开启**（2026-11-26 代码已落盘，**待本机实测**）：「查看文档时自动进入」默认改为开（顺手修掉旧 bug：别的保存动作会把 `auto` 静默写成 `false`）；点「文档协作」时若还没打开文档，不再弹出文件列表。随 **1.3.0** 发布。
- **Markdown 就地编辑**（2026-11-26 代码已落盘，**待本机实测**）：`.md` / `.markdown` 打开为编辑器页签，`Ctrl/Cmd+S` 写回磁盘；宿主路由 `/api/dsh-document-view/saveText`，工作区包含校验 + 内容指纹 + 版本游标 + 原子写，只写 Markdown、单次上限 4 MB。实测通过后随 **1.3.0** 发布。
- **v1 人机互写编辑**（2026-11-26 六家横评后定方向；**Markdown 与 Word（①档，含字符级格式）已实现**，见上两条；Excel 仍未动）：范围＝**Markdown / Word / Excel，不含 PPT**。路线＝自研编辑面 + 自建保存通道（宿主半部加一条 POST 前缀路由，走「工作区包含校验 + mtime 乐观锁 + 原子 rename」）；读字节用客户端 `workspaceFiles.readBytes` 零成本接入。横评与来源见 [资料/2026-11-26-Office编辑类插件横评.md](资料/2026-11-26-Office编辑类插件横评.md)，当前状态见 [PROJECT.md](PROJECT.md#当前状态)。动手前先实测 3 项（宿主半部能否注入 `webServer` / `documentPreviews` 对第三方是否开放 / `maxFileBytes` 降级）。
- **人工参与编辑**（2026-11-26 调研，路线未定）：A 外改 + 差异回读（零新依赖，推荐先做）→ B docx/xlsx 轻量内嵌编辑（需抢渲染权，写盘通道待核实）→ C 内嵌 dsh-univer-office（169 MB、授权待核实，不划算）。调研依据与两项待核实见 [PROJECT.md](PROJECT.md#当前状态)。
- 跟进 dsh-market 数据源目录 PR 的人工审核结果
- 视反馈补充更多社区目录条目与 showcase 示例
- DSH 新版本发布后按 [升级复核清单](docs/COMPATIBILITY.md#升级复核清单) 重验
- 视反馈补充更多 locale 与布局预设
- 持续完善中英文 README 与示意图，降低第一次使用的门槛

> 版本记录见 [CHANGELOG.md](CHANGELOG.md)；`git tag vN` 才算正式发版。
