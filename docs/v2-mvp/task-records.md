# 明庭任务记录方案（v0.5，2026-11-29）

v0.5 变更：摘要上限改为 500 字，由服务端配置 `records.summaryMaxChars` 决定，`resolve_project` 把上限返回给调用方；新增批量导入工具 `import_records`；导入脚本正式版放进 x-mingting-tools skill。

v0.4 变更：新增「快记」——零散任务（如克隆仓库并总结）一次调用直接记成「已完成」，不需要文档、事项和验收；每个账号自带一个「杂项」项目。

v0.3 变更：新增第 12 节「历史导入与 web 树状展示」，导入器原型已用两份真实文档验证；定时扫描取消。

v0.2 变更：抢单和接手改为"发现有人在做就问用户"，由 skill 引导；暂不处理打回；新增 `get_task_record` 和 `branch` 字段；第 8 节改为 x-mingting-tools 的固定流程。

基于 KtKID/Mingting main@bb3a59c。本文给开发者实现用，未决事项见末尾「待讨论」。

## 1. 目标与边界

- 明庭只做**任务记录**：登记任务、记录状态、摘要、产物指标、验收结论。任务流程本身不经过明庭，明庭不派单、不调度、不读文档内容。
- 详情一律写在项目里的文档（spec、dev-checklist、报告等），明庭只存**摘要 + 文档相对路径**。
- 适用于所有类型的任务：开发、3D 模型、模型动作、查服务器状态、整理自媒体内容等。
- 约 90% 是本机使用，跨设备协作（A 登记、B 接单执行）约占 10%，需要兼容。
- 人一般不打开明庭看。有问题直接在 session 里跟 agent 说，由 agent 更新记录。

## 2. 原则

1. **业务 skill 不知道明庭。** 各个业务 skill（做模型、动作、开发管线等）不改动、不引用明庭，单独使用时照常运行。记账流程全部由 **x-mingting-tools** 规范；全局指令里只放一句触发规则（见第 8 节）。agent 不允许自己猜流程。
2. **冲突靠问用户，不靠工具裁决。** 工具只如实返回"现在是谁在做、从什么时候开始"，要不要接手由用户在 session 里决定。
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
| remotes[] | 规整后的 remote 地址列表，允许多个（应对仓库改名或迁移）；纯本地项目为空 |
| local_root | 没有 remote 时用本机路径识别，此类项目不支持跨设备 |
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
- 有任务处于 已接单 / 进行中 / 待验收 → **进行中**
- 有任务、且全部是 已验收 或 搁置 → **已完成**
- 没有任务 → **待开始**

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
| branch | 可空 | 文档所在分支；交给其他设备时必填 |
| summary | ≤ 摘要上限（默认 500 字） | 最新摘要 |
| assignee | 如 `codex@mac` | 当前执行者，格式 `harness@设备` |
| status | 见第 4 节 | 由最新事件推导 |
| metrics | ≤8 项键值对，键 ≤20 字，值 ≤40 字 | 产物关键指标，如 `面数: 3200`。每次更新按键覆盖、未传的键保留；token 在已验收时写最终值 |
| accepted_by | 可空 | `用户` / 验收 agent |
| acceptance_note | ≤100 字 | 一句话验收依据 |
| created_at | | 即文档里写的"开始"日期 |

### 3.4 事件 event（只追加）

`{task_id, seq, at, actor, from, to, summary?, metrics?, doc?}`。任务的当前 status、summary、metrics 都取自最新事件。

## 4. 任务状态

```
待开始 → 已接单(assignee) → 进行中 → 待验收 → 已验收
快记任务：创建即 已完成（终态，不经过上面任何一步）
                                              任意未完成状态 → 搁置
```

