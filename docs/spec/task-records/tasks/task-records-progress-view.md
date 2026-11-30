# 任务记录网页进度视图优化

> 所属 spec：[task-records](../spec.md)
> 状态：已完成
> 执行者：session-antigravity
> 创建：2026-11-30
> 功能文档：[feat07: web 任务进度视图](../spec.md#feat07-web-任务进度视图)
> 范围：feat07 场景1–3；回归 feat06 场景1–2、C1–C6
> tech-design: 本文件②精简技术设计；沿用 [tech-design.md](../tech-design.md) D17–D19
> 代码基线：76401503774960630615511de0a2f8d5da30ef00

## ① 需求与变更

- 需求来源与执行授权：用户 2026-11-30 反馈新版 `/records` 折叠树可视化差、看不清共几步以及哪个 feat/任务到哪一步；经展示优化示意并确认方案后，要求走 `x-qdev` 落地。
- spec 归属与确认：归属 `task-records`（加到已有），修改 `feat07 场景1`、`feat07 场景2`，新增 `feat07 场景3`。用户于 2026-11-30 15:06（本会话用户回复「同意」）确认了归属表、spec 增量原文及改法验证计划。
- 已告知改法：不改动后端接口与存储，仅在前端新增纯视图模型 `src/web/task-records-view.ts` 并重构 `src/web/project-records.tsx` 与 `src/web/project-records.css`，修复冷启动 `/api/bootstrap` 并发竞态报错；通过单元测试、Playwright 桌面/移动暗色端到端回归、100% 改动行覆盖率及真实浏览器截图验收。
- 功能方向与边界：以「顶部项目 Tab + 步骤漏斗栏 + 事项 Feat 状态胶囊 + 单行 4 步进度轨 + 丰富详情弹窗」直观表达进度；保留「添加项目」「补扫」及「杂项」快记流，不改后端 MCP/Browser API 与数据表。
- 不变量与约束：遵守 `task-records` 约束 C1（只读展示与记录，不碰执行任务表）、C2（只显示摘要、指标和文档相对路径，不读正文）、C6（地址规整与凭据保护）；遵守用户视觉规范（暖黄浅/深双主题、焦点/激活态用阴影浮起而非高亮描边）。
- 需求基线：修改前为 `codex/task-records-phase-two@7640150` 的 [spec.md](../spec.md#feat07-web-任务进度视图)；目标定义为 2026-11-30 用户确认后的 `feat07 场景1–3`。

| 类型 | 功能 / 场景 | 修改前定位与变化摘要 | 修改后正文 / 移除记录 | 本次承接范围 / 依据 |
|---|---|---|---|---|
| 修改 | feat07 场景1 | `7640150:docs/spec/task-records/spec.md` 原为默认折叠的项目树；改为先建会话再拉数据、顶部项目 Tab 默认选中活跃项目 | [feat07 场景1](../spec.md#feat07-web-任务进度视图) | 全部承接；用户 2026-11-30 确认 |
| 修改 | feat07 场景2 | `7640150:docs/spec/task-records/spec.md` 原为铺开摘要的单列树；改为步骤漏斗、按真实状态着色的 Feat 胶囊、单行 4 步进度轨、默认收起搁置与完整详情弹窗 | [feat07 场景2](../spec.md#feat07-web-任务进度视图) | 全部承接；用户 2026-11-30 确认 |
| 新增 | feat07 场景3 | 新增：步骤漏斗筛选、关键词搜索、搁置开关、点击 Feat 胶囊高亮对应任务行 | [feat07 场景3](../spec.md#feat07-web-任务进度视图) | 全部承接；用户 2026-11-30 确认 |
| 回归 | feat06 场景1–2 | 沿用现有网页「添加项目」「补扫」与目录选择器流程 | [feat06](../spec.md#feat06-历史导入) | 既有导入/补扫流程全量回归 |

- changelog：[spec.md 变更记录](../spec.md#变更记录) 2026-11-30 条目（双向链接本 task，当前待实现）。
- 待澄清事项：无。

## ② 精简技术设计

- 设计来源与基线：沿用 [tech-design.md](../tech-design.md) 的只读树接口 `/api/task-records/tree`、任务详情接口 `/api/task-records/tasks/:id` 和导入接口 `/api/task-records/import`（D17–D19）；本次仅改 3 个前端源码文件，局部方案写在本节。
- 实现依据：以用户 2026-11-30 确认的视觉示意与 spec 增量为准，遵循 `dev-ts`（类型完全从 `src/shared/task-records.ts` 的 zod schema 推导，禁止手写重复接口或 `any`）。

| 设计编号 / 来源 | 场景 / 章节 / 约束回指 | 本次方案、主要入口与调用/数据流程 | 计划涉及文件 | 检查方式 |
|---|---|---|---|---|
| L-D01 冷启动串行初始化 | feat07 场景1 | `ProjectRecordsPage` 挂载时先 `await readApi("/api/bootstrap", bootstrapSchema)` 建立本机会话 cookie 与 CSRF，再 `await load()` 请求 `/api/task-records/tree`，消除冷启动并发竞态报错；导入/补扫继续携带 CSRF | `src/web/project-records.tsx` | T25（冷启动直访 `/records` 无报错） |
| L-D02 纯前端进度视图模型 | feat07 场景1–3 | 新建 `src/web/task-records-view.ts`：定义 4 步进度轨映射（`待开始=0 / 已接单|进行中=1 / 待验收=2 / 已验收|已完成=3 / 搁置=-1`）、默认项目选择、步骤漏斗计数、Feat 状态聚合（`active > review > done > todo > shelved > uncovered`）、事项活跃度排序与准确状态标签（有未开始 Feat 时显示 `X/Y feat 已验收` 而非 `全部已验收`）、搜索/步骤/搁置过滤与中文事件类型映射 | `src/web/task-records-view.ts` | T26（单元测试覆盖全部状态与边界） |
| L-D03 进度视图与详情交互 | feat07 场景1–3、feat06 场景1–2、C1–C2 | 重构 `src/web/project-records.tsx` 与 `src/web/project-records.css`：顶部横向项目 Tab（`P-misc` 固定末尾）、概览卡 + 可点击步骤漏斗 + 搜索 + 搁置开关、事项卡（可展开头部 + 可点击高亮任务的 Feat 胶囊 + 单行 4 步轨任务行 + 折起搁置条）、项目直属「零散任务」分组、杂项快记流水流、详情弹窗（4 步大进度条、完整摘要、导入标记、metrics、验收信息、fixed_by、GitHub 链接、中文化时间线）；暖黄浅/深双主题，焦点/激活态采用阴影浮起 | `src/web/project-records.tsx`、`src/web/project-records.css` | T25、T27、T28、T29、浏览器实测截图 |

- 规范落实：遵循 `dev-ts`（zod 唯一真源、无 `any`、`tsc --noEmit` 零错误）、前端组件统一样式与浅/深双主题、`x-qdev` 100% 改动行覆盖率。

## ③ 测试用例与变化

| 用例 / 主定义 | 变化类型 | 场景 / 章节 / C / D 依据 | 前提、触发与预期 / 禁止结果 | 层级与代码 / 命令位置 |
|---|---|---|---|---|
| T25 | 新增 | feat07 场景1、L-D01 | 新建干净浏览器上下文直接访问 `/records`（未先访问首页）；验证 `/api/bootstrap` 先于 `/api/task-records/tree` 完成、无会话错误提示、自动选中活跃项目并展示进度概览 | e2e；`tests/project-records-ui.spec.ts::冷启动直接打开任务记录无会话报错` |
| T26 | 新增 | feat07 场景1–3、L-D02 | 构造含多项目、全状态任务、多期次、部分未覆盖 Feat、归档事项、直属任务与杂项快记的数据；验证默认项目选择、步骤漏斗计数、Feat 状态聚合优先级、事项真实徽标（存在未覆盖 Feat 不误报全部已验收）、筛选搜索与中文事件标签 | unit；`tests/task-records-view.test.ts` |
| T27 | 修改（原 T23） | feat07 场景1–2、C1–C2、L-D03 | 通过普通 MCP 登记多项目、事项、归档、活跃/已验收/搁置/导入/直属任务和杂项快记；验证侧栏入口、项目 Tab、杂项末尾与倒序快记、Feat 进度胶囊、归档默认收起、详情弹窗（4 步条、metrics、验收、导入标、GitHub 链接、中文时间线）与只读请求链路 | e2e；`tests/project-records-ui.spec.ts::普通 MCP 记录在进度视图中展示` |
| T28 | 新增 | feat07 场景3、L-D03 | 在多事项多状态项目下点击步骤漏斗（待验收/进行中/已搁置）、输入搜索词、切换「收起已搁置」、点击事项 Feat 胶囊高亮/取消高亮匹配任务、展开已收起的搁置任务；验证列表与高亮状态实时准确，窄屏无横向滚动条 | e2e；`tests/project-records-ui.spec.ts::步骤漏斗筛选、搜索与 Feat 联动高亮` |
| T29 | 修改（原 T24） | feat06 场景1–2、C2、C6 | 验证网页「添加项目」「补扫」、目录选择取消/失败、项目不匹配报错、空记录与读取失败反馈在新 Tab 布局下保持一致且不修改源文档 | e2e；`tests/project-records-ui.spec.ts::添加项目与补扫反馈`、`tests/project-records-ui.spec.ts::任务树读取失败时反馈错误`、`tests/project-records-ui.spec.ts::真实目录导入和补扫` |
| T30 | 新增 | feat07 场景1–3 | 真实浏览器打开构建后的 `/records`（含真实项目数据），按浅色桌面与窄屏逐项核对视觉层级、项目 Tab、步骤漏斗、Feat 胶囊高亮、4 步进度轨、详情弹窗与杂项快记并留存截图 | 人工；`docs/spec/task-records/tasks/task-records-progress-view-evidence/browser-T30.md` |

- 用例变化：新增 4 项（T25、T26、T28、T30），修改 2 项（T27 承接原 T23、T29 承接原 T24），删除 0 项。
- 删除用例依据与替代验证：原旧树状手风琴 DOM 断言（`.records-tree > details`、`feat01 · 已覆盖` 纯文本）随 feat07 场景1–2 升级为进度视图，在 T27/T28/T29 中以新进度视图断言完整替代。
- 应覆盖范围：`feat07 场景1`（T25、T26、T27）、`feat07 场景2`（T26、T27、T30）、`feat07 场景3`（T26、T28、T30）、`feat06 场景1–2` 回归（T29）、`C1–C6`（T27、T29 及既有后端全量测试）。

## ④ 技术实现

### 实现步骤

1. 新建 `src/web/task-records-view.ts`（对应 L-D02）：所有类型从 `src/shared/task-records.ts` 的 zod schema 推导，实现 4 步进度映射、状态分桶、默认项目选择、Feat 状态聚合、事项活跃度排序与真实徽标、项目筛选与中文事件映射。
2. 重构 `src/web/project-records.tsx`（对应 L-D01、L-D03）：将 `/api/bootstrap` 与 `/api/task-records/tree` 改为串行加载以消除冷启动会话报错；以顶部项目 Tab、概览卡 + 步骤漏斗栏、事项进度卡（可点击高亮对应任务的 Feat 胶囊 + 单行 4 步进度轨 + 可展开搁置折起条）、零散任务分组、杂项快记流水与增强详情弹窗替换原折叠树。
3. 重写 `src/web/project-records.css`（对应 L-D03）：提供明庭暖黄浅色与独立暗色双主题 token、阴影浮起焦点/激活态、暖黄自定义复选框、防全局 `.empty` 冲突的 `step-empty / step-passed / step-current` 类名及 700px 窄屏适配。
4. 编写 `tests/task-records-view.test.ts` 并更新 `tests/project-records-ui.spec.ts`，与计划范围完全一致，未改后端接口与存储。

### 实际涉及文件

- `src/web/task-records-view.ts`：新增纯前端任务进度视图模型与筛选计算模块。
- `src/web/project-records.tsx`：重构 `/records` 页面为进度视图，修复冷启动串行初始化并补齐详情弹窗字段。
- `src/web/project-records.css`：新增浅/深双主题样式、步骤漏斗、Feat 状态胶囊、4 步进度轨与响应式布局。
- `tests/task-records-view.test.ts`：新增视图模型单元测试（4 组用例）。
- `tests/project-records-ui.spec.ts`：新增冷启动、步骤漏斗与 Feat 联动高亮用例，并更新真实 MCP 与目录导入/补扫 E2E 断言。
- `docs/spec/task-records/spec.md`：更新 `feat07` 场景1–3 与变更记录。
- 关键函数：
  - `selectDefaultProjectId`（`src/web/task-records-view.ts`）：按活跃任务优先选出首屏默认展示的项目，避免打开页面看到一片折叠。
  - `featProgress` / `itemMeta`（`src/web/task-records-view.ts`）：按关联任务真实状态推导每个 Feat 的完成度，并在存在未覆盖 Feat 时显示「X/Y feat 已验收」而非误报「全部已验收」。
  - `filterProject`（`src/web/task-records-view.ts`）：统一处理步骤漏斗、关键词搜索、搁置折叠和归档分组，输出有序可见列表。
  - `Stepper` / `ItemCard` / `TaskDetail` / `ProjectRecordsPage`（`src/web/project-records.tsx`）：渲染 4 步进度轨、事项 Feat 联动高亮、详情弹窗（含指标、验收、关联修复与中文时间线）以及先建会话再拉数据的页面主控。

## ⑤ 验证结果

> 覆盖率：✅ 100%（263/263 行）· 测试通过 · 基线 764015037749 · 记录 docs/spec/task-records/tasks/task-records-progress-view-evidence/coverage.json

### 用例对应

| 用例 | 测试位置 | 层级 | 结果 |
|---|---|---|---|
| T25 | tests/project-records-ui.spec.ts::冷启动直接打开任务记录无会话报错 | e2e | 通过 |
| T26 | tests/task-records-view.test.ts::步骤序号、tests/task-records-view.test.ts::默认项目选择与 Tab 徽标符合活跃度规则、tests/task-records-view.test.ts::Feat 状态聚合与事项真实进度徽标准确、tests/task-records-view.test.ts::项目过滤 | unit | 通过 |
| T27 | tests/project-records-ui.spec.ts::普通 MCP 记录在进度视图中展示 | e2e | 通过 |
| T28 | tests/project-records-ui.spec.ts::步骤漏斗筛选 | e2e | 通过 |
| T29 | tests/project-records-ui.spec.ts::添加项目与补扫反馈、tests/project-records-ui.spec.ts::任务树读取失败时反馈错误、tests/project-records-ui.spec.ts::真实目录导入和补扫 | e2e | 通过 |
| T30 | docs/spec/task-records/tasks/task-records-progress-view-evidence/browser-T30.md | 人工 | 人工通过 |

### 问题与处置

- 真实浏览器首轮目检发现步骤轨未到达圆点类名 `empty` 与全局 `style.css` 的 `.empty { min-height: 360px }` 冲突；已改为带前缀类名 `step-empty` / `step-passed` / `step-current`，在 `tests/project-records-ui.spec.ts` 增加圆点高度回归断言，并把「收起已搁置」改为应用内暖黄复选样式后复跑全量回归与复拍确认。
- 原旧树状手风琴 UI 测试断言随 `feat07 场景1–2` 升级替换为进度视图断言（T27–T29），并保留原导入/补扫与只读请求链路断言。
- 修复第 1 轮：
- issue-1 · P1 · `selectDefaultProjectId` 改为比较各非杂项项目活跃任务（进行中/已接单/待验收）的最新 `updatedAt` · 反例测试 `tests/task-records-view.test.ts::默认项目选择与 Tab 徽标符合活跃度规则`
- issue-2 · P1 · 用含全 7 种状态与项目直属任务的复合项目断言 `projectCounts` 全字段 · 反例测试 `tests/task-records-view.test.ts::默认项目选择与 Tab 徽标符合活跃度规则`
- issue-3 · P1 · 在 UI 用例补齐顶部概览 `4 / 8 活跃任务已验收` 及漏斗 6 个步骤按钮的精确计数断言 · 反例测试 `tests/project-records-ui.spec.ts::步骤漏斗筛选`
- issue-4 · P2 · 在冷启动用例中给 `/api/bootstrap` 增加 60ms 延迟并监听 `response`，断言 `bootstrap:start → bootstrap:done → tree:start` 严格串行 · 反例测试 `tests/project-records-ui.spec.ts::冷启动直接打开任务记录无会话报错`
- 修复第 2 轮：
- issue-5 · P1 · 补齐列表不显示长摘要及详情弹窗 4 步进度条（含当前步骤 `step-current`）与完整摘要断言 · 反例测试 `tests/project-records-ui.spec.ts::步骤漏斗筛选`
- issue-6 · P1 · 补齐杂项快记行展示「快记摘要」断言 · 反例测试 `tests/project-records-ui.spec.ts::普通 MCP 记录在进度视图中展示`
- 修复第 3 轮：
- issue-7 · P1 · 补齐列表行不显示「历史导入」标记断言（仅在详情弹窗展示） · 反例测试 `tests/project-records-ui.spec.ts::步骤漏斗筛选`

- 浏览器验收与截图（Web 或界面改动）：[browser-T30.md](task-records-progress-view-evidence/browser-T30.md) · [桌面主视图](task-records-progress-view-evidence/screenshot-records-desktop.png) · [Feat 高亮](task-records-progress-view-evidence/screenshot-records-feat-highlight.png) · [任务详情](task-records-progress-view-evidence/screenshot-records-detail.png) · [窄屏视图](task-records-progress-view-evidence/screenshot-records-mobile.png)
- 文档同步：`docs/spec/task-records/spec.md` 中 `feat07` 状态与变更记录已同步为已验收，双向链接有效。
- 交付状态：验收通过 · 功能检查通过（P0 ×0 · P1 ×0 · P2 ×0）
