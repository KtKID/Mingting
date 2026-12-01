# 明庭任务记录方案（v0.6，2026-12-01）

v0.6 变更：项目按仓库全部 remote 识别，必须有 remote，GitHub 与 Gitea 指向同一仓库时并入一个项目；取消按本机路径识别和 `.mingting` 文件；服务端不再校验执行者，取消 `takeover` 和执行者 conflict；去掉 F8 交出（跨设备留到第二阶段）；文档底部 ID 的核对规则简化；旧的 `sync_project_records` 项目记录整体删除；9 个工具补齐描述。

v0.5 变更：摘要上限改为 500 字，由服务端配置 `records.summaryMaxChars` 决定，`resolve_project` 把上限返回给调用方；新增批量导入工具 `import_records`；导入脚本正式版放进 x-mingting-tools skill。

v0.4 变更：新增「快记」——零散任务（如克隆仓库并总结）一次调用直接记成「已完成」，不需要文档、事项和验收；每个账号自带一个「杂项」项目。

v0.3 变更：新增第 12 节「历史导入与 web 树状展示」，导入器原型已用两份真实文档验证；定时扫描取消。

v0.2 变更：抢单和接手改为"发现有人在做就问用户"，由 skill 引导；暂不处理打回；新增 `get_task_record` 和 `branch` 字段；第 8 节改为 x-mingting-tools 的固定流程。

第一阶段已在 main@46a4ef0 实现，v0.6 的改动随后提交。本文给开发者实现用，未决事项见末尾「待讨论」。

## 1. 目标与边界

- 明庭只做**任务记录**：登记任务、记录状态、摘要、产物指标、验收结论。任务流程本身不经过明庭，明庭不派单、不调度、不读文档内容。
- 详情一律写在项目里的文档（spec、dev-checklist、报告等），明庭只存**摘要 + 文档相对路径**。
- 适用于所有类型的任务：开发、3D 模型、模型动作、查服务器状态、整理自媒体内容等。
- 约 90% 是本机使用，跨设备协作（A 登记、B 接单执行）约占 10%，留到第二阶段（第 10 节）。
- 人一般不打开明庭看。有问题直接在 session 里跟 agent 说，由 agent 更新记录。

## 2. 原则

1. **业务 skill 不知道明庭。** 各个业务 skill（做模型、动作、开发管线等）不改动、不引用明庭，单独使用时照常运行。记账流程全部由 **x-mingting-tools** 规范；全局指令里只放一句触发规则（见第 8 节）。agent 不允许自己猜流程。
2. **执行者不由服务端裁决。** 服务端只记录谁最后推进了状态；看到别人正在做时，由 skill 引导 agent 问用户要不要在本 session 继续。
3. **明庭只记录三类内容：** 任务本身、产物（指针 + 少量关键指标）、验收（谁验、结论、一句话依据）。
4. **字段长度由服务端卡死。** "只写摘要"靠校验来保证，不靠 agent 自觉。
5. **状态由事件推导。** 事件只追加，不改写。
6. **所有登记都幂等。** 重复调用返回已有记录，不会产生重复。

## 3. 数据模型

```
项目（仓库）
└─ 事项（一个 spec / 一个非开发任务的主文档）  只做归类，无自身状态，可归档
   └─ 任务（一个 dev-checklist / 一份任务文档）  接单、执行、验收、产物指标都在这一层
```

- 只有两层。feat 不单独成为一层，任务记录用 `feats` 字段标注它覆盖哪些 feat。任务下面不再拆子任务，拆不动就拆成同一事项下的多个任务。
- 一次性任务（如查服务器状态）可以不挂事项，`item_id` 为空，直接挂在项目下。
- **快记任务**（`quick: true`）：零散任务只为留个记录，比如克隆一个 GitHub 仓库并总结。只写标题和摘要，创建即「已完成」，没有文档、事项和验收。不属于任何仓库的快记，挂在每个账号自带的 **「杂项」项目**下（系统建好，没有 remote，所有设备共用）。

### 3.1 项目 project

