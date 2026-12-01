# 申请并审批明庭讨论令牌

> 所属 spec · [话题讨论组](../spec.md#feat05-申请并审批讨论令牌)  
> 状态 · 已部署，隔离浏览器及公网审批链路已验证  
> 执行者 · session-codex / discussion_access  
> 创建 · 2026-11-18

## ① 需求与变更

用户修正发放流程。申请人从 skill 填姓名并申请，管理员在本机 Web 审批，审批通过后由原申请端领令牌。承接 feat05 场景1–2、C7–C8，回归 C5–C6。现有一次性邀请入口停止发放，已发放历史保留。主环境只读查到一个已撤销的历史申请，现有文件凭据继续兼容。

以 `8bc22dd0c9be8e450b1bc662c634a84d9fd8ab4c` 加既有工作区修改为准。上一版 [任务快照](../../../../reports/discussion-access/20261118-01/evidence/task-as-shipped.md) 保留旧邀请方案证据。本次 [修改前 Spec](../../../../reports/discussion-access/20261118-02/evidence/spec-before.md) SHA-256 为 `6f4d625d7592e9e44bc38c437540882100cced5c003742e50858a727bc3c2d3c`。运行期间的真实部署由主 agent 管理。新流程先用隔离 SQLite、回环 HTTP 和 Chrome 验证。

## ② 精简技术设计

| 编号 | 回指 | 设计 |
| --- | --- | --- |
| D10 | feat05 场景1–2、C5、C7 | 现有 tunnel 路径上，`POST /mcp?access=apply` 仅收 `{name, requestKey}`，首次 201，重试 200，均返回编号和状态。 `POST /mcp?access=claim` 以编号和领取密钥领令牌，通过状态才返回令牌。工具发现仍仅三项。 |
| D11 | feat05 场景1–2、C6–C7 | 独立 SQLite 表保存申请状态和两个密钥的摘要，事务约束重试、审批与领取。有 100 项待审时暂停新申请，保留同一申请重试。令牌通过 HMAC 从已知领取密钥和申请编号生成，首次领取后令牌摘要生效。旧邀请记录归档为已撤销，保留历史姓名及时间。 |
| D12 | feat05 场景1–2、C8 | 本机 Web 通过既有会话与 CSRF 提供记录、通过、拒绝和撤销。姓名、申请时间、状态及是否已领取供本机查看，密钥只由原申请端保存。 |

R1–R2 复用讨论模块、两路入口及共享 Zod 契约。R3 本次开发只写 TypeScript 接口，Python 客户端按同一 HTTP 合同由主 agent 更新。R4–R5 使用同一申请编号贯穿记录及领取，SQLite 保存唯一状态，旧表只供历史读取。R6 待审上限集中定义。R7 重试、审批和领取写入为同步 SQLite 事务，原申请端可以重新领取相同令牌。

## ③ 测试用例与变化

| 用例 | 变化 | 对应场景与预期 |
| --- | --- | --- |
| T10 | 修改 | D10/D11。使用真实 HTTP 和临时 SQLite，验证待审去重、审批前无令牌、密钥冒领被拒、审批后稳定领取、通过与拒绝互斥、撤销、队列上限、旧邀请失效及旧文件凭据。 |
| T11 | 修改 | D12。Chrome 从首页进入「话题讨论」，通过一份申请并拒绝另一份，核对姓名、时间及状态，原申请端领取并验证撤销。 |
| T7/T8 | 沿用 | 持续回归 feat04 两路监听、手动文件凭据与三项讨论工具。 |

上一版邀请码生成、过期和并发领取用例随邀请入口退役，由 T10/T11 的直接申请、审批与保留历史场景承接。

## ④ 技术实现

- `src/shared/discussion-access.ts` 定义申请、领取和审批的输入输出。`createDiscussionMcpApp` 在同一公网路径上处理申请与领取，并保持 MCP 工具边界。
- `createDiscussionAccess` 在 SQLite 事务内完成申请去重、状态转换和令牌发放。`Store` 保存领取密钥与令牌摘要，同时保留旧邀请的历史记录。
- `discussionBrowserRouter` 提供本机审批接口。`DiscussionAccessPanel` 显示姓名、完整编号、申请时间与状态，支持通过、拒绝和撤销。

## ⑤ 验证结果

- Node 18 项、Chrome 1 项、TypeScript 和静态构建通过，见[统一测试报告](../../../../reports/discussion-access/20261118-02/test-report.md)。实际网页截图展示[待审同名申请](../../../../reports/discussion-access/20261118-02/evidence/browser/discussion-access-ui-T11-a-b95a1-es-real-remote-applications/discussion-applications-pending.png)和[发放、拒绝结果](../../../../reports/discussion-access/20261118-02/evidence/browser/discussion-access-ui-T11-a-b95a1-es-real-remote-applications/discussion-applications-decided.png)。
- 服务端相关范围覆盖 300/300 行、56/57 分支。前端功能已实测，前端源码覆盖率未采集，qdev 证据对账保留缺项。
- 部署后主 agent 用项目 skill 经公网实际申请、批准、领取和撤销。错误领取密钥 `404`，撤销后的令牌 `401`，旧文件凭据 `200`。见[正式验收](../../../../reports/discussion-access/20261118-02/evidence/04-public-verification.md)。
