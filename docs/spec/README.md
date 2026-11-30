# spec 目录

一份 spec 管一块数据，长期更新；新需求写进哪份 spec，按下表「拥有什么 / 不管什么」判断。每个 task 都放在所属 spec 的 `tasks/` 下面；task 开头写明所属 spec、状态、执行者和创建日期。

| Spec | 状态 | 拥有什么 | 不管什么 | task 数 | 来源 |
|---|---|---|---|---|---|
| [task-records](task-records/spec.md)（任务记录） | 一期已验收 | 项目登记、事项、任务记录、记录状态与事件时间线、快记、记录字段上限配置 | 执行任务的发布、派发与运行（归 task-board-dispatch、unified-task-publishing、harness-subscriptions）；文档正文 | 1 | 新建 |
| [task-board-dispatch](task-board-dispatch/spec.md)（任务中台） | 在用 | 执行任务的发布登记、待派发状态、手动派发 | 任务记录（归 task-records）；执行器领取与执行 | 4 | 原有 |
| [unified-task-publishing](unified-task-publishing/spec.md)（统一发布） | 在用 | MCP 发单入口（new / append）、发单回执、结果订阅 | 派发规则；唤醒 | 6 | 原有 |
| [task-turns-and-seq](task-turns-and-seq/spec.md)（多轮与计数） | 在用 | 同一执行任务的轮次 `taskTurn` 与通信序号 `seq` | 发单入口与回执 | 0 | 原有 |
| [codex-task-settings-and-audit](codex-task-settings-and-audit/spec.md)（Codex 设置与审计） | 在用 | Codex 任务的模型与思考档位设置、过程审计、用量对账 | 其他执行器的设置 | 5 | 原有 |
| [dsh-task-wakeups](dsh-task-wakeups/spec.md)（DSH 唤醒） | 在用 | DSH 会话与任务的绑定、完成后唤醒原 DSH 会话 | 通用聊天唤醒 | 1 | 原有 |
| [approvals](approvals/spec.md)（审批） | 在用 | 审批请求、审批人与审批历史 | 审批后的唤醒 | 4 | 新建（链到原模块说明） |
| [chat-wakeups](chat-wakeups/spec.md)（聊天唤醒） | 在用 | 审批或任务完成后唤醒发起聊天的事件 | DSH 会话的专属绑定 | 2 | 新建（链到原模块说明） |
| [harness-subscriptions](harness-subscriptions/spec.md)（执行器订阅） | 在用 | 执行器上线登记、领任务、执行与回报 | 任务发布；任务记录 | 6 | 新建（链到原模块说明） |
| [project-records](project-records/spec.md)（旧项目记录） | 停用 | 手动采集本机 docs/spec 得到的旧记录与 /records 看板（2026-11-29 起由 task-records 取代） | 新的任务记录 | 2 | 原有 |
| [topic-discussions](topic-discussions/spec.md)（话题讨论） | 在用 | 通过 MCP 建组、发言、读取历史与在 Web 回看 | 执行任务、任务记录 | 1 | 新建 |
| [engineering](engineering/spec.md)（工程） | 在用 | 目录、依赖、构建、CI、部署脚本、对全项目都成立的架构约束 | 任何使用者能看到的行为 | 0 | 新建 |

## 待定

下面 2 个 task 还没决定归到哪个模块，暂时留在 `docs/task/`：

| task | 为什么待定 | 建议 |
|---|---|---|
| [task-connector-execution-refactor](../task/task-connector-execution-refactor.md) | 功能文档指向 `src/connector/readme.md`，技术依据却是 codex-task-settings-and-audit 的设计 | 归 harness-subscriptions 或 codex-task-settings-and-audit，二选一 |
| [task-server-module-layout](../task/task-server-module-layout.md) | 只是服务端源码挪目录，不改功能 | 归 engineering |