| 字段 | 说明 |
|---|---|
| id | 如 `P-3c1` |
| name | 显示名 |
| key | 第一次登记时的 remote（规整后），只用于显示 |
| remotes[] | 规整后的全部 remote 地址；任一地址命中即为该项目，新地址会并入（见第 6 节）。「杂项」项目没有 remote |
| created_at | |

### 3.2 事项 item

| 字段 | 限制 | 说明 |
|---|---|---|
| id | | 如 `I-7f3a` |
| project_id | | |
| title | ≤50 字 | |
| summary | ≤ 摘要上限（默认 500 字） | |
| doc | 项目内相对路径 | 如 `docs/spec/units/catapult/spec.md` |
| archived | bool | 归档开关，不算状态 |
| created_at | | |

事项的显示状态由下属任务推导：
- 没有任务，或全部是 待开始 → **待开始**
- 全部是 已验收 或 搁置 → **已完成**
- 其余情况（有任务在做，或已完成和待开始混在一起）→ **进行中**

### 3.3 任务 task

| 字段 | 限制 | 说明 |
|---|---|---|
| id | | 如 `T-01` |
| project_id / item_id | item_id 可空 | |
| title | ≤50 字 | |
| type | 短字符串 | 开发 / 修复 / 3D模型 / 动作 / 运维 / 自媒体……（自由填，有推荐值） |
| phase | 正整数，可空 | 期：1 期、2 期…… |
| feats | 字符串数组，可空 | 如 `["feat01","feat03"]` |
| fixes | 任务 id，可空 | 修复任务指向被修的原任务 |
| doc | 项目内相对路径；快记任务可空 | 如 `.../tasks/model/dev-checklist.md` |
| quick | bool | 快记任务为 true |
| refs | 快记任务用，≤3 个，每个 ≤200 字 | 相关的外部地址或本机路径，如被克隆仓库的 GitHub 地址 |
| branch | 可空 | 文档所在分支 |
| summary | ≤ 摘要上限（默认 500 字） | 最新摘要 |
| assignee | 如 `codex@mac` | 当前执行者：最后一次把任务推进到已接单、进行中或待验收的 actor，只做展示 |
| status | 见第 4 节 | 由最新事件推导 |
| metrics | ≤8 项键值对，键 ≤20 字，值 ≤40 字 | 产物关键指标，如 `面数: 3200`。每次更新按键覆盖、未传的键保留；token 在已验收时写最终值 |
| accepted_by | 可空 | `用户` / 验收 agent |
| acceptance_note | ≤100 字 | 一句话验收依据 |
| created_at | | 即文档里写的"开始"日期 |

### 3.4 事件 event（只追加）

`{task_id, seq, at, actor, kind, from, to, summary?, metrics?, doc?}`，`kind` 为 create / status / update（旧库里的 takeover 事件只读保留）。任务的当前 status、summary、metrics 都取自最新事件。

## 4. 任务状态

```
待开始 → 已接单(assignee) → 进行中 → 待验收 → 已验收
快记任务：创建即 已完成（终态，不经过上面任何一步）
                                              任意未完成状态 → 搁置
```

| 转换 | 说明 |
|---|---|
| 待开始 → 已接单 → 进行中 → 待验收 | 推进到这三个状态时，assignee 改为本次的 actor；交付时带上摘要和 metrics |
| 已接单 / 进行中 → 待开始 | 放回，assignee 清空 |
| 待验收 → 进行中 | 继续修改 |
| 待验收 → 已验收 | 用户在 session 里说"可以了"后改；必须带 accepted_by 和 acceptance_note |
| 未完成 → 搁置 | 用户说"先不做了" |

- **任何 agent 都可以推进任何任务，服务端不校验执行者。** `actor` 格式为 `harness@设备`，能取得会话 ID 时加 `#session`，只用于记录和展示。
- **换人：**用户让 A 停下、到 B 上继续，B 直接推进状态，执行者随之变成 B，A 那边不用做任何事。B 看到任务在别人手里时先问用户，这条规则写在 skill 里（F4）。
- **没有"打回"状态。** 用户在 session 里提的修改意见属于"待验收"阶段内部的来回，状态保持待验收，必要时更新摘要。独立验收没通过的情况暂不处理（见待讨论）。
- **已验收之后发现问题，**新建一个修复任务（`type: 修复`，`fixes: 原任务`，挂在同一事项下），原任务不重新打开。
- 已验收和搁置的任务只能改 doc、branch；快记只能改 summary、refs。

