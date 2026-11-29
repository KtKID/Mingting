# 历史导入器（record-import）

> 草稿，待用户检查。

## 功能描述

这个目录里的脚本，把一个项目里已经写好的开发文档（`docs/spec` 下的 spec 和 task）读一遍，变成明庭里的「事项」和「任务」记录，让以前做过的工作也能在明庭里查到。

使用场景：添加一个项目时导入一次；之后需要时再补扫一次，补上明庭里还没有的记录。

重要限制：

- 只读文档，不改文档，也不改项目的 git 状态。
- 只补缺：同一个库再次导入，已有的事项和任务不会被改动，状态和摘要都保留。
- 现在是命令行原型，要在能读到文档的那台机器上运行。还没有接入网页按钮，也没有写进明庭的正式数据库（见「待确认」）。

## 设计理念

**导入器在文档所在的机器上运行。** 明庭服务器读不到各台设备的本地文件，所以读文档的事交给那台设备上的脚本，读完再把结果写进记录库。本机部署时网页直接调用它，服务器部署时由 agent 在那台设备上运行，两种情况用同一份代码。之前「定时扫描」的做法取消了，改成一次性导入，见 [第 12.2 节](../../docs/v2-mvp/task-records.md#122-导入器放在本地执行) 和 [第 11 节](../../docs/v2-mvp/task-records.md#11-与现有代码的关系bb3a59c)。

**一次性导入，之后只补缺。** 添加项目时导入一次；补扫只新建明庭里还没有的事项和任务。导入之后以明庭记录为准，文档里自己写的状态不再回读，见 [第 12.1 节](../../docs/v2-mvp/task-records.md#121-触发时机没有定时扫描)。

**导入器不回写文档。** 导入时不往文档底部写 id。之后 agent 再登记这份文档时，靠「同一项目、同一文档路径」的幂等规则找回导入时建好的记录，再把 id 写进去，见 [第 12.2 节](../../docs/v2-mvp/task-records.md#122-导入器放在本地执行)。

**幂等靠「项目 + 文档路径」。** 「幂等」指同一件事做一次和做多次结果一样。数据库里每条事项和任务都用「项目 + 文档路径」作为唯一键，重复导入不会多出记录，这是 [第 2 节原则 6](../../docs/v2-mvp/task-records.md#2-原则) 的落地。

**先算计划，再写库。** 扫描只生成一份导入计划，不写任何东西。`--dry-run` 直接打印计划，正式导入时才写库。好处是能先看结果再动手；代价是文件很多时，整份计划要先放进内存。（可能的考虑，待确认。）

**状态按规则推导一次。** 文档里的状态行、任务表的符号（如 🟢、▶️、⏳）按映射规则转成六个状态之一，映射细节见 [第 12.4 节](../../docs/v2-mvp/task-records.md#124-状态映射任务都打上来源导入标签)。认不出的情况不报错，而是导入为「搁置」并写一条 warning（提醒）。

**历史只追加。** 每个任务的变化记在事件表里，事件只能加、不能改或删，数据库触发器（自动执行的检查规则）会拦住修改。这符合 [第 2 节原则 5](../../docs/v2-mvp/task-records.md#2-原则) 和 [第 3.4 节](../../docs/v2-mvp/task-records.md#34-事件-event只追加)。

**零依赖。** 只用 Node 自带的模块，不需要 `npm install`。数据库用的是 Node 自带的 `node:sqlite`，它把数据库放在一个文件里。Node 22 下这个模块还是实验功能，运行时会打印一行 ExperimentalWarning，不影响结果。方案 [第 12.2 节](../../docs/v2-mvp/task-records.md#122-导入器放在本地执行) 也写明原型是零依赖脚本。

## 使用方式

前提：Node 22。在仓库根目录运行，不需要安装任何东西。

最短路径（以明庭仓库自己为例，数据库放在 `/tmp` 下）：

```bash
# 1. 只看导入计划，不写库
node scripts/record-import/import.mjs . --db /tmp/record-import-demo/mingting.db --dry-run

# 2. 正式导入一次
node scripts/record-import/import.mjs . --db /tmp/record-import-demo/mingting.db

# 3. 再导入一次，验证补扫只补缺
node scripts/record-import/import.mjs . --db /tmp/record-import-demo/mingting.db
```

实际运行的结果：

- **第 1 步（dry-run）**：打印 JSON 计划，顶层有 `project`、`items`、`tasks`、`warnings` 四个字段。明庭仓库得到 10 个事项、30 个任务，共 42 条 warning。任务状态分布为已验收 22、待验收 3、搁置 5。
- **第 2 步（正式导入）**：打印 JSON 报告，顶层有 `project`、`items`、`tasks`、`warnings`。`project.created` 为 `true`；`items.created` 为 10，`tasks.created` 为 30。`tasks.list` 里每条有 `id`、`changed`、`title`、`status`、`phase`、`feats`、`doc`、`metrics`、`summary`。
- **第 3 步（再导入）**：`project.created` 为 `false`，`items.created` 和 `tasks.created` 都为 0，`items.existing` 为 10，`tasks.existing` 为 30。这说明补扫没有新建也没有改动任何记录。

调用方可以直接引用模块，最小示例：

```js
import { scanProject } from './scan.mjs';
import { RecordStore } from './store.mjs';
import { runImport } from './import.mjs';

const store = new RecordStore('/tmp/record-import-demo/mingting.db');
const report = runImport(store, scanProject('/path/to/project'));
store.close();
```

失败处理：

- 不加 `--dry-run` 又没有 `--db`：打印用法，退出码为 2。
- 项目目录不存在：程序以未捕获的错误退出，退出码为 1，错误信息里写着「项目目录不存在」。原型没有另做友好提示。
- 项目里没有 `docs/spec`：不报错，返回空计划。
- 数据库所在的目录不存在：会自动创建。

测试：

```bash
node --test 'scripts/record-import/*.test.mjs'
RECORD_IMPORT_BIGRTS=/path/to/big-rts node --test 'scripts/record-import/*.test.mjs'
```

不设变量时，29 个用例中 22 个通过，7 个 big-rts 用例 skip（跳过），并在 skip 说明里写明要设哪个变量。设了变量后 29 个全部运行。

## 代码说明

本目录有 5 个文件：4 个脚本和 1 个测试文件，没有子目录。

配合方式：[import.mjs](./import.mjs) 是入口，先调用 [scan.mjs](./scan.mjs) 生成计划，再通过 [store.mjs](./store.mjs) 写库。[store.mjs](./store.mjs) 用 [normalize-remote.mjs](./normalize-remote.mjs) 把远程地址整理成项目的唯一键，[scan.mjs](./scan.mjs) 也用它的 `stripCredentials` 去掉地址里的账号令牌。测试文件调用以上全部模块。

### normalize-remote.mjs

**功能**：把 git 远程地址（仓库在网上的地址，如 `git@github.com:KtKID/x.git`）整理成统一写法 `github.com/ktkid/x`，让同一个仓库的不同写法被认作同一个项目。由 `store.mjs` 的 `resolveProject` 调用。

**实现原理**：收到一个字符串，先去掉首尾空白。如果是 `协议://` 的写法，去掉协议，去掉最后一个 `@` 之前的账号和令牌，再去掉端口号。如果是 `git@主机:路径` 的写法，用正则取出主机和路径。然后去掉路径首尾的 `/` 和末尾的 `.git`，主机和路径都转成小写，返回「主机/路径」。

**设计取舍**：统一成小写、去掉 `.git`，https 和 ssh 两种写法就能对上。代价是大小写不同的两个仓库会被当成同一个（GitHub 的账号和仓库名本身不区分大小写，这是推导的理由，待确认）。账号和令牌在结果里一律去掉，项目的唯一键不会因为凭据不同而变化，也不会泄露凭据。GitLab 的子组路径要完整保留，所以不能只取最后两段。

#### 关键函数

| 函数 | 负责什么 | 主要输入和结果 | 关键处理或限制 |
|---|---|---|---|
| [`normalizeRemote`](./normalize-remote.mjs#L15) | 把远程地址整理成「主机/路径」小写形式 | 输入原始地址字符串，返回如 `github.com/ktkid/x-world-rts` | 空串或解析不了时抛错；错误信息里的令牌先替换成 `***` |
| [`stripCredentials`](./normalize-remote.mjs#L62) | 去掉 URL 里的账号和令牌，用于保存原始配置值 | 输入原始地址，返回去掉 `用户:令牌@` 的字符串 | 只处理 `协议://` 的写法；scp 写法原样返回 |
| [`redact`](./normalize-remote.mjs#L11) | 报错信息中把 `//用户:令牌@` 替换成 `//***@` | 输入原始地址，返回脱敏后的字符串 | 只用于报错信息，不影响返回值 |

### store.mjs

**功能**：把项目、事项、任务和事件保存到 SQLite 数据库（一种放在单个文件里的数据库）中，写入前检查字段长度和状态。导入器和测试都通过它写库。它对应方案 [第 3 节](../../docs/v2-mvp/task-records.md#3-数据模型) 的四张表，但只是原型。

**实现原理**：`RecordStore` 创建时打开数据库（可以是文件，也可以是 `':memory:'` 内存库），开启外键，建好 `projects`、`items`、`task_records`、`record_events` 四张表。写入一条记录的流程是：

1. 确认项目存在。
2. 按字检查字段（中文一个字算 1）：标题不超过 50 字，摘要不超过 200 字，指标最多 8 项，键不超过 20 字，值不超过 40 字。状态必须是六个合法值之一。
3. 按「项目 + 文档路径」查找。找到就原样返回，`changed` 为 `false`，不改任何字段。
4. 找不到就在一个事务（一组写入要么全部成功，要么全部不生效）里插入记录，并写一条「新建」事件。事件的操作人默认是 `system`，导入时是 `导入`。

ID 由前缀（`P`、`I`、`T`）加 4 位随机字符组成，撞号时最多重试 50 次。

**设计取舍**：幂等靠「项目 + 文档路径」，不靠 ID，所以重跑导入不会产生重复记录。事件表用触发器禁止修改和删除，任务的状态由事件推导，历史完整可追溯。代价是字段超长直接抛错，不做截断，调用方要先整理好内容（导入器的做法见 `scan.mjs`）。这个库是单机文件，适合原型；正式版要移植进 `src/server/storage/store.ts`，见 [第 12.6 节](../../docs/v2-mvp/task-records.md#126-明庭改动清单按实现顺序) 第 1 条和「待确认」。

#### 关键函数

| 函数 | 负责什么 | 主要输入和结果 | 关键处理或限制 |
|---|---|---|---|
| [`RecordStore`（构造）](./store.mjs#L175) | 打开数据库并建表 | 输入数据库路径或 `':memory:'`；文件路径的目录会自动创建 | 每次构造都执行一遍建表语句，表已存在时不重复建 |
| [`close`](./store.mjs#L182) | 关闭数据库 | 无 | 导入结束后必须调用 |
| [`tx`](./store.mjs#L187) | 把一组写入包在事务里 | 输入回调函数；成功则提交，出错则回滚并把错误抛出 | 使用 `BEGIN IMMEDIATE`，写入时直接加锁 |
| [`resolveProject`](./store.mjs#L200) | 按规整后的远程地址找项目，没有就新建 | 输入 `gitRemote` 或 `localRoot`，返回项目和 `created` 标志 | 没有远程时用 `local:<根目录>` 作为唯一键；名称默认取目录名；两者都没有时抛错 |
| [`requireProject`](./store.mjs#L222) | 确认项目存在 | 输入项目 ID | 不存在时抛「项目不存在」 |
| [`recordItem`](./store.mjs#L228) | 登记一个事项 | 输入项目 ID、标题、摘要、文档路径，返回事项和 `changed` | 「项目 + 文档路径」已存在则原样返回，`changed` 为 `false` |
| [`recordTask`](./store.mjs#L248) | 登记一个任务，并写第一条事件 | 输入项目 ID、事项 ID、标题、类型、期、feats、文档路径、状态等，返回任务和 `changed` | 同一项目同一文档已存在则不改任何字段；`feats` 必须是字符串数组；事项必须属于同一项目；状态默认「待开始」 |
| [`updateTask`](./store.mjs#L329) | 给任务追加一条事件并更新状态和指标 | 输入任务 ID、`to`（新状态）、`actor`（操作人）、摘要、指标 | 供测试和后续流程用；指标按键合并；摘要只记在事件里，不改任务的描述字段 |
| [`getTask`](./store.mjs#L352) | 取一个任务及其完整事件时间线 | 输入任务 ID，返回任务对象（含 `events` 数组）或 `null` | 事件按写入顺序排列 |
| [`listTasks`](./store.mjs#L369) | 列出项目下的全部任务 | 输入项目 ID，返回任务数组 | 按写入顺序返回 |
| [`listItems`](./store.mjs#L376) | 列出项目下的全部事项 | 输入项目 ID，返回事项数组 | 按写入顺序返回 |

小型辅助函数（不单列）：`checkText`、`checkStatus`、`checkMetrics` 分别做字数、状态和指标检查，超出上限时抛错；`newId` 生成随机 ID；`taskFromRow` 等把数据库行转成普通对象。

### scan.mjs

**功能**：读一遍项目目录，找出 `docs/spec` 下的 `spec.md`（事项）和各模块 `tasks` 目录下的任务文档，生成导入计划。它只读文件，不写任何东西；git 只执行两个只读命令（`config --get` 和 `log`）。`import.mjs` 的 dry-run 和正式导入都从这里开始。

**实现原理**：按顺序做这几件事：

1. 扫描 `docs/spec` 下的所有 `spec.md`，跳过 `evidence`、`node_modules`、`.git`。每个 spec 生成一个事项：标题取第一个 `#` 标题，摘要取标题后的第一段（截到 200 字）。功能编号清单取 `## featNN` 标题；没有的话，去「功能正文」链接的文档里找 `## A1` 这类标题。
2. 对每个 `tasks` 目录，子目录里的 `dev-checklist.md` 和单个 `.md` 任务文件各生成一个任务。`README.md` 跳过。
3. 解析任务标题：取「·」后面的部分；后面是「开发清单」这类通用词时用目录名。
4. 解析状态：先看头部前 30 行的「> 状态」行，按映射规则转成六个状态之一；没有或写「未知」时，按任务表的符号推导；认不出就导入为「搁置」。状态是「已完成」但同一行出现「未通」「未验」或 🟡 时，降为「待验收」。
5. 解析期（头部的 `N 期`）、创建日期（多种写法，最后才用 git 首次提交的日期）、归属的 spec（头部的 `> spec:` 行，没有则用同模块的 `spec.md`）。
6. 抽取功能编号 feats：来源有三种，全文链接的锚点、头部和第一节里的裸写、任务表的「场景回指」列。只收功能编号清单里有的编号，别的模块的编号带上模块前缀。
7. 摘要按「本轮范围」、「目标」一节、头部之后第一段正文的顺序取，截到 200 字。第一段是表格时留空并写 warning。
8. 指标：任务目录下有 `evidence/coverage.json` 时，记下覆盖率和测试结果。
9. 任务按文档路径排序，返回 `{ project, items, tasks, warnings }`。

**设计取舍**：规则全部从文件内容推断，不改文件，所以可以反复运行。格式有偏差时，不停下来报错，而是写 warning，让用户看到并判断，这是方案 [第 12.3 节](../../docs/v2-mvp/task-records.md#123-扫描规则) 和 [第 12.4 节](../../docs/v2-mvp/task-records.md#124-状态映射任务都打上来源导入标签) 的做法。只收清单里的编号，`D1`、`T1` 这类内部步骤号就不会被误当成功能，这也是第 12.3 节的规定。代价是规则多、文档格式一变就可能要调整。

#### 关键函数

| 函数 | 负责什么 | 主要输入和结果 | 关键处理或限制 |
|---|---|---|---|
| [`scanProject`](./scan.mjs#L363) | 扫描项目，生成导入计划 | 输入项目根目录，返回 `{ project, items, tasks, warnings }` | 项目目录不存在时抛错；没有 `docs/spec` 时返回空计划 |
| [`parseTask`](./scan.mjs#L477) | 解析一个任务文件，得到任务计划项 | 输入文件路径和上下文，返回任务对象（标题、状态、feats、摘要等） | 所有警告直接写进共享的 warnings；状态和摘要的降级规则在这里执行 |
| [`computeFeats`](./scan.mjs#L273) | 从链接、正文和场景回指列抽出功能编号 | 输入任务文档的内容，返回编号集合 | 只收功能编号清单里的编号；编号不在清单里时写 warning，不收录 |
| [`featureListOf`](./scan.mjs#L223) | 得到一个事项的功能编号清单 | 输入 spec 的行，返回编号数组和功能正文文档列表 | 先看 `## featNN` 标题；没有时才去功能正文链接的文档里找 |
| [`mapStatus`](./scan.mjs#L151) | 把状态行的文字映射成六个状态之一 | 输入状态文字，返回 `{ status, accepted }` 或 `null` | 「已验证」「已完成」映射为已验收；「已实现」映射为待验收；认不出返回 `null` |
| [`deriveFromTable`](./scan.mjs#L171) | 没有状态行时，按任务表的符号推导状态 | 输入状态列的单元格，返回状态和一行统计摘要或 `null` | 全部 🟢 或 ✅ 为已验收；有 🔴 或 🟡 为待验收；有 ▶️，或已完成与待开始混在一起为进行中；只有 ⏳ 为待开始；其余返回 `null`，由调用方按搁置处理 |
| [`titleOf`](./scan.mjs#L465) | 从一级标题得到任务标题 | 输入标题文字、文件类型、目录名，返回标题 | 「·」后为空或是通用词时用目录名；单文件的「任务：X」取 X；最多 50 字 |
| [`readMetrics`](./scan.mjs#L186) | 读取覆盖率和测试结果 | 输入 `coverage.json` 的路径，返回指标对象 | 文件不存在返回空对象；解析失败写 warning 并返回空对象 |
| [`readTaskTables`](./scan.mjs#L129) | 解析文件里的表格，只保留任务行 | 输入文件的行，返回表头和任务行 | 只保留以 T 开头的行，分隔行跳过 |
| [`collect`](./scan.mjs#L65) | 递归列出目录下的文件和子目录 | 输入绝对路径，返回文件和目录列表 | 跳过 `evidence`、`node_modules`、`.git` |
| [`readGitRemote`](./scan.mjs#L37) | 读取远程地址，去掉凭据 | 输入项目根目录，返回地址或 `null` | 只执行 `git config --get`；没有远程或不是 git 仓库时返回 `null` |
| [`readGitFirstAdded`](./scan.mjs#L50) | 读取文档第一次进入 git 的日期 | 输入根目录和文档路径，返回日期或 `null` | 只执行 `git log`，是创建日期的最后兜底 |

小型辅助函数（不单列）：`clipSummary`（摘要截到 200 字，超出时以「…」结尾）、`clipTitle`（标题截到 50 字）、`firstParagraph`、`paragraphAt`、`bodyFirstParagraph`（取正文段落，遇到表格时报告）、`extractLinks`（取 Markdown 链接，外部链接跳过）、`buildCtx`（建立事项查找表）、`bareSectionText`（取头部和第一个 `##` 小节的文字）、`symbolKind`（判断一个单元格的符号）、`firstHeadingIndex`（找第一个一级标题）。

### import.mjs

**功能**：命令行入口，格式为 `node import.mjs <项目根目录> --db <数据库路径> [--dry-run]`。同时导出 `runImport`，供测试和其他调用方直接使用。

**实现原理**：`runImport(store, plan)` 按下面的顺序写库：

1. 调用 `resolveProject` 找到或新建项目。
2. 逐个事项调用 `recordItem`，记下「文档路径 → 事项 ID」的对应。
3. 逐个任务调用 `recordTask`。任务所属事项的文档路径换成事项 ID，找不到就挂空。
4. 返回报告：项目信息，事项和任务各自的新建数、已有数和明细，以及 warnings。

`main` 先解析参数。加了 `--dry-run` 就只扫描并把计划打印出来；否则必须有 `--db`，然后打开 `RecordStore`，调用 `runImport`，打印报告，最后关库。

**设计取舍**：命令行和 `runImport` 分开，测试可以直接用内存库调用 `runImport`，不用起子进程。事项先写、任务后写，保证任务能找到所属事项。整体没有放进一个大事务，每条任务各自是一个事务；中途失败时，前面已经写好的记录保留，再跑一次因为幂等会把剩下的补上（这是从代码推出的做法，可能的考虑，待确认）。

#### 关键函数

| 函数 | 负责什么 | 主要输入和结果 | 关键处理或限制 |
|---|---|---|---|
| [`runImport`](./import.mjs#L11) | 把导入计划写进库，返回报告 | 输入 store 和计划，返回 `{ project, items, tasks, warnings }` | 按「项目、事项、任务」的顺序写入；每项记录 `created`、`existing` 计数 |
| [`parseArgs`](./import.mjs#L73) | 解析命令行参数 | 输入参数数组，返回 `{ root, db, dryRun }` | 出现多余的位置参数时抛错 |
| [`main`](./import.mjs#L85) | 命令行主流程 | 读取命令行参数，输出 JSON | 参数错误退出码为 2；非 dry-run 没有 `--db` 时退出码为 2 |

### record-import.test.mjs

**功能**：用 Node 自带的 `node:test` 运行的测试，共 29 个用例。覆盖五个方面：远程地址规整；字段上限和只追加规则；导入时的状态、feats 和摘要规则；幂等补扫；用临时项目测试的推导规则；明庭仓库自身的文档样本。big-rts 样本只在设了环境变量时运行。

**实现原理**：文件开头用 `import.meta.url` 算出仓库根目录（往上两级）。big-rts 的路径取自环境变量 `RECORD_IMPORT_BIGRTS`，设了且是目录才运行，否则相关 7 个用例 skip。临时项目由 `makeProject` 在临时目录里写出 spec 和任务文件，临时目录由 `makeTempDir` 登记，测试结束时由 `after` 钩子删除。数据库全部用 `':memory:'`，不落盘。

**设计取舍**：big-rts 不提交进本仓库，所以用环境变量指路，不写死路径。明庭样本是仓库里真实存在的文档，它的断言依赖当前文档的内容（比如 task-codex-settings 的状态），文档改了，这些断言可能要跟着改。这是为了用真实文档检验导入规则付出的代价。

#### 关键函数

| 函数 | 负责什么 | 主要输入和结果 | 关键处理或限制 |
|---|---|---|---|
| [`makeTempDir`](./record-import.test.mjs#L35) | 创建一个临时目录，并登记到清理列表 | 输入标签，返回目录路径 | 目录在 `after` 钩子中统一删除 |
| [`makeProject`](./record-import.test.mjs#L254) | 造一个只含一个模块的临时项目 | 输入「文件名 → 内容」的对象，返回项目根目录 | 文件名含 `/` 时自动建子目录；不进入 git |
| [`tableWith`](./record-import.test.mjs#L271) | 拼一个任务表的 Markdown 文本 | 输入任务行数组，返回表格文本 | 只用于构造测试样本 |
| [`byDoc`](./record-import.test.mjs#L47) | 按文档路径在任务列表里找任务 | 输入任务数组和路径，返回任务或 `undefined` | 用于断言，避免依赖固定 ID |
| [`gitStatus`](./record-import.test.mjs#L44) | 读取 big-rts 的 git 状态 | 无参数，返回 `git status --porcelain` 的输出 | 断言结果为空，证明导入器只读；只在 big-rts 组运行 |
| [`mingtingGitStatus`](./record-import.test.mjs#L211) | 读取明庭仓库的 git 状态 | 无参数，返回输出文本 | 前后两次比较是否相同，不要求为空 |

## spec 索引

下表链接都相对于本 readme。检索范围：`docs/` 和 `src/` 中搜索「record-import」「历史导入」「导入器」，除下表列出的文档外，没有其他 spec 直接定义本导入器。

| Spec 文件 | 定义了什么 | 与模块的关系及依据 |
|---|---|---|
| [方案第 3 节 数据模型](../../docs/v2-mvp/task-records.md#3-数据模型) | 项目、事项、任务、事件四层及字段上限 | 已核对：`store.mjs` 的四张表和字数上限与其一致。规划部分：`fixes`、`quick`、`refs`、`branch`、`acceptance_note` 等字段原型未实现 |
| [方案第 4 节 任务状态](../../docs/v2-mvp/task-records.md#4-任务状态) | 状态流转，包括接单、接手、快记 | 部分已核对：六个状态与 `store.mjs` 第 12 行一致。规划部分：接单、接手和冲突返回原型未实现；快记的「已完成」见「待确认」 |
| [方案第 5 节 MCP 工具](../../docs/v2-mvp/task-records.md#5-mcp-工具) | 8 个登记和查询工具 | 规划：原型没有 MCP 工具，只有 `store.mjs` 中对应的存储函数 |
| [方案第 6 节 remote 地址规整](../../docs/v2-mvp/task-records.md#6-remote-地址规整服务端负责) | 把 git 远程地址统一成「主机/路径」 | 已核对：`normalize-remote.mjs` 实现同一规则，结果不含凭据 |
| [方案第 11 节 与现有代码的关系](../../docs/v2-mvp/task-records.md#11-与现有代码的关系bb3a59c) | 定时扫描取消，改为一次性历史导入；新增四张表 | 已核对：本原型是该节「一次性历史导入」的落地 |
| [方案第 12.1 节 触发时机](../../docs/v2-mvp/task-records.md#121-触发时机没有定时扫描) | 添加项目时导入一次；补扫只补缺 | 部分已核对：命令行重复运行只补缺（见使用方式第 3 步）。规划：网页上的「添加项目」「补扫」按钮 |
| [方案第 12.2 节 导入器放在本地执行](../../docs/v2-mvp/task-records.md#122-导入器放在本地执行) | 导入器在文档所在设备运行；不回写文档；原型的组成 | 已核对：原型是零依赖脚本，29 个用例，与该节描述一致 |
| [方案第 12.3 节 扫描规则](../../docs/v2-mvp/task-records.md#123-扫描规则) | 事项、任务、feats、摘要、创建日期、指标的读取规则 | 已核对：`scan.mjs` 按该表实现，feats 只收清单里的编号 |
| [方案第 12.4 节 状态映射](../../docs/v2-mvp/task-records.md#124-状态映射任务都打上来源导入标签) | 状态行和任务表的映射，以及「未通」等情况降为待验收 | 已核对：`scan.mjs` 的 `mapStatus`、`deriveFromTable` 和降级规则与其一致 |
| [方案第 12.5 节 web 树状展示](../../docs/v2-mvp/task-records.md#125-web-树状展示) | 项目、事项、任务的树状页面 | 规划：原型没有 web 页面 |
| [方案第 12.6 节 改动清单](../../docs/v2-mvp/task-records.md#126-明庭改动清单按实现顺序) | 第 1 条移植进 `store.ts`，第 6 条导入器入仓并加 npm script | 规划：尚未实施，相关问题见「待确认」第 2、3 条 |
| [拉取式项目记录 spec](../../docs/spec/project-records/spec.md)（feat01 按项目同步开发记录、feat03 保持状态可追溯） | 现有的定时扫描式项目记录 | 历史：方案第 11 节和第 12.1 节说明本导入器要取代它的定时扫描，spec 本身保持原样。依据还包括 [task-project-records.md](../../docs/spec/project-records/tasks/task-project-records.md) 的 D2，它描述了本机导入器的读取规则。原型只读 `dev-checklist.md` 和单文件任务，不读 `dev-report.md` |
| [src/server/records/importer.ts](../../src/server/records/importer.ts) | 现有项目里的导入源码 | 历史：本原型参考了它第 75 行读状态行的正则，两者写法一致，但没有 import 它 |

## 待确认

1. **状态列表里缺「已完成」（快记用）。**
   - 问题：方案 v0.4 规定快记创建即「已完成」，是终态。原型的 `STATUSES` 只有六个，数据库的 `CHECK` 约束也没有它。要不要在原型里加上「已完成」，还是只在将来的快记路径里使用？
   - 依据：[方案第 4 节](../../docs/v2-mvp/task-records.md#4-任务状态) 的快记说明；[方案第 3.2 节](../../docs/v2-mvp/task-records.md#32-事项-item) 也用「已完成」作为事项的显示状态。
   - 影响：`store.mjs` 的 `STATUSES`、建表语句和 `checkStatus` 的说明。导入器不受影响，因为导入的「已完成」仍映射为已验收。

2. **原型库怎么进明庭主库。**
   - 问题：表结构移进 `src/server/storage/store.ts` 之后，导入器写的是明庭主库，还是仍然用 `--db` 指定的单独文件？
   - 依据：[方案第 12.6 节](../../docs/v2-mvp/task-records.md#126-明庭改动清单按实现顺序) 第 1 条写明移植进 `store.ts`；第 6 条写明本机部署时网页直接调用导入器。两条都没有说导入器写哪个库。
   - 影响：使用方式里的 `--db` 参数，以及 `RecordStore` 的说明。

3. **要不要加 npm script 入口。**
   - 问题：要不要在 `package.json` 里加一个 npm script（比如 `record-import`），让导入器可以用 `npm run` 调用？现在只能用 `node` 直接运行。
   - 依据：[方案第 12.6 节](../../docs/v2-mvp/task-records.md#126-明庭改动清单按实现顺序) 第 6 条写明「原型移入仓库并加 npm script」。`package.json` 目前的 scripts 里没有相关条目。
   - 影响：使用方式里的命令写法。

4. **超长摘要为什么截断，而不是报错。**
   - 问题：导入时摘要超过 200 字，现在是截成 199 字再加「…」，而不是跳过或报错。这个做法可以接受吗？
   - 依据：`scan.mjs` 的 `clipSummary`；[方案第 2 节原则 4](../../docs/v2-mvp/task-records.md#2-原则) 写明字段长度由服务端卡死。截断发生在服务端检查之前，两者要怎么协调没有写明。
   - 影响：`scan.mjs` 的 `clipSummary` 说明，以及 [第 12.3 节](../../docs/v2-mvp/task-records.md#123-扫描规则) 的摘要规则。
