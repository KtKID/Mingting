# task-phase-one-records · 开发清单

> spec: docs/spec/task-records/spec.md
> 状态：已完成
> 执行者：session-codex
> tech-design: docs/spec/task-records/tech-design.md
> 本轮范围：feat01 场景1-4、feat02 场景1-5、feat03 场景1-5、feat04 场景1-2、feat05 场景1-3；C1–C6
> 范围依据：PR #2 的一期需求，以及用户 2026-11-30 确认用 Codex 验收
> 拆解基线：docs/spec/task-records/spec.md@0064927c7add · docs/spec/task-records/tech-design.md@b413a742e891
> 代码基线：f5acfc01acac86ff00541f318acd2fc5ecee3bb2
> risk: Q2
> 分组理由：3 组：记录服务与 Codex 技能分开实现，真实 Codex 会话等待两者就绪。
> 创建: 2026-11-30

**状态**：`[ ] ⏳` 未开始 / `[ ] ▶️` 进行中 / `[ ] 🟡` 待验证 / `[x] 🟢` 验证通过 / `[!] 🔴` 验证失败 / `[x] ✅` 已完成 / `[ ] ↗️` 已升级

| # | 任务 | 场景回指 | 涉及文件 | 风险 | 并行组 | 依赖 | 状态 |
|---|---|---|---|---|---|---|---|
| T1 | 先测试后实现协议、配置、事务存储、状态规则和八个普通 MCP 工具（C1、C2、C3、C5、C6；用例 T1、T3、T4、T5、T6、T7、T8、T9、T11、T12、T13、T14、T15、T16、T17、T18、T19；集成、单元、静态审阅） | feat01 场景1-4, feat02 场景1-4, feat03 场景1-5, feat04 场景1-2, feat05 场景1-3 | src/shared/task-records.ts, src/server/task-records/remote.ts, src/server/task-records/service.ts, src/server/task-records/transport.ts, src/server/storage/task-records-store.ts, src/server/storage/store.ts, src/server/config.ts, src/server/transport/http.ts, src/server/transport/mcp.ts, config.yaml, tests/task-records.test.ts, tests/platform.test.ts, docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T3.md, docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T19.md | 高:记录重试去重和写入事务 | A | None | [x] ✅ |
| T2 | 交付 Codex 技能固定流程和全局触发指引（C4；用例 T20；静态审阅，T2、T10 由 T3 执行） | feat01 场景1, feat01 场景3, feat02 场景1-3, feat02 场景5, feat03 场景2, feat04 场景1, feat05 场景1-2 | .agents/skills/x-mingting-tools/SKILL.md, .agents/skills/x-mingting-tools/references/task-records.md, .agents/skills/x-mingting-tools/scripts/install-codex.py, docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T20.md | None | B | None | [x] ✅ |
| T3 | 使用真实 Codex 会话通过普通 MCP 验收登记、状态变化和快记，以及移位、复制、断线和接手（用例 T2、T10；E2E） | feat01 场景1, feat01 场景3, feat02 场景1-3, feat02 场景5, feat03 场景1-2, feat04 场景1-2, feat05 场景1 | docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T2.md, docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T10.md | None | C | T1, T2 | [x] ✅ |

## 影响文件树

```text
x-mingting/
├── src/shared/task-records.ts U  # 八个工具的出入参与记录结构
├── src/server/task-records/remote.ts U  # 规整项目 remote
├── src/server/task-records/service.ts U  # 登记、状态转换与查询
├── src/server/task-records/transport.ts U  # 注册八个 MCP 工具
├── src/server/storage/task-records-store.ts U  # 记录表与只追加事件
├── src/server/storage/store.ts M  # 初始化记录存储
├── src/server/config.ts M  # 加载并校验记录字段上限
├── src/server/transport/http.ts M  # 组装记录服务
├── src/server/transport/mcp.ts M  # 接入普通 MCP 路由
├── config.yaml M  # 配置记录字段上限
├── docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T3.md U  # 核对服务日志与凭据脱敏
├── docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T19.md U  # 核对路径与正文边界
├── tests/platform.test.ts M  # 更新普通 MCP 工具清单的严格断言
├── tests/task-records.test.ts U  # 记录服务端到端协议与回归测试
├── docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T20.md U  # 技能结构与安装验证
├── .agents/skills/x-mingting-tools/SKILL.md M  # 交付明庭技能、既有附带文件与 Codex 安装脚本
├── .agents/skills/x-mingting-tools/references/task-records.md U  # 交付明庭技能、既有附带文件与 Codex 安装脚本
├── .agents/skills/x-mingting-tools/scripts/install-codex.py U  # 交付明庭技能、既有附带文件与 Codex 安装脚本
├── docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T2.md U  # 真实 Codex 主流程回执
└── docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T10.md U  # 真实 Codex 边界流程回执
```

## 结果

[全量回归](evidence/manual-regression.md)

<!-- x-dev 开发时填写。原始输出（测试日志、覆盖率记录、截图、人工验证记录）放同目录 evidence/。 -->

> 覆盖率：✅ 100%（927/927 行）· 测试通过 · 基线 f5acfc01acac · 记录 docs/spec/task-records/tasks/task-phase-one-records/evidence/coverage.json

### 用例对应

| 用例 | 测试位置 | 层级 | 结果 |
|---|---|---|---|

| T1 | tests/task-records.test.ts::任务记录 MCP | smoke | 通过 |
| T2 | docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T2.md | e2e | 人工通过 |
| T3 | tests/task-records.test.ts::任务记录 MCP、docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T3.md | 集成 | 通过 |
| T4 | tests/task-records.test.ts::自定义上限从配置进入 MCP | 集成 | 通过 |
| T5 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T6 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T7 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T8 | tests/task-records.test.ts::自定义上限从配置进入 MCP | 集成 | 通过 |
| T9 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T10 | docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T10.md | e2e | 人工通过 |
| T11 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T12 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T13 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T14 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T15 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T16 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T17 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T18 | tests/task-records.test.ts::任务记录 MCP | 集成 | 通过 |
| T19 | docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T19.md | 静态审阅 | 人工通过 |
| T20 | docs/spec/task-records/tasks/task-phase-one-records/evidence/manual-T20.md | 静态审阅 | 人工通过 |

### 问题与处置

<!-- 没有写“无”。卡住的行、测试改错的原因、功能检查问题的处置（issue-N · 严重度 · 怎么修的 · 哪条反例测试，或 `功能检查 · issue-N · 不采纳：理由`）各一行。 -->

- 修复第 1 轮。普通 MCP 工具发现后仍能读取结构化错误；终态重试、快记请求归属、事项状态和已验收文档移位已补真实 MCP 回归。
- 修复第 2 轮。按当前执行者的接单或接手事件确定开始时间，并补充冲突无副作用、分页、幂等、字段上限、凭据日志和重新识别项目的验证。
- 修复第 3 轮。T15 对时间线逐条断言操作者、事件类型、前后状态和摘要。
- 普通 MCP 工具发现的既有精确清单断言已随规格新增八项，保留原执行发布和审批断言。
- 干净检出的既有 CI 会在构建前检查网页路由；本地先构建，再在普通路径下的同提交测试副本使用已安装 Chrome 跑回归。
- Codex 隔离主流程首轮无法写 Git 排除文件；恢复同一会话并在隔离配置中赋予该权限后，项目指针按约定写入。