## 5. MCP 工具

共 9 个，每个工具的描述写明它的规则（`src/server/task-records/transport.ts`），agent 从工具列表就能看懂。所有写操作都返回记录的当前完整快照，以及 `changed: true/false`（这次调用有没有真的改动记录）。

| 工具 | 入参 | 返回 | 幂等规则 |
|---|---|---|---|
| `resolve_project` | `git_remotes`（仓库全部 remote 的原始地址）, `name?` | project + `limits` + `created` | 任一地址已登记则返回该项目，并把新地址并入；都没有则新建；地址分属不同项目时返回 `conflict`。`limits` 是当前字段上限，调用方按它截断，见 5.1 |
| `record_item` | `project_id, title, summary, doc, features?` | item | 同一 `project_id + doc` 已存在则返回已有事项 |
| `update_item` | `item_id, title?, summary?, doc?, features?, archived?` | item | 值和当前一致时视为成功、不做改动 |
| `record_task` | `project_id, item_id?, title, type, phase?, feats?, fixes?, doc, branch?, summary, assignee?` | task | 同一 `project_id + doc` 已存在则返回已有任务。带 assignee 时直接创建为进行中（本地自己登记自己做，省两次调用）；不带则为待开始。挂到已归档事项下时，自动取消该事项的归档 |
| `quick_record` | `project_id?, title, summary, type?, refs?, request_id, actor` | task（已完成） | 快记：不传 project_id 就记到「杂项」项目。没有文档可做幂等，所以带一个 `request_id`（agent 生成）：同一个 request_id 重复提交返回同一条记录。创建后只允许改摘要和 refs，状态不能再改 |
| `update_task_record` | `task_id, to?, actor, summary?, metrics?, accepted_by?, acceptance_note?, doc?, branch?, refs?` | task + changed | 内容与当前一致时返回 `changed: false`、不做改动（便于网络重试）；不在第 4 节转换表里的状态变化返回 `invalid_input`；改已结束任务或快记的状态返回 `immutable` |
| `list_task_records` | `project_id, item_id?, status?, cursor?` | 列表（编号、标题、状态、执行者、更新时间），按最近更新排序；默认只含未完成任务，传 status 查指定状态；有 `next_cursor` 时翻页 | 只读 |
| `get_task_record` | `task_id` | 任务完整记录 + 所属事项（含推导状态）+ 事件时间线 + 修复它的任务 | 只读。继续之前用它拿全部上下文，用户不用转述 |

| `import_records` | `project_id, plan`（导入脚本生成的事项和任务列表） | 新建数 / 已存在数 / 逐条结果 | 历史导入专用，一次提交整份计划。服务端逐条校验后写库，按「项目 + 文档路径」幂等，**只补缺**，已有记录一律不动。允许直接写入导入映射出的状态（如已验收、验收人「历史导入」），普通 `record_task` 不允许这样做 |

### 5.1 字段上限

- 上限只在服务端配置一处：`config.yaml` 的 `records.summaryMaxChars`，默认 500；标题 50 字、指标 8 项等其他上限同样放在 `records` 段。
- 其余字段的上限写死在服务端，不随配置变：type 20 字、branch 200、doc 300、request_id 100、accepted_by 50、每个 remote 地址 500；feats / features 最多 100 个，每个 40 字。超出返回 `limit_exceeded`。项目名只做显示，超过 50 字时服务端截成 49 字加「…」，不报错。
- `resolve_project` 把当前上限放在返回的 `limits` 里。导入脚本、agent 写摘要前按它截断，超过一律截成「上限减 1 个字 + …」。
- 调用方连不上明庭时按默认 500 截断；服务端仍会校验，超长直接拒绝。改了配置之后，只要调用方是先 resolve 再提交，就不会出现两边不一致。