| 转换 | 谁来改 | 说明 |
|---|---|---|
| 待开始 → 已接单 | 任意 agent | 写入 assignee |
| 已接单 → 进行中 → 待验收 | assignee | 交付时带上摘要和 metrics |
| 待验收 → 已验收 | 任意 agent | 用户在 session 里说"可以了"后改；必须带 accepted_by 和 acceptance_note（跨设备时多半由别的 agent 来记） |
| 未完成 → 搁置 | 任意 agent | 用户说"先不做了" |
| **接手** | 非 assignee | 只有用户在 session 里同意后才做：带 `takeover: true`，assignee 换成自己，记一条"接手"事件，然后照常改状态 |

- **服务端不做抢单裁决**，只按上表校验。非 assignee 不带 takeover 去改执行中的状态时，返回 `conflict`，并附上当前 assignee、开始时间和摘要。agent 拿到 conflict 就按第 8 节的规则去问用户。
- **用户让 A 停下、换 B 接手：**B 带 takeover 接手就行，A 那边不用做任何事。
- **没有"打回"状态。** 用户在 session 里提的修改意见属于"待验收"阶段内部的来回，状态保持待验收，必要时更新摘要。独立验收没通过的情况暂不处理（见待讨论）。
- **已验收之后发现问题，**新建一个修复任务（`type: 修复`，`fixes: 原任务`，挂在同一事项下），原任务不重新打开。

## 5. MCP 工具

共 9 个。所有写操作都返回记录的当前完整快照，以及 `changed: true/false`（这次调用有没有真的改动记录）。

| 工具 | 入参 | 返回 | 幂等规则 |
|---|---|---|---|
| `resolve_project` | `git_remote?`（原始输出）, `local_root?`, `name?` | project + `limits` | 规整后的 remote（或 local_root）已存在则返回已有项目；不存在则新建。`limits` 是当前字段上限（如 `summary_max: 500`），调用方按它截断，见 5.1 |
| `record_item` | `project_id, title, summary, doc` | item | 同一 `project_id + doc` 已存在则返回已有事项 |
| `update_item` | `item_id, title?, summary?, doc?, archived?` | item | 值和当前一致时视为成功、不做改动 |
| `record_task` | `project_id, item_id?, title, type, phase?, feats?, fixes?, doc, branch?, summary, assignee?` | task | 同一 `project_id + doc` 已存在则返回已有任务。带 assignee 时直接创建为进行中（本地自己登记自己做，省两次调用）；不带则为待开始。挂到已归档事项下时，自动取消该事项的归档 |
| `quick_record` | `project_id?, title, summary, type?, refs?, actor` | task（已完成） | 快记：不传 project_id 就记到「杂项」项目。没有文档可做幂等，所以带一个 `request_id`（agent 生成）：同一个 request_id 重复提交返回同一条记录。创建后只允许改摘要和 refs，状态不能再改 |
| `update_task_record` | `task_id, to?, actor, takeover?, summary?, metrics?, accepted_by?, acceptance_note?, doc?, branch?` | task + changed | 目标状态和 actor 都与当前一致时返回 `changed: false`、不做改动（便于网络重试）；违反第 4 节规则时返回 `conflict` 和当前执行信息 |
| `list_task_records` | `project_id, item_id?, status?, include_archived?` | 列表（只含摘要字段），默认按最近更新排序、排除已验收 | 只读 |
| `get_task_record` | `task_id` | 任务完整记录 + 所属事项摘要 + 事件时间线 | 只读。接手或继续之前用它拿全部上下文，用户不用转述 |

| `import_records` | `project_id, plan`（导入脚本生成的事项和任务列表） | 新建数 / 已存在数 / 逐条结果 | 历史导入专用，一次提交整份计划。服务端逐条校验后写库，按「项目 + 文档路径」幂等，**只补缺**，已有记录一律不动。允许直接写入导入映射出的状态（如已验收、验收人「历史导入」），普通 `record_task` 不允许这样做 |

### 5.1 字段上限

- 上限只在服务端配置一处：`config.yaml` 的 `records.summaryMaxChars`，默认 500；标题 50 字、指标 8 项等其他上限同样放在 `records` 段。
- `resolve_project` 把当前上限放在返回的 `limits` 里。导入脚本、agent 写摘要前按它截断，超过一律截成「上限减 1 个字 + …」。
- 调用方连不上明庭时按默认 500 截断；服务端仍会校验，超长直接拒绝。改了配置之后，只要调用方是先 resolve 再提交，就不会出现两边不一致。

