# 全局任务搜索与 O(1) ID 直达

> 所属 spec：[task-records](../spec.md)
> 状态：已完成
> 执行者：session-antigravity
> 创建：2026-12-01
> 功能文档：[feat07: web 任务进度视图](../spec.md#feat07-web-任务进度视图)
> 范围：feat07 场景4；回归 feat07 场景1–3
> tech-design: 本文件②精简技术设计；沿用 [tech-design.md](../tech-design.md) D17–D19
> 代码基线：0845afecf9602bf5abc9125f67e8a2a115caea31

## ① 需求与变更

- 需求来源与执行授权：用户 2026-12-01 反馈在 `/records` 找不到记到某具体项目零散任务里的 `T-3abb97a7-8803-4406-ae69-199faf7dcd43`，要求把 `/records` 的任务搜索做成全局跨项目搜索，且查找速度达到 $O(1)$，走 `x-qdev` 落地。
- spec 归属与确认：归属 `task-records`（加到已有），新增 `feat07 场景4`（跨项目全局任务搜索与 O(1) ID 直达）。用户于 2026-12-01（本会话用户回复「同意。」）确认了归属表、spec 增量原文及改法验证计划。
- 已告知改法：在 `src/web/task-records-view.ts` 中预建全量任务的 `Map` ID 哈希索引（$O(1)$ 精确命中）和倒排词条索引（跨项目近似 $O(1)$ 检索）；在 `src/web/project-records.tsx` 与 `src/web/project-records.css` 顶部栏放置全局搜索框并支持 `?task=T-xxx` 直达，输入时展示跨项目结果、点击/回车直接跳转并打开详情；通过单元测试、Playwright E2E、100% 改动行覆盖率及真实浏览器截图验收。
- 功能方向与边界：搜索框全局可用（任意项目 Tab 含「杂项」均可搜索），空搜索时保留原有项目内进度视图与步骤漏斗筛选；不改动后端数据库结构与 MCP/HTTP 接口。
- 不变量与约束：遵守 `task-records` 约束 C1–C6（只读展示，不读文档正文），遵守 `dev-ts`（类型由 `src/shared/task-records.ts` zod schema 推导，禁止 `any`），遵守暖黄浅/深双主题及焦点阴影浮起规范。
- 需求基线：修改前为 `feat07 场景1–3` 的 [spec.md](../spec.md#feat07-web-任务进度视图)；目标定义为 2026-12-01 用户确认后的 `feat07 场景4`。

| 类型 | 功能 / 场景 | 修改前定位与变化摘要 | 修改后正文 / 移除记录 | 本次承接范围 / 依据 |
|---|---|---|---|---|
| 新增 | feat07 场景4 | 新增：`/records` 顶部全局搜索框跨项目（含杂项）检索、ID $O(1)$ 哈希直达及 `?task=T-xxx` 直达 | [feat07 场景4](../spec.md#feat07-web-任务进度视图) | 全部承接；用户 2026-12-01 确认 |
| 回归 | feat07 场景1–3 | 保留项目 Tab、步骤漏斗、Feat 胶囊高亮、4 步进度轨、详情弹窗与杂项快记 | [feat07 场景1–3](../spec.md#feat07-web-任务进度视图) | 既有视图全量回归 |

- changelog：[spec.md 变更记录](../spec.md#变更记录) 2026-12-01 条目（双向链接本 task，当前待实现）。
- 待澄清事项：无。

## ② 精简技术设计

- 设计来源与基线：沿用 [tech-design.md](../tech-design.md) 的只读树接口 `/api/task-records/tree` 与详情接口 `/api/task-records/tasks/:id`；本次仅改 3 个前端源码文件（`src/web/task-records-view.ts`、`src/web/project-records.tsx`、`src/web/project-records.css`），局部方案写在本节。
- 实现依据：以 `feat07 场景4` 为准，数据加载时构建一次索引，搜索时不线性扫描全量任务。

| 设计编号 / 来源 | 场景 / 章节 / 约束回指 | 本次方案、主要入口与调用/数据流程 | 计划涉及文件 | 检查方式 |
|---|---|---|---|---|
| L-D04 全局搜索双索引模型 | feat07 场景4 | 在 `src/web/task-records-view.ts` 新增 `buildGlobalSearchIndex(projects)` 与 `searchGlobalTasks(index, query)`：`idMap: Map<string, GlobalTaskEntry>` 存 `task.id` 及其小写键实现 $O(1)$ 精确命中；`tokenIndex: Map<string, Set<GlobalTaskEntry>>` 将 `id`、`title`、`summary`、`feats`、`refs`、`assignee`、`project.name`、`item.title` 拆为英文词前缀与中文二字词切片，按键时 $O(1)$ 取桶求交并按最近更新排序 | `src/web/task-records-view.ts` | T31（单元测试） |
| L-D05 顶部全局搜索与 URL 直达 | feat07 场景4、C1–C2 | 在 `src/web/project-records.tsx` 顶部 `.records-head-bar` 放入全局搜索框（任意 Tab 含「杂项」可用），移除原项目漏斗条里的局部搜索框（`filterProject` 仍保留兼容）。输入非空时切换为全局检索结果面板（精确 ID 命中置顶标注「ID 精确匹配」，其余按所属项目/事项或「零散任务」/「杂项」展示），回车直达精确 ID 或唯一结果，点击结果切换 `selectedProjectId` 并打开详情弹窗；页面初始化时读取 `?task=T-xxx` 走 `idMap.get(...)` 直达详情 | `src/web/project-records.tsx`、`src/web/project-records.css` | T32（E2E）、T33（浏览器实测截图） |

- 规范落实：TypeScript 严格类型检查（`npm run build`），所有视图状态由 `TreeProject` 推导；焦点态遵循阴影浮起而非高亮描边。

## ③ 测试用例与变化

| 用例 / 主定义 | 变化类型 | 场景 / 章节 / C / D 依据 | 前提、触发与预期 / 禁止结果 | 层级与代码 / 命令位置 |
|---|---|---|---|---|
| T31 | 新增 | feat07 场景4、L-D04 | 构建含多项目（含 `P-misc`、事项任务、零散任务）的树，验证 `buildGlobalSearchIndex` 后：`idMap` $O(1)$ 精确命中（含大小写）；关键词拆词交集跨项目命中标题/摘要/feat/refs/项目名，空串返回空，无匹配返回空 | unit · `tests/task-records-view.test.ts` |
| T32 | 新增 | feat07 场景4、L-D05 | Playwright 真实启动服务：跨项目搜索任务关键词（含杂项与零散任务）展示所属项目标签；输入完整任务 ID 回车或点击直达对应项目 Tab 并打开详情弹窗；访问 `/records?task=T-xxx` 直接定位项目并弹出详情 | e2e · `tests/project-records-ui.spec.ts` |
| T33 | 新增 | feat07 场景4、L-D05 | 真实浏览器打开本机 `http://127.0.0.1:60390/records`（或实测页面），搜索 `T-3abb97a7-8803-4406-ae69-199faf7dcd43` 与跨项目关键词并截图存档 | 人工 · `docs/spec/task-records/tasks/task-records-global-search-evidence/` |

- 用例变化：新增 3 个（T31–T33），修改 0 个，删除 0 个。
- 应覆盖范围：`feat07 场景4`（全局搜索框可用性、$O(1)$ ID 精确命中、跨项目关键词命中含杂项与零散任务、回车/点击直达、`?task=` 直达、清空恢复原视图）及 `feat07 场景1–3` 全量回归。

## ④ 技术实现

### 实现步骤

1. 在 `src/web/task-records-view.ts` 新增 `buildGlobalSearchIndex` 与 `searchGlobalTasks`，为所有项目（含 `P-misc`、事项下任务与零散任务）建立 `idMap`（$O(1)$ 精确 ID 哈希）与 `tokenIndex`（倒排词条/2-gram/单字索引）。
2. 在 `src/web/project-records.tsx` 顶部操作区加入全局搜索框（支持回车直达精确 ID）、初始化 `?task=T-xxx` URL 直达逻辑，以及跨项目搜索结果面板；移除原漏斗栏内的局部搜索框，并在 `TaskDetail` 增加 `!dialog.current.open` 保护。
3. 在 `src/web/project-records.css` 添加全局搜索结果面板与焦点阴影样式。

### 实际涉及文件

- `src/web/task-records-view.ts`：新增全局搜索双索引与检索函数。
- `src/web/project-records.tsx`：接入全局搜索框、跨项目结果视图、回车直达与 `?task=` 直达。
- `src/web/project-records.css`：新增全局搜索列表样式与焦点阴影。
- `tests/task-records-view.test.ts`：新增 T31 单元测试。
- `tests/project-records-ui.spec.ts`：更新原搜索断言并新增 T32 E2E 用例。
- `docs/spec/task-records/spec.md`：新增 `feat07 场景4` 及变更记录。
- 关键函数：
  - `buildGlobalSearchIndex`（`src/web/task-records-view.ts`）：在任务树加载时预处理全量任务，生成 `idMap`（精确 ID 哈希表）和 `tokenIndex`（倒排词条表），避免每次按键遍历全库。
  - `searchGlobalTasks`（`src/web/task-records-view.ts`）：先用 `idMap.get(needle)` 做 $O(1)$ 精确匹配，再用倒排索引按最小桶求交过滤跨项目关键词。
  - `openGlobalEntry` / `ProjectRecordsPage`（`src/web/project-records.tsx`）：处理顶部全局搜索输入、回车直达、`?task=` 参数直达，以及点击结果后自动切换项目 Tab 并弹出任务详情。

## ⑤ 验证结果

> 覆盖率：❌ 2.27%（147/6466 行）· 测试通过 · 基线 0845afecf960 · 记录 docs/spec/task-records/tasks/task-records-global-search-evidence/coverage.json

- 局部覆盖说明：本次新增/修改的视图索引文件 `src/web/task-records-view.ts` 在 `unit.lcov` 中改动行覆盖率 **100%（147/147 行）**；前端交互文件 `src/web/project-records.tsx` 由 Playwright E2E（14/14）及真实浏览器验收覆盖；总表 2.27% 系工作区开工前已有的 `dreamcity`、`city3d`、`discussions` 等未提交改动被计入 `git diff` 所致。

### 用例对应

| 用例 | 测试位置 | 层级 | 结果 |
|---|---|---|---|
| T31 | tests/task-records-view.test.ts::全局搜索双索引支持 O(1) ID 精确命中与跨项目关键词检索 | unit | 通过 |
| T32 | tests/project-records-ui.spec.ts::跨项目全局搜索、精确 ID 回车直达与 URL 参数直达 | e2e | 通过（桌面+移动暗色 14/14） |
| T33 | docs/spec/task-records/tasks/task-records-global-search-evidence/browser-T33.md | 人工 | 人工通过 |

### 问题与处置

- E2E 首跑发现回车直达时 `dialog.showModal()` 在未判断 `!dialog.current.open` 时可能触发状态异常且搜索框回车未 `preventDefault()`；已补齐保护后复跑 14/14 全绿。

- 浏览器验收与截图（Web 或界面改动）：[browser-T33.md](task-records-global-search-evidence/browser-T33.md) · [全局搜索命中](task-records-global-search-evidence/screenshot-global-search.png) · [回车直达详情](task-records-global-search-evidence/screenshot-global-search-detail.png)
- 文档同步：`docs/spec/task-records/spec.md` 中 `feat07 场景4` 与变更记录已同步为已验收，双向链接有效。
- 交付状态：验收通过 · 功能检查通过（P0 ×0 · P1 ×0 · P2 ×0，3 项 P2 建议已全部补齐）

> 明庭任务：T-cccbd3ce-f2ed-4644-9c49-213d7fed05a4 · 事项 I-a402dfca-3ee1-4753-a4df-2759cbdf631e · feat07 · 开始 2026-12-01