- 文档改名或挪位置：用 `update_item` / `update_task_record` 传入新的 `doc`。
- 错误信息要让 agent 能直接看懂下一步。

## 6. 项目识别与 remote 地址规整（服务端负责）

明庭按 remote 识别项目，**必须有 remote**，但不需要推送：`git init`、提交后 `git remote add origin <地址>` 就能登记。没有 remote 的仓库不能登记，快记记入「杂项」。

agent 把 `git config --get-regexp '^remote\..*\.url$'` 读到的全部原始地址传给 `resolve_project`，规整由服务端统一完成，结果统一为"主机/路径"：

| 输入 | 规整后 |
|---|---|
| `https://github.com/KtKID/x-world-rts.git` | `github.com/ktkid/x-world-rts` |
| `git@github.com:KtKID/x-world-rts.git` | 同上 |
| `ssh://git@github.com:22/KtKID/x-world-rts` | 同上 |
| `https://user:token@github.com/KtKID/x-world-rts/` | 同上（**账号和令牌必须剥掉，不得存储或写入日志**） |
| `https://gitlab.com/group/sub/repo.git` | `gitlab.com/group/sub/repo`（完整保留 GitLab 子组路径） |

规则：去掉协议、账号或令牌、端口、查询参数、末尾的 `.git` 和 `/`，再全部转成小写。上表是单元测试用例。

匹配规则：

- 解析不了的地址（指向本机目录的 remote，包括 `C:/repos/foo` 这类 Windows 盘符路径）跳过，至少要有一个可用。
- 任一地址已属于某个项目 → 就是该项目；本次带来的新地址补进它的 remotes。所以本地仓库同时配了 GitHub 和 Gitea 时，两者并入一个项目，之后只配其中一个的设备也能找到它。
- 地址分属两个已有项目 → 返回 `conflict` 和两个项目编号，不自动合并，由用户决定。
- 项目 ID 不在本地保存，每个流程开头按 remote 查一次。

## 7. 本地文件约定

### 7.1 文档底部记录（提交进仓库）

spec（事项文档）底部：

```markdown
## 明庭记录

事项：I-7f3a · 开始 2026-11-29

| 任务 | 期 | feat | 类型 | 开始 |
|---|---|---|---|---|
| T-01 | 1 | feat01 | 开发 | 2026-11-29 |
| T-02 | 1 | feat02 | 开发 | 2026-11-29 |
| T-03 | 2 | feat03 | 开发 | 2026-12-03 |
| T-04 | 2 | feat02 | 修复(T-02) | 2026-12-05 |
```

任务文档（dev-checklist 等）底部只写一行：

```markdown
> 明庭任务：T-01 · 事项 I-7f3a · feat01 · 开始 2026-11-29
```

- "开始"填登记日期，只写一次。状态变化不回写文档，时间线以明庭事件为准。
- 表格按行追加。并行分支各自追加行时可能产生合并冲突，直接保留两边的行即可。一般任务都是拆分时一次性登记的，冲突很少。
- 开发管线的解析器（`xdev status` 等）需要容忍文档末尾多出的这一节。
- **去重以文档底部的 id 为主，路径幂等只是兜底。**核对规则：
  - 事项：调 `record_item`（当前项目 + 当前路径），返回的 ID 与底部不同，说明底部这节是复制来的，删掉它，使用返回的事项。
  - 任务：调 `get_task_record` 核对，记录的项目和路径都与当前一致就沿用；否则删掉这行 ID，按新任务登记。

## 8. x-mingting-tools 固定流程

流程全部写在 x-mingting-tools 里，agent 照着执行，不自己发挥。各 harness 的全局指令只放一句触发规则：

```
有交付文档的任务、做了实际动作的零散任务、或用户提到明庭/任务 ID 时，使用 x-mingting-tools，按其中的流程执行。
```

### 8.1 触发与流程对照