- 文档改名或挪位置：用 `update_item` / `update_task_record` 传入新的 `doc`。
- 错误信息要让 agent 能直接看懂下一步，例如"已被 codex@mac 接单"。

## 6. remote 地址规整（服务端负责）

agent 只传 `git remote get-url origin` 的原始输出，规整由明庭服务端统一完成，结果统一为"主机/路径"：

| 输入 | 规整后 |
|---|---|
| `https://github.com/KtKID/x-world-rts.git` | `github.com/ktkid/x-world-rts` |
| `git@github.com:KtKID/x-world-rts.git` | 同上 |
| `ssh://git@github.com:22/KtKID/x-world-rts` | 同上 |
| `https://user:token@github.com/KtKID/x-world-rts/` | 同上（**账号和令牌必须剥掉，不得存储或写入日志**） |
| `https://gitlab.com/group/sub/repo.git` | `gitlab.com/group/sub/repo`（完整保留 GitLab 子组路径） |

规则：去掉协议、账号或令牌、端口、末尾的 `.git` 和 `/`，再全部转成小写。上表要作为单元测试用例。

## 7. 本地文件约定

### 7.1 `.mingting`（项目根目录，不提交）

```json
{ "project_id": "P-3c1", "git_remote": "https://github.com/KtKID/x-world-rts" }
```

- 写进 `.git/info/exclude`，main 上不留痕迹（.gitignore 本身要提交，所以不用它）。
- 每次读取时，agent 拿 `git_remote` 和当前 origin 比对；不一致（仓库被复制或 fork）就重新调用 `resolve_project`。
- 文件丢了也没关系，用 remote 地址重新 resolve 就能生成。
- worktree：每个 worktree 各自 resolve（本来就幂等）；exclude 写到 `$(git rev-parse --git-common-dir)/info/exclude`，所有 worktree 共用这一份。
- **不要**放令牌和服务器地址：它们放在用户级配置里（`~/.config/mingting/config.json` 或环境变量）。也**不要**缓存事项和任务的 id、状态或摘要。

### 7.2 文档底部记录（提交进仓库）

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
- **去重以文档底部的 id 为主，路径幂等只是兜底：**文档底部已有 id，就不再登记，只做更新。读到 id 后先用 `get_task_record` 核对它记录的路径：
  - 路径一致：正常使用。
  - 路径不一致、记录里的原路径已经不存在：说明文档挪了位置，用 `update_task_record{doc}` 改成新路径。
  - 路径不一致、记录里的原路径仍然存在：说明是复制模板带过来的旧 id。删掉这一行，按新任务登记。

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
| "交给另一台设备做" | F8 交出 |
| "把这个项目的历史导入明庭" / "补扫一下" | F9 导入历史：在本设备运行 x-mingting-tools 自带的导入脚本（见 12.2），把导入报告的计数和 warnings 摘要告诉用户 |
| 做完一件没有交付文档、但有实际动作的零散任务（克隆、下载、查看、整理、发送），或用户说"记一下" | F10 快记 |

每个流程的第一步都是 **F0 定位项目**：读 `.mingting`，没有或 remote 对不上就调 `resolve_project`，写入 `.mingting` 并加进 exclude（见 7.1）。

### 8.2 各流程

**F1 登记事项：**文档底部已有事项 id 就跳过。否则调 `record_item`，在文档底部写「明庭记录」一节。

**F2 登记任务：**按 7.2 的去重规则检查文档底部。没有 id 就调 `record_task`（本 session 马上自己做的，带上 assignee），在 spec 底部表格加一行，在任务文档底部写一行。

**F3 查看项目最新任务：**
1. 调 `list_task_records{project_id}`（按最近更新排序，排除已验收）。
2. 给用户看一个短列表：任务 ID、标题、状态、执行者、最后更新时间。
3. 只有一个待开始的任务时，直接问"要接 T-xx 吗？"；有多个时，让用户挑。**不自己替用户挑。**

