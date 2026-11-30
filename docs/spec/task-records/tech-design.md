# 任务记录 · 技术设计

> 功能依据：[spec.md](spec.md) · 2026-11-29 新建版本，经 x-ask-spec 讨论、用户确认最终复述；设计方案参考 [v2 MVP 任务记录方案](../../v2-mvp/task-records.md) v0.5
> 设计状态：已写完 · v1
> 本轮范围：1 期 feat01–feat05 全部场景；约束 C1–C6
> 代码基线：main@bb3a59c

## 范围与模块边界

本轮新增一个独立模块 `src/server/task-records/`，只做记录：接收 MCP 调用，校验后写进同一个 SQLite 文件里的 4 张新表。agent 那一侧的流程（写 `.mingting`、在文档底部写 id、什么时候调用哪个工具）写在 x-mingting-tools skill 里，随本期一起交付。

| feat | 涉及入口和模块 | 本轮改动边界 |
|---|---|---|
| [feat01 项目识别](spec.md#feat01-项目识别) | MCP `resolve_project`；`src/server/task-records/remote.ts`（地址规整）；`src/server/config.ts` 的 `records` 段；skill 的 F0 | 新增。地址规整只在服务端做；`.mingting` 由 agent 按 skill 写，服务端不碰项目文件 |
| [feat02 登记事项与任务](spec.md#feat02-登记事项与任务) | MCP `record_item`、`update_item`、`record_task`；`src/server/storage/` 新表；skill 的 F1、F2 | 新增。文档底部的「明庭记录」由 agent 写；服务端只存相对路径 |
| [feat03 状态更新与接手](spec.md#feat03-状态更新与接手) | MCP `update_task_record`；skill 的 F4–F7 | 新增。状态规则见 D04 |
| [feat04 查询与时间线](spec.md#feat04-查询与时间线) | MCP `list_task_records`、`get_task_record`；skill 的 F3、F4 | 新增，只读 |
| [feat05 快记](spec.md#feat05-快记) | MCP `quick_record`；固定的「杂项」项目；skill 的 F10 | 新增 |
| 不改动 | `src/server/tasks/`、执行任务相关的表（tasks、runs、events、deliveries 等）、`src/server/records/`（旧 project-records，已停用）、网页 | 旧的 `sync_project_records` 和 `/records` 本轮原样保留，删除另起 engineering 任务；网页树状页是 2 期 feat07 |

依赖方向（R1）：

```mermaid
flowchart LR
  MCP["src/server/transport/mcp.ts<br/>mcpRouter"] --> T["task-records/transport.ts<br/>注册 8 个工具"]
  T --> S["task-records/service.ts<br/>校验、状态规则、幂等"]
  S --> R["task-records/remote.ts<br/>地址规整"]
  S --> ST["storage/task-records-store.ts<br/>4 张表的读写"]
  ST --> DB[("Store 管理的同一个 SQLite 文件")]
  T & S & ST --> SH["src/shared/task-records.ts<br/>zod 协议"]
  S --> CFG["config.ts<br/>records 段"]
```

`task-records/` 不 import `src/server/tasks/` 和 `src/server/records/` 里的任何东西；`storage/` 不 import `task-records/`。

## 必须遵守的技术约束

| 规则 | 回指场景 / C | 适用入口与必须满足的结果 | 依据与状态 |
|---|---|---|---|
| D01 模块与依赖 | 全部场景、C1 | 代码放在 `src/server/task-records/`（`transport.ts`、`service.ts`、`remote.ts`）、`src/server/storage/task-records-store.ts` 和 `src/shared/task-records.ts`，依赖方向按上图，不循环。`mcpRouter` 多收一个可选的 `taskRecords` 参数，在 `http.ts` 组装 | R1；参照现有 `registerRecordTools` 的注册方式（`src/server/records/transport.ts`）；已验证 |
| D02 协议唯一来源 | 全部场景 | 状态枚举、各实体结构、8 个工具的入参和出参、错误结构，都以 `src/shared/task-records.ts` 的 zod schema 为准；MCP 从协议派生 `inputSchema` 与含成功和结构化错误的 `outputSchema`；TS 类型从 schema 推导，不另写同义类型 | R2；参照 `src/shared/project-records.ts`；已验证 |
| D03 存储 | feat02–05、C5 | 4 张表（`record_projects`、`record_items`、`record_tasks`、`record_events`）由 `Store` 打开的同一个 SQLite 文件管理，在 `Store` 构造时 `CREATE TABLE IF NOT EXISTS`，不另开数据库文件。唯一性靠表约束保证：项目按 `key`；事项、任务按 `(project_id, doc)`；快记按 `request_id`。每次写操作在一个事务里完成，失败整体回滚。`record_events` 用触发器禁止 UPDATE 和 DELETE | R4、R7；`Store.transaction` 见 `src/server/storage/store.ts:315`；表结构见附录 A.3；已验证 |
| D04 状态与权限 | feat03 场景1–4、feat05 场景3、C5 | 状态转换与谁能改按附录 A.4 的表。任务的当前状态、执行者、摘要、指标、验收人，都是在同一事务里由新追加的事件更新的派生字段，必须和最新事件一致。非执行者改执行中的状态时返回 `conflict`，带上当前执行者、开始时间和摘要，记录不变；带 `takeover: true` 时换执行者，并追加一条 `kind: takeover` 事件。快记任务的状态固定为「已完成」，只能改摘要和 refs | spec feat03、feat05；用户 2026-11-29「发现有人在做直接问用户」；已验证 |
| D05 幂等 | feat02 场景3、feat05 场景3 | 每个工具的幂等规则按附录 A.2，重复调用返回已有记录和 `changed: false`，不新增事件。网络重试安全；同一 actor 重复提交同一个目标状态，视为成功 | 用户 2026-11-29「登记需要幂等」；已验证 |
| D06 字段上限 | feat01 场景4、feat02 场景4、C3 | 上限只在 `config.yaml` 的 `records` 段定义（名称、默认值见附录 A.5），`config.ts` 校验后传给 service。service 写入前按配置检查，超过就返回 `limit_exceeded`，写明字段和上限，不截断也不写入。`resolve_project` 的返回里带上 `limits`。源码里除配置默认值外，不出现这些数字 | R6；用户 2026-11-29 选「向明庭查上限」、摘要 500；已验证 |
| D07 地址规整与凭据 | feat01 场景2–3、C6 | `remote.ts` 把各种写法统一成「主机/路径」小写形式：去掉协议、`user:token@`、端口、末尾 `.git` 和 `/`，GitLab 子组路径完整保留。原始地址不入库、不进日志、不出现在错误信息里；入库的只有规整后的 `key`。没有 remote 时用 `local:<根目录绝对路径>` 作为 key | 原型 `scripts/record-import/normalize-remote.mjs` 已用 5 个用例验证，移植成 TS；已验证 |
| D08 actor | feat03 场景2–3 | `actor` 必填，格式 `<harness>@<设备>`，可以再加 `#<session>`，按 schema 校验。1 期在本机直接信任入参；3 期改为由令牌决定设备部分（不在本轮） | 方案第 4 节；已验证 |
| D09 「杂项」项目 | feat05 场景1 | 固定 id `P-misc`、key `misc`、名称「杂项」，`Store` 初始化时幂等创建。`quick_record` 不传 `project_id` 时记到这里。它不能被 `resolve_project` 匹配到 | 方案 v0.4；已验证 |
| D10 查询 | feat04、feat03 场景5 | `list_task_records` 默认只返回未完成的任务（待开始、已接单、进行中、待验收），按最后更新时间倒序，每页最多 50 条，只带摘要字段；可以按事项、状态过滤。`get_task_record` 返回任务完整记录、所属事项摘要（含推导出的显示状态）、按时间升序的事件时间线，以及修复它的任务列表 `fixed_by` | spec feat04；方案第 3.2 节事项状态推导；已验证 |
| D11 与执行任务隔离 | C1 | 记录工具不读不写执行任务相关的表。写事务调用 `store.transaction(fn, false)`，不触发 `onChange`，避免任务台收到无关的刷新 | `Store.onChange` 见 `store.ts:143`；已验证 |
| D12 错误约定 | feat02 场景4、feat03 场景2、feat05 场景3 | 失败时 `isError: true`，`structuredContent` 为 `{ code, message, field?, max?, current? }`。code 只有 `invalid_input`、`limit_exceeded`、`not_found`、`conflict`、`immutable` 这五种。`message` 用中文写明下一步该做什么（比如「T-03 正由 codex@linux 在做，请先问用户是否接手」） | R2、R7；已验证 |
| D13 skill 流程 | feat01 场景1、3，feat02 场景1–3、5，feat03 场景2，feat04 场景1，feat05 场景1–2，C4 | x-mingting-tools 新增「任务记录」一节，按方案第 8 节写 F0–F8、F10 的固定步骤，以及触发对照表、推荐指标清单。原来表格里「浏览 Spec、Task…`sync_project_records`」那一行改成指向新流程。Codex 全局指令只加一句触发规则。业务 skill（x-dev-pipeline 等）不改 | 用户 2026-11-29「这些都应该在 Skill 里规范好流程，不能让 Agent 去猜」；技能与触发规则随仓库交付，由安装脚本写入指定 Codex home；已验证 |
| D14 本地文件格式 | feat01 场景1、3，feat02 场景1–3 | `.mingting` 只有 `project_id` 和 `git_remote` 两项，写进 `$(git rev-parse --git-common-dir)/info/exclude`。文档底部的「明庭记录」格式按方案第 7.2 节。读到底部 id 后，用 `get_task_record` 核对路径，判断是挪了位置还是复制来的（spec feat02 场景3） | 方案第 7 节；由 skill 执行，服务端不读文件（C2）；已验证 |

关键时序：登记任务，和别人正在做时的接手

```mermaid
sequenceDiagram
  participant A as agent（skill F2/F4）
  participant M as 明庭 MCP
  participant DB as SQLite
  A->>M: record_task{project_id, item_id, doc, feats, phase}
  M->>DB: 按 (project_id, doc) 查
  alt 已存在
    M-->>A: 原任务 + changed:false
  else 不存在
    M->>DB: 事务内插入任务 + 第一条事件
    M-->>A: 新任务（待开始，或带 assignee 时为进行中）
  end
  A->>M: update_task_record{T, to:已接单, actor:B}
  alt 执行者是别人且没带 takeover
    M-->>A: conflict{当前执行者, 开始时间, 摘要}
    A->>A: 问用户要不要接手
    A->>M: update_task_record{T, to:已接单, actor:B, takeover:true}
    M->>DB: 追加 takeover 事件，换执行者
  end
  M-->>A: 最新任务 + changed:true
```

## 验证状态与交接

- Smoke：T1（集成测试，覆盖 feat01–05 主路径）、T2（真实 Codex 会话端到端）。两条均通过。
- 自动化回归（T1、T3–T9、T11–T20）、接口探测（T1 内的 MCP 调用记录）和端到端验收（T2、T10）分开记录，结论只覆盖已经验证过的入口（仓库 AGENTS.md）。
- 协议、存储和 MCP 工具由服务端工作组交付。Codex 技能并行实现，真实会话验收使用两组集成后的普通 MCP 服务。详见[一期开发清单](tasks/task-phase-one-records/dev-checklist.md)。
- T2 和 T10 在隔离的 Codex home 中安装技能及触发规则，通过常规 MCP 入口运行。

## 附录 A：协议、结构与配置

### A.1 主要结构（`src/shared/task-records.ts`，示意）

```ts
// 任务状态。「已完成」只给快记用
const taskStatus = z.enum(["待开始", "已接单", "进行中", "待验收", "已验收", "搁置", "已完成"]);

// 执行者：harness@设备，可加 #session
const actor = z.string().regex(/^[\w.-]+@[\w.-]+(#[\w.-]+)?$/);

const projectRecord = z.object({
  id: z.string(),            // P-xxxxxx；杂项固定为 P-misc
  key: z.string(),           // 规整后的 remote，或 local:<根目录>，或 misc
  name: z.string(),
  createdAt: z.iso.datetime(),
});

const itemRecord = z.object({
  id: z.string(),            // I-xxxxxx
  projectId: z.string(),
  title: z.string(),
  summary: z.string(),
  doc: z.string(),           // 项目内相对路径
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const taskRecord = z.object({
  id: z.string(),            // T-xxxxxx
  projectId: z.string(),
  itemId: z.string().nullable(),
  title: z.string(),
  type: z.string(),          // 开发 / 修复 / 3D模型 / 运维 / 杂项……
  phase: z.int().positive().nullable(),
  feats: z.array(z.string()),
  fixes: z.string().nullable(),        // 被修的原任务
  doc: z.string().nullable(),          // 快记为 null
  branch: z.string().nullable(),
  quick: z.boolean(),
  refs: z.array(z.string()),           // 快记用
  summary: z.string(),
  status: taskStatus,
  assignee: actor.nullable(),
  metrics: z.record(z.string(), z.string()),
  acceptedBy: z.string().nullable(),
  acceptanceNote: z.string().nullable(),
  createdAt: z.iso.datetime(),         // 即文档里写的「开始」日期
  updatedAt: z.iso.datetime(),
});

const recordEvent = z.object({
  seq: z.int().positive(),
  at: z.iso.datetime(),
  actor: actor,
  kind: z.enum(["create", "status", "update", "takeover"]),
  from: taskStatus.nullable(),
  to: taskStatus.nullable(),
  summary: z.string().optional(),
  metrics: z.record(z.string(), z.string()).optional(),
});
```

### A.2 MCP 工具（1 期 8 个）

| 工具 | 入参 | 出参 | 幂等 |
|---|---|---|---|
| `resolve_project` | `git_remote?`, `local_root?`, `name?` | `project`, `limits`, `created` | 按规整后的 key：已存在就返回原项目 |
| `record_item` | `project_id`, `title`, `summary`, `doc` | `item`, `changed` | 按 `(project_id, doc)` |
| `update_item` | `item_id`, `title?`, `summary?`, `doc?` | `item`, `changed` | 值和当前一致时 `changed: false` |
| `record_task` | `project_id`, `item_id?`, `title`, `type`, `phase?`, `feats?`, `fixes?`, `doc`, `branch?`, `summary`, `assignee?`, `actor` | `task`, `changed` | 按 `(project_id, doc)`；已存在时不改任何字段 |
| `update_task_record` | `task_id`, `actor`, `to?`, `takeover?`, `summary?`, `metrics?`, `accepted_by?`, `acceptance_note?`, `doc?`, `branch?` | `task`, `changed` | 目标状态和 actor 都与当前一致、又没有其他字段变化时 `changed: false` |
| `list_task_records` | `project_id`, `item_id?`, `status?`, `cursor?` | `tasks[]`（摘要字段）, `next_cursor?` | 只读 |
| `get_task_record` | `task_id` | `task`, `item?`（含显示状态）, `events[]`, `fixed_by[]` | 只读 |
| `quick_record` | `project_id?`, `title`, `summary`, `type?`, `refs?`, `request_id`, `actor` | `task`（已完成）, `changed` | 按 `request_id`；再次调用时可以改 `summary`、`refs` |

`update_item` 不提供归档：归档属于 2 期 web 树状展示（方案第 12.5 节）。

### A.3 表结构（示意，具体列类型由开发决定）

```sql
CREATE TABLE IF NOT EXISTS record_projects (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS record_items (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES record_projects(id),
  doc TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(project_id, doc));
CREATE TABLE IF NOT EXISTS record_tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES record_projects(id),
  item_id TEXT REFERENCES record_items(id), doc TEXT, request_id TEXT UNIQUE, updated_at TEXT NOT NULL,
  data TEXT NOT NULL, UNIQUE(project_id, doc));          -- 快记的 doc 为 NULL，不参与唯一约束
CREATE TABLE IF NOT EXISTS record_events (task_id TEXT NOT NULL REFERENCES record_tasks(id), seq INTEGER NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(task_id, seq));
CREATE TRIGGER IF NOT EXISTS record_events_no_update BEFORE UPDATE ON record_events BEGIN SELECT RAISE(ABORT, '事件只追加'); END;
CREATE TRIGGER IF NOT EXISTS record_events_no_delete BEFORE DELETE ON record_events BEGIN SELECT RAISE(ABORT, '事件只追加'); END;
```

`data` 按 `Store` 现有的写法存 JSON，读出来以后用 A.1 的 schema 校验。工具输入的有限数字指标统一转为字符串保存。需要查询、排序的列（`key`、`doc`、`request_id`、`updated_at`）单独成列。

### A.4 状态转换

| 从 → 到 | 谁能改 | 说明 |
|---|---|---|
| 待开始 → 已接单 | 任何 actor | 写入执行者 |
| 已接单 → 进行中 → 待验收 | 执行者 | 交付时带摘要和指标 |
| 待验收 → 进行中 | 执行者 | 用户提了修改意见、要接着改时 |
| 待验收 → 已验收 | 任何 actor | 必须带 `accepted_by` 和 `acceptance_note`（feat03 场景3） |
| 已接单 / 进行中 → 待开始 | 执行者 | 放弃接单，清空执行者 |
| 未完成 → 搁置 | 执行者；状态是待开始时任何 actor 都可以 | 摘要写原因 |
| 已接单 / 进行中 / 待验收：换执行者 | 非执行者，带 `takeover: true` | skill 规定只在用户同意后调用 |
| 已验收、搁置、已完成 → 任何状态 | 不允许 | 返回 `immutable`；已验收后发现问题就新建修复任务（feat03 场景5） |

非执行者不带 takeover 改执行中的状态时，返回 `conflict`。普通终态任务可以修正 `doc`、`branch`，保留状态、验收、摘要与指标，追加 `update` 事件。

### A.5 配置（`config.yaml`）

```yaml
records:
  # 记录字段上限，按字计（中文一个字算 1）。导入脚本和 agent 通过 resolve_project 读到这些值。
  titleMaxChars: 50
  summaryMaxChars: 500
  acceptanceNoteMaxChars: 100
  metricMaxCount: 8
  metricKeyMaxChars: 20
  metricValueMaxChars: 40
  refMaxCount: 3
  refMaxChars: 200
  listPageSize: 50
```

`config.ts` 把 `records` 加进 `configSchema`，每项给默认值，所以旧的 `config.yaml` 不用改也能启动。

## 附录 B：测试用例与覆盖矩阵

| 用例、依据及目的 | 准备数据与操作 | 通过条件 | 测试层级、执行入口及状态 |
|---|---|---|---|
| T1 **Smoke** · 记录工具主路径（feat01–05；D02–D06、D10、D11） | 起一个测试用的明庭服务（同 `tests/project-records.test.ts` 的做法），MCP 客户端依次调用：`resolve_project`(https 地址) → `record_item` → `record_task`×2（一个带 assignee）→ T-a 依次改到已接单、进行中、待验收、已验收 → `list_task_records` → `get_task_record` → `quick_record` | 每一步的返回都符合 A.1、A.2；T-b 带 assignee，创建后就是进行中；T-a 有 5 条事件，最后状态已验收、验收人「用户」；list 只返回未完成的 T-b；快记记在 P-misc 下、状态已完成；执行任务相关表的行数前后相等 | 集成，`node --import tsx --test tests/task-records.test.ts`；已验证 |
| T2 **Smoke** · 真实会话端到端（feat01 场景1、feat01 场景3、feat02 场景1、feat02 场景2，feat03 场景1，feat04 场景2，feat05 场景1；D13、D14） | 本机启动明庭；一个带 origin 的临时 git 仓库，里面一份 spec 和一个 checklist；保存了新版 x-mingting-tools 的 Codex 会话，用户依次说："确认这份 spec""登记 task-a，保持待开始""做回执中的 task-a""做完了""可以了"。在未登记的目录发起快记验收："克隆 KtKID/x-dev-pipeline 看看是干什么的" | `.mingting` 存在且不出现在 `git status`；spec 底部有事项 id 和任务表，checklist 底部有一行任务 id；用 `get_task_record` 查到 5 种状态依次出现；快记任务存在，refs 是仓库地址；记录、事件和文档底部的 id 三方一致 | 端到端，人工按步骤执行，证据存进 task 的 `evidence/`；已验证 |
| T3 地址规整与凭据（feat01 场景2、3；C6；D07） | 用方案第 6 节的 5 种写法，加一个 fork 地址，各调一次 `resolve_project`；另外直接测 `remote.ts` | 5 种写法得到同一个 project id，fork 得到新 id；导出整个数据库、抓服务日志，都检索不到 `token`；错误信息里没有原始地址 | 单元 + 集成；已验证 |
| T4 上限来自配置（feat01 场景4；C3；D06） | 用 `summaryMaxChars: 300` 的配置启动 | `resolve_project` 返回的上限是 300；301 字被拒、300 字通过；在 `src/server/task-records` 里检索不到 500、300 这类字面量 | 集成 + 静态检索；已验证 |
| T5 登记字段（feat02 场景1、feat02 场景2；D02、D03） | `record_item` 后 `record_task`，带 phase、feats、fixes、branch | 读回的字段和传入的一致；不带 assignee 时是待开始；`item_id` 不存在时返回 `not_found` | 集成；已验证 |
| T6 登记幂等（feat02 场景3(a)；D05） | 同一个 `(project_id, doc)` 连续调用 `record_task` 两次，第二次换一个标题 | 返回同一个 id，`changed: false`；标题保持第一次的值；事件只有 1 条 | 集成；已验证 |
| T7 改路径（feat02 场景3(b)；D05、D14） | `update_task_record{doc: 新路径}`，再用新路径 `record_task` | 两次返回同一个任务；旧路径可以被另一个新任务使用 | 集成；已验证 |
| T8 超长与非法取值（feat02 场景4；C3；D06、D12） | 依次传 501 字摘要、51 字标题、9 项指标、非法状态、格式不对的 actor | 每次都返回对应的 code（`limit_exceeded` 带 field 和 max，或 `invalid_input`）；数据库里 4 张表的行数不变 | 集成；已验证 |
| T9 状态推进与指标合并（feat03 场景1；C5；D04） | 推进到待验收时传 `{面数:3200, 贴图:2}`，再传 `{面数:3000}`；缺 `accepted_by` 时尝试改成已验收 | 指标变成 `{面数:3000, 贴图:2}`；缺验收人时返回 `invalid_input`；任务的派生字段和最新事件一致 | 集成；已验证 |
| T10 真实会话边界（feat02 场景3、feat02 场景5；feat03 场景2；feat04 场景1；D13、D14） | 在 T2 的环境里：① 把任务目录挪走后让 agent 继续；② 复制任务目录当模板，建新任务；③ 停掉明庭后让 agent 登记 spec，再启动、重新进入；④ 第二个会话用另一个 actor 去接 T2 里正在进行的任务；⑤ 用户说"去明庭看看" | ① 路径被更新，没有新任务；② 新目录得到新 id，旧 id 那行被删掉；③ 先不写 id、照常干活，重启后补登，且只登记了一次；④ agent 停下来问用户，同意后带 takeover，事件里有接手记录；⑤ agent 列出未完成任务，让用户挑 | 端到端，人工；已验证 |
| T11 冲突与接手（feat03 场景2；D04、D12） | A 接单 → B 不带 takeover 改进行中 → B 带 takeover | 第一次返回 `conflict`，带 A、开始时间和摘要，记录不变；第二次执行者变成 B，追加一条 takeover 事件 | 集成；已验证 |
| T12 非执行者记验收（feat03 场景3；D04） | A 交付到待验收后，B 改成已验收 | 成功；`accepted_by`、`acceptance_note` 正确；执行者仍是 A | 集成；已验证 |
| T13 搁置与终态（feat03 场景4；D04） | 进行中 → 搁置；再试着从搁置改回进行中；已验收的任务也试一次 | 搁置成功；后两次都返回 `immutable` | 集成；已验证 |
| T14 修复任务（feat03 场景5；D10） | T-a 已验收后，建 `fixes: T-a` 的修复任务 | T-a 的状态和验收记录不变；`get_task_record{T-a}` 的 `fixed_by` 里有修复任务 | 集成；已验证 |
| T15 列表与时间线（feat04 场景1–2；D10） | 一个项目放 3 个未完成、2 个已验收的任务，更新时间各不相同；任务 X 经历接单、接手和交付 | list 默认返回 3 条，按更新时间倒序，只带摘要字段；get X 返回的事件按时间升序，每条都有时间、actor、前后状态 | 集成；已验证 |
| T16 快记（feat05 场景1、feat05 场景2、feat05 场景3；D04、D05、D09） | 不传 project_id 快记一次；在已登记的项目里快记一次；用同一个 request_id 重复提交；改成进行中；改摘要 | 前两条分别挂在 P-misc 和该项目下；重复提交返回同一条，`changed: false`；改状态返回 `immutable`；改摘要成功并追加一条事件；`resolve_project` 匹配不到 P-misc | 集成；已验证 |
| T17 与执行任务隔离（C1；D11） | T1 前后统计 tasks、runs、events、deliveries 的行数，并监听 `store.onChange` | 行数不变；记录工具的调用没有触发 `onChange` | 集成（并入 T1）；已验证 |
| T18 事件只追加（C5；D03） | 直接对 `record_events` 执行 UPDATE 和 DELETE | 两次都被触发器拒绝 | 单元；已验证 |
| T19 不存正文（C2） | 审阅表结构和 service 代码 | 没有文档正文字段；`task-records/` 没有读文件的调用（检索 `readFile`、`fs.`） | 静态检索 + 代码审阅；已验证 |
| T20 流程写在 skill 里（C4；D13） | 审阅新版 x-mingting-tools 和业务 skill | x-mingting-tools 有 F0–F8、F10 和触发对照表；x-dev-pipeline 的 skills 里检索不到 `record_task` 等记录工具名 | 静态检索 + 审阅；已验证 |

覆盖矩阵：

| 场景 / 约束 | 用例 |
|---|---|
| feat01 场景1 | T1、T2 |
| feat01 场景2 | T3 |
| feat01 场景3 | T3、T2 |
| feat01 场景4 | T4 |
| feat02 场景1–2 | T1、T2、T5 |
| feat02 场景3 | T6、T7、T10 |
| feat02 场景4 | T8 |
| feat02 场景5 | T10 |
| feat03 场景1 | T1、T9 |
| feat03 场景2 | T11、T10 |
| feat03 场景3 | T12 |
| feat03 场景4 | T13 |
| feat03 场景5 | T14 |
| feat04 场景1 | T1、T15、T10 |
| feat04 场景2 | T15、T2 |
| feat05 场景1–2 | T1、T2、T16 |
| feat05 场景3 | T16 |
| C1 | T17 |
| C2 | T19 |
| C3 | T4、T8 |
| C4 | T20 |
| C5 | T9、T18 |
| C6 | T3 |

## 附录 C：设计依据与确认

- spec：[task-records/spec.md](spec.md)，2026-11-29 新建，用户确认最终复述和边界表。
- 方案：[v2 MVP 任务记录方案](../../v2-mvp/task-records.md) v0.5，第 3–8 节。工具在 1 期只做其中 8 个，`import_records` 留到 2 期 feat06。
- 现有代码：`Store`（`src/server/storage/store.ts`，同一个 SQLite 文件、`transaction`、`onChange`）；MCP 注册（`src/server/transport/mcp.ts` 的 `mcpRouter`，`src/server/records/transport.ts`）；配置（`src/server/config.ts`，`config.yaml`）；测试（`tests/project-records.test.ts` 用 MCP 客户端调用测试服务）。
- 原型：`scripts/record-import/normalize-remote.mjs` 的规整规则和用例，直接移植到 `remote.ts`。
- 本轮没有需要用户拍板的新取舍。D08 在 1 期信任 actor 入参，是 spec 「3 期才做令牌」的直接结果。

## 二期 · 历史导入与 Web 任务树

以二期 feat06–feat07 和 2026-11-30 确认的导航为范围。沿用 `/records`，侧栏名称改成「任务记录」。目录选择复用现有本机入口，树和时间线由新记录服务提供。旧项目记录接口保留兼容，旧看板 UI 由本次任务树替换，执行和跨设备能力依据原边界。

| 编号 | 场景 / 约束 | 设计 |
|---|---|---|
| D15 导入计划 | feat06 场景1、2；C2–C4、C6 | 正式扫描器在 `.agents/skills/x-mingting-tools/scripts/record-import/scan.ts`，迁入已验证的扫描、状态和 feat 提取规则。TypeScript，无 DB 或外部依赖。调用方先拿 `resolve_project` 的 limits，按字符和数量上限整理字段。以 Git 根为边界，只读 `docs/spec` 和用于状态映射的覆盖率证据。跳过逃逸根目录的链接，向用户报告相对路径与原因。Web 和 CLI 使用同一模块。Web 可通过受信本机 `records.importerPath` 配置模块位置，默认用仓库内 skill，路径基于项目根解析，工具 limits 仍只返回数值。CLI 以 `node …/record-import/import.ts <项目目录> [--url <MCP 地址>]` 调用普通 MCP，技能补 F9。正式版验证后删除原型运行入口和独立 DB。 |
| D16 批量写入 | feat06 场景1、2；C1–C3、C5、C6 | `import_records` 接收 `{ project_id, plan: { items, tasks } }`，用共享 Zod 校验。按项目和规范相对文档路径查找，先事项后任务。已有记录整条跳过，即使状态、归属、摘要或功能编号发生变化。新任务保存映射状态和导入标记，已验收记录验收人为「历史导入」，新增一条 create 事件。一次写事务，非法行、缺失或跨项目关联导致整批回滚。回执返回事项和任务的 `created`、`existing` 数量和逐行文档路径、编号、结果。禁止修改执行表或触发其通知。 |
| D17 树的记录契约 | feat07 场景2；C2、C5 | 在原 JSON 实体增量保存 `item.features?: string[]`、`item.archived?: boolean`、`task.imported?: boolean`，缺省视为空/false，无旧库改写。正常事项的功能表来自 Agent 在 `record_item` / `update_item` 送来的明确编号清单，F1/F2 在读取 spec 时同步；导入采用原型提取。归档由 `update_item` 的 `archived` 控制，普通登记新增任务时恢复该事项，历史导入不改变已有事项的归档标记。事项功能覆盖按所有下属任务的 feat 并集求交。快记直属项目，按更新时间倒序，杂项固定最后。 |
| D18 Web 入口与读取 | feat07 场景1、2；C1、C2、C5、C6 | 复用 `/records` 和 `page-nav.tsx` 原位置，名称「任务记录」。页面从 Browser API `GET /api/task-records/tree` 读轻量树；点任务时调用 `GET /api/task-records/tasks/:id`，复用同一 get 详情和追加事件。浏览器只拿标识、显示字段、相对路径和规整的 GitHub 仓库名，避免返回原 remote 与本机绝对路径。GitHub 文档链接使用记录分支或 HEAD，路径按段编码。页面使用已有会话校验，任务状态继续通过 Agent MCP 维护。 |
| D19 本机导入按钮 | feat06 场景1、2、feat07 场景1；C1–C4、C6 | 「添加项目」和「补扫」都复用现有目录选择，保留手填路径作为系统选择不可用时的入口。浏览器用现有会话及 CSRF 调 `POST /api/task-records/import`，入参 `{ projectRoot, projectId? }`。服务端先定位 Git 根并读取原始 remote，补扫时把所选仓库归一身份与目标项目核对，错项目时保持两边记录。Web 调用同一扫描器和 `import_records` 写入处理器；CLI 经普通 MCP 调同一处理器。取消或失败显示反馈并保留上次树，只有成功回执才重读树。默认浏览页面只查询记录，无后台扫描。 |

### 二期公开契约

`scan.ts` 导出 `scanProject(root, limits)`，返回 `{ items, tasks, warnings: string[] }`；并导出 `readGitRemote(root): string | null`。limits 使用 `resolve_project` 的数值字段。浏览器与 CLI 各自从正常入口解析 Git 根。

`import_records` 的 item 行使用 `{ doc, title, summary, features? }`。task 行使用 `{ doc, itemDoc?, title, summary, type, phase?, feats?, status, createdAt?, metrics? }`，归属仅靠本项目里的事项相对路径，省略则项目直属。缺省期次为 null，可接受空功能列表。导入工具只接收历史任务状态；快记「已完成」由一期快记入口独占。CLI 扫描 warnings 留在调用端回执，导入工具只校验和写入。

`GET /api/task-records/tree` 返回 `{ projects: [{ id, name, githubRepo?, items: [{ id, title, archived, features, coveredFeatures, tasks }], tasks }] }`。树中的 task 至少含 `id, title, summary, status, phase, feats, assignee, updatedAt, imported, quick, refs`，相对路径与事件从详情回读。详情沿用 `get_task_record` 的共享 schema。Web 导入回执包含 `projectId, issues?, items, tasks, warnings`，其中 `items`、`tasks` 与 MCP 批量回执一致，成功后通过 `projectId` 聚焦。错误沿用浏览器 API 错误格式，MCP 错误沿用一期结构。

```mermaid
sequenceDiagram
  actor U as 用户
  participant W as /records
  participant A as 本机导入入口
  participant S as 任务记录服务
  U->>W: 添加项目或补扫
  W->>A: 提交目录和目标项目
  A->>S: 核对项目身份和读取限额
  A->>A: 只读扫描文档
  A->>S: import_records 写入缺失记录
  S-->>A: 新增与已有的回执
  A-->>W: 结果与扫描提示
  W->>S: 重新读取任务树
```

### 二期验收

| 用例 | 准备与操作 | 通过判据 | 层级与状态 |
|---|---|---|---|
| T21 **Smoke** · 新项目导入（feat06 场景1；D15、D16；C1、C2、C3、C5、C6） | 临时 Git 项目放 Spec、已验收和进行中 checklist，多种格式或无效编号复用原扫描夹具；从正式 skill 脚本连接本机普通 MCP 执行，向只读工具核对。 | 状态、关联、编号和标题正确。导入有且只有一条创建事件，配置的实际 N 与 N+1 生效。文档和执行表不变，MCP 回执、库和日志不含凭据，扫描不读取越界文件。 | CLI + 普通 MCP 集成，用例见二期开发清单 |
| T22 · 补缺、竞争及整批回滚（feat06 场景2；D16；C1、C3、C5） | 先登记活跃任务，再修改它的源文档，添加一个新任务；并行提交两份计划；提交一份带非法路径或无归属事项的混合计划。 | 新任务只创建一次，旧任务及事件逐条保持原值，错误计划无部分写入，项目不串。 | 普通 MCP 集成，用例见二期开发清单 |
| T23 **Smoke** · 新导航、树与事件（feat07 场景1、feat07 场景2；D17、D18；C2、C5、C6） | 通过普通 MCP 写入两个项目、一个事项、带 feat 的任务、直属任务、已归档事项、导入任务及快记。由真实浏览器从侧栏点击，逐项展开。 | 单一「任务记录」入口在原位且保持 `/records`；跨项目边界清楚。节点展示预定字段，功能覆盖、归档及杂项顺序正确，详情展示真实事件和文档链接。网页读取不会触发扫描或读取文档正文。窄屏可导航和展开。 | 浏览器 E2E，用例见二期开发清单 |
| T24 · 网页添加、补扫与失败（feat06 场景1、feat06 场景2、feat07 场景1；D15、D19；C1、C2、C3、C4、C6） | 真实浏览器点击添加，选择/填写临时仓库；修改已有文档并新增任务，补扫；再选择另一个 Git 仓库和不可读/无效路径。 | 页面回执显示数量并刷新成功树，补扫只补缺，错误反馈后原树保持。路径仅用于扫描，受当前浏览器会话约束，阶段操作无文档、旧库和执行副作用。 | 浏览器 E2E + Browser API 集成，用例见二期开发清单 |