| 用户说的 / 发生的事 | 流程 |
|---|---|
| spec（主文档）确认了 | F1 登记事项 |
| 拆出了任务，或要开始做一个没有 id 的任务 | F2 登记任务 |
| "去明庭看看"（没给 ID） | F3 查看项目最新任务 |
| "做 T-05" / "接 T-05" / "继续 T-05" | F4 接单或继续 |
| 交付了，等用户确认 | F5 交付 |
| "可以了" / "合进去吧" | F6 验收 |
| "先不做了" | F7 搁置 |
| "把这个项目的历史导入明庭" / "补扫一下" | F9 导入历史：在本设备运行 x-mingting-tools 自带的导入脚本（见 12.2），把导入报告的计数和 warnings 摘要告诉用户 |
| 做完一件没有交付文档、但有实际动作的零散任务（克隆、下载、查看、整理、发送），或用户说"记一下" | F10 快记 |

每个流程的第一步都是 **F0 定位项目**：读出仓库全部 remote，调 `resolve_project`（见第 6 节）。不在 Git 仓库或没有 remote 时，F10 记入杂项，其他流程提示用户先 `git remote add`。

### 8.2 各流程

**F1 登记事项：**调 `record_item`（幂等），按 7.1 核对底部 ID；底部没有就写「明庭记录」一节。

**F2 登记任务：**按 7.1 的核对规则检查文档底部。没有 id 就调 `record_task`（本 session 马上自己做的，带上 assignee），在 spec 底部表格加一行，在任务文档底部写一行。

**F3 查看项目最新任务：**
1. 调 `list_task_records{project_id}`（按最近更新排序，排除已验收）。
2. 给用户看一个短列表：任务 ID、标题、状态、执行者、最后更新时间。
3. 只有一个待开始的任务时，直接问"要接 T-xx 吗？"；有多个时，让用户挑。**不自己替用户挑。**

**F4 接单或继续：**
1. 调 `get_task_record{task_id}` 拿到完整记录和时间线，读任务文档和所属 spec。
2. 看状态：
   - 待开始 → 改成已接单，再改成进行中，开工。
   - 已接单 / 进行中，执行者不是自己 → **停下来问用户**："T-xx 正由 codex@linux 在做（最后更新于……，摘要……），要在这里继续吗？"用户同意后直接推进状态，执行者随之变成自己。
   - 待验收 → 告诉用户正在等确认，问是继续修改还是验收。
   - 已验收 / 搁置 → 告诉用户状态；要改动就走 F2，新建修复任务。

**F5 交付：**改成待验收，带上一句话摘要和推荐指标（见 8.4）。详细结果写在任务文档里。

**F6 验收：**改成已验收，带 `accepted_by: 用户` 和一句话依据，并把 token 指标的最终值写进去。谁在当前 session 都可以记，不要求是执行者。

**F7 搁置：**改成搁置，摘要写原因。

**F10 快记：**
1. 什么时候记：做了实际动作（克隆、下载、查服务器、整理文件、发东西）才记，纯问答不记；用户说"记一下"就一定记。
2. 记到哪个项目：当前目录是有 remote 的 Git 仓库，就按 F0 记到这个项目；否则不传 project_id，记到「杂项」。
3. 任务做完后调一次 `quick_record`：标题 ≤50 字，摘要不超过上限（默认 500 字，写结论，不写过程），refs 放被处理对象的地址（如仓库 URL）。
4. 不往任何文件写 id，也不再更新状态。告诉用户一句"已记到明庭 T-xx"。
5. 明庭连不上就跳过，不补记。快记只是留个记录，丢一条也可以接受。

例：用户说"克隆 KtKID/foo 看看是干什么的"。agent 克隆、读代码、回答用户，然后调 `quick_record{title:"克隆并总结 KtKID/foo", summary:"一个 xx 工具，核心是……，依赖……", refs:["https://github.com/KtKID/foo"]}`，拿到 T-0a12，状态是已完成。

### 8.3 通用规则

- 明庭连不上：照常干活，文档底部先不写 id，下次进到这个文档时（底部没有 id）再补登记。**例外：**F4 必须在线，连不上就告诉用户。
- `resolve_project` 返回 `conflict`（地址分属不同项目）时，不重试、不绕开，把项目编号告诉用户，让用户决定。