**F4 接单或继续：**
1. 调 `get_task_record{task_id}` 拿到完整记录和时间线。
2. 文档不在本地或不是最新：按记录里的 branch 执行 `git fetch` 并切过去，读文档（任务文档 + 所属 spec）。
3. 看状态：
   - 待开始 → 改成已接单，再改成进行中，开工。
   - 已接单 / 进行中，执行者是别人 → **停下来问用户**："T-xx 正由 codex@linux 在做（从某时开始，摘要……），要接手吗？"用户同意才带 `takeover: true` 接手。
   - 执行者就是自己这个 actor，但不是本 session 接的单（返回 `changed: false`）→ 同样先问用户："这个任务记录在本设备的另一个 session 名下，要在这里继续吗？"
   - 待验收 → 告诉用户正在等确认，问是继续修改还是验收。
   - 已验收 / 搁置 → 告诉用户状态；要改动就走 F2，新建修复任务。

**F5 交付：**改成待验收，带上一句话摘要和推荐指标（见 8.3）。详细结果写在任务文档里。

**F6 验收：**改成已验收，带 `accepted_by: 用户` 和一句话依据，并把 token 指标的最终值写进去。谁在当前 session 都可以记，不要求是执行者。

**F7 搁置：**改成搁置，摘要写原因。

**F8 交出：**推送文档所在的分支 → 用 `update_task_record{branch}` 写入分支 → 状态保持或放回待开始 → 告诉用户"到另一台设备上说'做 T-xx'就行"。

**F10 快记：**
1. 什么时候记：做了实际动作（克隆、下载、查服务器、整理文件、发东西）才记，纯问答不记；用户说"记一下"就一定记。
2. 记到哪个项目：当前目录是已登记的项目仓库，就记到这个项目；否则不传 project_id，记到「杂项」。
3. 任务做完后调一次 `quick_record`：标题 ≤50 字，摘要不超过上限（默认 500 字，写结论，不写过程），refs 放被处理对象的地址（如仓库 URL）。
4. 不往任何文件写 id，也不再更新状态。告诉用户一句"已记到明庭 T-xx"。
5. 明庭连不上就跳过，不补记。快记只是留个记录，丢一条也可以接受。

例：用户说"克隆 KtKID/foo 看看是干什么的"。agent 克隆、读代码、回答用户，然后调 `quick_record{title:"克隆并总结 KtKID/foo", summary:"一个 xx 工具，核心是……，依赖……", refs:["https://github.com/KtKID/foo"]}`，拿到 T-0a12，状态是已完成。

### 8.3 通用规则

- 明庭连不上：照常干活，文档底部先不写 id，下次进到这个文档时（底部没有 id）再补登记。**例外：**F4 接别人的任务、F8 交出，这两个必须在线完成，连不上就告诉用户。
- 工具返回 `conflict` 时，不重试、不绕开，把返回的执行信息原样转给用户，让用户决定。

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

**第 0 步（每个项目一次）：** agent 读不到 `.mingting` → `resolve_project{git_remote: <origin>}` → `P-3c1`，写入 `.mingting`。

**1 期：**
1. 用户确认 spec 后 → `record_item{P-3c1, "投石车单位", doc: spec.md}` → `I-7f3a`，写到 spec 底部。
2. 拆出两个任务 → `record_task{item: I-7f3a, phase: 1, feats: [feat01], doc: tasks/model/dev-checklist.md}` → `T-01`；同样得到 `T-02`。写到 spec 底部表格和各自的 checklist 底部。
3. 同一个 session 马上自己做 T-01，所以 T-01 登记时带了 `assignee: claude-code@mac`，直接是进行中。T-02 留给别的 session：那边用户说"做 T-02"→ 走 F4 → 待开始 → 已接单 → 进行中。
4. 进行中 → 待验收（摘要："三机位渲染已和效果图并排"，metrics：`面数 3200, 贴图 2, tokens…`）。
5. 用户在 session 里确认 → 已验收（accepted_by: 用户）。T-01、T-02 都验收后，事项推导为已完成。

