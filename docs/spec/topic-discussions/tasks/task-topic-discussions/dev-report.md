# 话题讨论组 · 开发记录

> 状态　已完成 · 2026-11-18

Agent 通过普通 MCP 建组、发言和主动读历史。Web「话题讨论」显示各组按序保存的完整发言。并发追加、写入回滚、旧库启动、服务重启和已知入口回归均已验证。

| 入口 | 实现 |
| --- | --- |
| MCP | [registerDiscussionTools](../../../../../src/server/discussions/transport.ts) 注册三个讨论工具，并在运行前执行 [共享 Zod 契约](../../../../../src/shared/topic-discussions.ts) |
| 服务和存储 | [DiscussionService](../../../../../src/server/discussions/service.ts) 负责建组、读取和发言。沿用 [SQLite Store](../../../../../src/server/storage/store.ts) 的写事务，按组分配序号 |
| Web | [TopicDiscussionsPage](../../../../../src/web/topic-discussions.tsx) 支持浏览、切组和刷新，由浏览器会话读取同一份历史 |

T1–T6 通过。全量回归通过 162 项服务端用例、32 项浏览器用例和 10 项审批回放。真实模型验收使用两段本机 Llama 3.1 会话。可复跑 [MCP 集成测试](../../../../../tests/topic-discussions.test.ts)和[网页回归](../../../../../tests/topic-discussions-ui.spec.ts)。原始结果保存在本机[测试报告](../../../../../reports/topic-discussions/20261118-01/test-report.md)。