### 8.4 推荐指标清单

x-mingting-tools 里要为各任务类型列出**推荐指标清单**（不强制，明庭不校验）：

| 类型 | 推荐指标 |
|---|---|
| 开发 / 修复 | 测试通过数、覆盖率、input_tokens、output_tokens、cache_input_tokens |
| 3D 模型 | 面数、贴图数、文件大小 |
| 动作 | 时长、穿模、打滑 |
| 运维 | 检查项数、异常数 |
| 自媒体 | 处理篇数、新增、删除 |

按期统计 token 的做法：把 token 作为任务的 metrics 记录，再按"事项 + 期"汇总。

## 9. 流程示例

**第 0 步（每个流程开头）：** agent 读出全部 remote → `resolve_project{git_remotes: [...]}` → `P-3c1`。

**1 期：**
1. 用户确认 spec 后 → `record_item{P-3c1, "投石车单位", doc: spec.md}` → `I-7f3a`，写到 spec 底部。
2. 拆出两个任务 → `record_task{item: I-7f3a, phase: 1, feats: [feat01], doc: tasks/model/dev-checklist.md}` → `T-01`；同样得到 `T-02`。写到 spec 底部表格和各自的 checklist 底部。
3. 同一个 session 马上自己做 T-01，所以 T-01 登记时带了 `assignee: codex@mac`，直接是进行中。T-02 留给别的 session：那边用户说"做 T-02"→ 走 F4 → 待开始 → 已接单 → 进行中。
4. 进行中 → 待验收（摘要："三机位渲染已和效果图并排"，metrics：`面数 3200, 贴图 2, tokens…`）。
5. 用户在 session 里确认 → 已验收（accepted_by: 用户）。T-01、T-02 都验收后，事项推导为已完成。

**2 期：** 读 spec 底部，事项已存在，不再登记 → spec 追加 feat03 → `record_task{item: I-7f3a, phase: 2, feats: [feat03]}` → `T-03`，事项自动回到进行中。

**修复：** 已交付的 T-02 被发现有穿模 → `record_task{item: I-7f3a, phase: 2, type: 修复, fixes: T-02, feats: [feat02]}` → `T-04`。

**中途换人：**A 正在做 T-06，用户让 A 停下 → 在 B 上说"做 T-06" → F4 发现执行者是 A → B 问用户 → 用户确认 → B 直接推进状态，执行者变成 B。

**事项归档：** spec 不再迭代 → `update_item{I-7f3a, archived: true}`；以后在它下面登记新任务，会自动取消归档。

## 10. 部署

- 明庭需要能部署到服务器、从公网访问，这样跨设备的 agent 才能调用 MCP。
- 公网部署时必须做到：HTTPS；每台设备或每个 agent 一个令牌；`actor` 中的设备部分由令牌决定，不信任入参。
- 当前代码只监听 `127.0.0.1`（`src/server/main.ts:28`），需要改成可配置。
- 现有的执行功能（ACP 派单、本机唤醒、macOS 选择目录）都绑定本机。服务器部署时只启用记录功能，执行功能关闭或留在本机。需要一个开关把两者分开。

## 11. 与现有代码的关系

- 旧的「项目记录」（`sync_project_records`，定时用正则扫描本机 `docs/spec`）和 agent 主动登记是两个真相来源，**已整体删除**，历史改用第 12 节的一次性导入。`src/server/records/` 只保留网页「添加项目」用的目录选择；旧库里的 `project_records` 表不再读取。
- 新建 `projects`、`items`、`task_records`、`record_events` 四张表（SQLite，沿用 `store.ts`），不复用执行用的 `tasks` / `runs` 表。
- 新工具在 `src/server/task-records/transport.ts` 注册到现有 MCP 入口（`src/server/transport/mcp.ts`）。
- 和《明庭 × x-dev-pipeline 融合方案》的关系：其中"导入器读文档、按分支读"的部分改为"agent 主动登记"；文档头部的 `> 明庭任务：` 改为写在底部；回执、报修单部分暂不实施，留到明庭开始管流程时再做。