**2 期：** 读 spec 底部，事项已存在，不再登记 → spec 追加 feat03 → `record_task{item: I-7f3a, phase: 2, feats: [feat03]}` → `T-03`，事项自动回到进行中。

**修复：** 已交付的 T-02 被发现有穿模 → `record_task{item: I-7f3a, phase: 2, type: 修复, fixes: T-02, feats: [feat02]}` → `T-04`。

**跨设备：**
1. A 登记 T-05 → 用户说"交给 linux 那台做" → F8：推送分支 `feat/catapult-crew`，写入 branch，保持待开始。
2. 用户在 B 上说"去明庭看看" → F3 → 列表里只有 T-05 是待开始 → B 问"要接 T-05 吗？" → 用户说"接"。
3. F4：`get_task_record` → fetch 并切到 `feat/catapult-crew` → 读文档 → 接单 → 进行中 → 完成、推送 → 待验收。
4. 用户回到 A 说"T-05 看一下" → F4：状态是待验收 → A 拉分支给用户看 → 用户说"可以了" → F6：A 记已验收（A 不是执行者，也允许）。

**中途换人：**A 正在做 T-06，用户让 A 停下 → 到 B 上说"做 T-06" → F4 发现执行者是 A → B 问用户 → 用户确认 → B 带 takeover 接手。

**事项归档：** spec 不再迭代 → `update_item{I-7f3a, archived: true}`；以后在它下面登记新任务，会自动取消归档。

## 10. 部署

- 明庭需要能部署到服务器、从公网访问，这样跨设备的 agent 才能调用 MCP。
- 公网部署时必须做到：HTTPS；每台设备或每个 agent 一个令牌；`actor` 中的设备部分由令牌决定，不信任入参。
- 当前代码只监听 `127.0.0.1`（`src/server/main.ts:28`），需要改成可配置。
- 现有的执行功能（ACP 派单、本机唤醒、macOS 选择目录）都绑定本机。服务器部署时只启用记录功能，执行功能关闭或留在本机。需要一个开关把两者分开。

## 11. 与现有代码的关系（bb3a59c）

- 现有「项目记录」（`src/server/records/`，`sync_project_records`）是拉取式的：定时用正则扫描本机 `docs/spec`。部署到服务器后无法扫描各设备的本地目录，而且和 agent 主动登记形成两个真相来源。**定时扫描取消**，改造成第 12 节的一次性历史导入。
- 新建 `projects`、`items`、`task_records`、`record_events` 四张表（SQLite，沿用 `store.ts`），不复用执行用的 `tasks` / `runs` 表。
- 新工具按 `registerRecordTools` 的方式注册到现有 MCP 入口（`src/server/transport/mcp.ts`）。
- 状态名称可参考 `src/shared/project-records.ts` 中的 `recordPhaseSchema`，但状态集合按本文第 4 节。
- 和《明庭 × x-dev-pipeline 融合方案》的关系：其中"导入器读文档、按分支读"的部分改为"agent 主动登记"；文档头部的 `> 明庭任务：` 改为写在底部；回执、报修单部分暂不实施，留到明庭开始管流程时再做。

## 12. 历史导入与 web 树状展示

### 12.1 触发时机（没有定时扫描）

- **添加项目时**导入一次：web 上选目录（复用 `directory-picker`、`projectDirectoryFromGit` 读出 remote）→ `resolve_project` → 扫描导入。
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
- 原型：明庭仓库的 `scripts/record-import/`（零依赖 Node 脚本，30 个用例），用 big-rts 的 city-building 和明庭自身 docs 两份真实文档验证通过。原型的 `store.mjs` 自带一个本地库，只用来验证扫描规则；正式版以 `scan.mjs` 和 `normalize-remote.mjs` 为基础迁进 skill，改成调用 `import_records`，迁移完成后删掉原型。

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
| 已完成 / 验收通过 / 已验证 | 已验收（验收人：历史导入） |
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

## 12.6 明庭改动清单（按实现顺序）