## 12. 历史导入与 web 树状展示

### 12.1 触发时机（没有定时扫描）

- **添加项目时**导入一次：web 上选目录（复用 `directory-picker`）→ 读出全部 remote（没有 remote 直接报错）→ `resolve_project` → 扫描导入。
- **手动「补扫」按钮**：只**补缺**，新建明庭里还没有的事项和任务；已有记录的状态、摘要一律不动。
- 导入之后以明庭记录为准，文档里自报的状态不再回读。

### 12.2 导入器放在本地执行

服务器读不到各设备的文件，所以导入器是一个**在文档所在设备上运行的脚本**：

1. 调 `resolve_project` 拿到 project_id 和字段上限；
2. 读文档，生成导入计划，摘要按上限截断；
3. 调 `import_records` 把整份计划交给明庭，由服务端校验后写库。

- **脚本放在 x-mingting-tools skill 的 `scripts/` 下。**要导入的通常是别的项目，那台设备上不一定有明庭仓库，但都装了这个 skill。agent 走 F9 时用 `node` 直接运行，不需要 npm script。
- 明庭本机部署时，web 的「添加项目」「补扫」按钮也调用这一份脚本，脚本路径在 `config.yaml` 的 `records.importerPath` 里配置。
- 导入脚本不直接碰数据库，本机部署和服务器部署都走同一条路。

- **不回写文档**：导入时不往文档底部写 id。之后 agent 进到文档、发现底部没有 id，走 F2 登记，路径幂等会直接返回导入时建好的 id，这时再写进去。
- 扫描规则源于历史提交 `97816b8` 的原型，已用 big-rts 和明庭自身文档验证。正式扫描与 CLI 放在 [x-mingting-tools](../../.agents/skills/x-mingting-tools/references/task-records.md#f9-历史导入)，写库由明庭的 `import_records` 完成。

### 12.3 扫描规则

| 对象 | 规则 |
|---|---|
| 事项 | `docs/spec/**/spec.md`。标题取首个 `# `，摘要取标题后第一段 |
| 功能编号清单 | 取 spec.md 的 `## featNN` 标题；没有时取「功能正文」链接文档里的 `## A1`、`## H3` 这类标题。清单随事项存储 |
| 任务 | `tasks/<目录>/dev-checklist.md` 和 `tasks/*.md`；**排除 `evidence/` 和 README.md** |
| 任务标题 | 取「·」后的部分；后面是"开发清单"这类通用词时用目录名；单文件格式「任务：X」取 X |
| feats | 来源三种：全文链接锚点、头部与第一节的裸写（区间 `A1–A3`、`feat66/67` 要展开）、「场景回指」列。**只认功能编号清单里有的**，D1/T1/C2/R1 不收；别的模块的编号带前缀 |
| 摘要 | 依次取「本轮范围」、「目标」一节、头部之后第一段正文，按上限截断（默认 500 字） |
| 创建日期 | 依次取 `> 创建:`、`创建于`、行内的「创建：」、头部日期，最后取 git 首次提交日期 |
| 指标 | 任务目录下有 `evidence/coverage.json` 时，记覆盖率和测试结果 |

### 12.4 状态映射（任务都打上「来源：导入」标签）

| 头部状态行 | 导入为 |
|---|---|
| 已验收 / 已完成 / 验收通过 / 已验证 | 已验收（验收人：历史导入） |
| 同上，但同一行出现「未通」「未验」「🟡」 | **降为待验收**，写 warning |
| 待验证 / 待验收 / 已实现 | 待验收 |
| 进行中 | 进行中 |
| 待实现 / 未开始 / 待开始 | 待开始 |
| 没有状态行或写「未知」 | 按任务表各行推导（只数 `\| T` 开头的行，不数图例）：全部 🟢/✅ → 已验收；有 🔴/🟡 → 待验收；有 ▶️ 或已完成与未开始混在一起 → 进行中；全部 ⏳ → 待开始 |
| 以上都不适用 | 搁置，原因写进 warning，摘要照常取正文 |

实测结果：big-rts 3 个任务分别为已验收、待验收、待开始；明庭 30 个任务为已验收 22、待验收 3、搁置 5，其中只有 4 个确实没有功能编号引用。

### 12.5 web 树状展示

- 结构是**项目 → 事项 → 任务**；没有事项的任务直接挂在项目下面。「杂项」项目固定排在最后，里面的快记任务按时间倒序平铺，节点只显示标题、摘要和 refs。
- 任务节点显示：状态、期、feat、执行者、最后更新时间；导入来的任务带「导入」标签。
- 事项节点显示功能编号清单，以及哪些编号已经有任务覆盖。
- 已归档的事项默认收起。
- 点开任务看事件时间线和文档路径；有 GitHub remote 的项目，路径链接到 GitHub。

## 12.6 明庭改动清单

**第一阶段：本机可用（已完成）**

| # | 改什么 | 位置 |
|---|---|---|
| 1 | 四张表 | `src/server/storage/task-records-store.ts` |
| 2 | 共享 schema | `src/shared/task-records.ts` |
| 3 | 记录服务（状态规则、幂等、快记、批量导入、remote 规整） | `src/server/task-records/service.ts`、`remote.ts` |
| 4 | MCP 工具与描述 | `src/server/task-records/transport.ts` |
| 5 | 删除旧项目记录 | `src/server/records/`、`store.ts` |
| 6 | 导入脚本 | x-mingting-tools 的 `scripts/record-import/` |
| 6b | 记录配置 | `config.yaml` 的 `records` 段、`src/server/config.ts` |
| 7 | web 树状页面 | `src/web/project-records.tsx`、`src/server/task-records/browser.ts` |
| 8 | 测试 | `tests/task-records*.ts`、`tests/record-import.test.ts` |

**第二阶段：服务器部署、跨设备**

| # | 改什么 | 位置 | 说明 |
|---|---|---|---|
| 9 | 监听地址可配置 | `src/server/main.ts:28` | 现在写死 `127.0.0.1` |
| 10 | 本机守卫 | `src/server/transport/http-middleware.ts` | `localHttpGuard` 只放行本机来源地址和本机 Host，是最大的拦路点。加公网模式：放行配置的域名，MCP 和记录接口要求 Bearer 令牌 |
| 11 | 令牌与登录 | 新增设备令牌表 | actor 的设备部分由令牌推导；web 会话现在靠"只有本机能访问"来保证安全，公网部署须补登录 |
| 12 | 只记录模式 | `main.ts`、`transport/http.ts` | 开关打开时不启动连接器子进程，不挂 ACP、唤醒、目录选择路由 |
| 13 | HTTPS | 应用外 | Caddy 或 nginx 反向代理 |

**明庭仓库之外：**x-mingting-tools 交付 F0–F7、F9、F10 和推荐指标（F8 交出随第二阶段加回）；Codex 全局指令加一句触发规则；x-dev-pipeline 的解析器容忍文档底部「明庭记录」一节。

执行相关的 tasks / runs / 派单代码本期不动。

## 13. 本期不做

派单与调度、租约、执行者校验、读取文档内容、网页编辑记录、通知推送、回执与报修单、指标校验、项目合并操作。

## 14. 待讨论

1. ~~导入器最终删除还是保留~~ 已定：改造成一次性历史导入（第 12 节）。
2. ~~网页端展示范围~~ 已定：树状展示（12.5）。
3. token 指标如何采集：agent 从 session usage 中读取的方式，各 harness 不一样。另外，spec 讨论阶段（还没有任务时）消耗的 token 记到哪：给事项加 metrics，还是计入该期的第一个任务？
4. 令牌的发放与吊销流程（第一台设备如何拿到令牌）。
5. 漏记兜底：是否需要 session 结束时用 hook 提醒"有未登记的交付吗"？
6. 打回：独立验收（另一个 session 或 harness）没通过时怎么记录、怎么通知执行者。
7. 指定执行者：任务是否需要一个"留给谁做"的字段（如 `for: codex`），让 F3 能按设备或 harness 过滤。