**第一阶段：本机可用**

| # | 改什么 | 位置 | 说明 |
|---|---|---|---|
| 1 | 新增四张表 | `src/server/storage/store.ts` | projects / items / task_records / record_events（事件只追加），移植原型 `store.mjs` |
| 2 | 共享 schema | 新建 `src/shared/task-records.ts` | zod 定义状态枚举、字段上限、9 个工具的入参和出参 |
| 3 | 记录服务 | `src/server/records/` 新 service | 第 5 节 9 个操作（含 takeover、conflict、changed、快记、批量导入），上限读 `records` 配置；账号初始化时建好「杂项」项目；remote 规整移植原型 `normalize-remote` |
| 4 | MCP 工具 | `src/server/records/transport.ts` | `registerRecordTools` 改注册新工具（含 `import_records`，`resolve_project` 返回 `limits`），`sync_project_records` 下线 |
| 5 | 去掉定时扫描 | `src/server/records/service.ts` | 删掉 `ProjectRecords` 的 `setInterval`；旧 `project_records` 表弃用，历史用新导入器重导 |
| 6 | 导入脚本正式版 | x-mingting-tools 的 `scripts/` | 以原型 `scan.mjs`、`normalize-remote.mjs` 为基础，写库改为调 `import_records`；完成后删除明庭仓库里的原型 |
| 6b | 记录配置 | `config.yaml`、`src/server/config.ts` | 新增 `records` 段：`summaryMaxChars`（默认 500）等字段上限，以及本机部署用的 `importerPath` |
| 7 | web 树状页面 | `src/web/project-records.tsx`、`browser-api/router.ts` | 按 12.5 改；加"添加项目""补扫"按钮和读取路由 |
| 8 | 测试 | `tests/project-records*.ts` | 换成新服务、MCP 工具和导入的用例 |

**第二阶段：服务器部署、跨设备**

| # | 改什么 | 位置 | 说明 |
|---|---|---|---|
| 9 | 监听地址可配置 | `src/server/main.ts:28` | 现在写死 `127.0.0.1` |
| 10 | 本机守卫 | `src/server/transport/http-middleware.ts` | `localHttpGuard` 只放行本机来源地址和本机 Host，是最大的拦路点。加公网模式：放行配置的域名，MCP 和记录接口要求 Bearer 令牌 |
| 11 | 令牌与登录 | 新增设备令牌表 | actor 的设备部分由令牌推导；web 会话现在靠"只有本机能访问"来保证安全，公网部署须补登录 |
| 12 | 只记录模式 | `main.ts`、`transport/http.ts` | 开关打开时不启动连接器子进程，不挂 ACP、唤醒、目录选择路由 |
| 13 | HTTPS | 应用外 | Caddy 或 nginx 反向代理 |

**明庭仓库之外：**x-mingting-tools 写入 F0–F9 和推荐指标；各 harness 全局指令加一句触发规则；x-dev-pipeline 的解析器容忍文档底部「明庭记录」一节。

执行相关的 tasks / runs / 派单代码本期不动。

## 13. 本期不做

派单与调度、租约、读取文档内容、网页编辑记录、通知推送、回执与报修单、指标校验。

## 14. 待讨论

1. ~~导入器最终删除还是保留~~ 已定：改造成一次性历史导入（第 12 节）。
2. ~~网页端展示范围~~ 已定：树状展示（12.5）。
3. token 指标如何采集：agent 从 session usage 中读取的方式，各 harness 不一样。另外，spec 讨论阶段（还没有任务时）消耗的 token 记到哪：给事项加 metrics，还是计入该期的第一个任务？
4. 令牌的发放与吊销流程（第一台设备如何拿到令牌）。
5. 漏记兜底：是否需要 session 结束时用 hook 提醒"有未登记的交付吗"？
6. 打回：独立验收（另一个 session 或 harness）没通过时怎么记录、怎么通知执行者。
7. 指定执行者：任务是否需要一个"留给谁做"的字段（如 `for: codex`），让 F3 能按设备或 harness 过滤。
