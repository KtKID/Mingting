# task-phase-two-records · 开发清单

> spec: docs/spec/task-records/spec.md
> 状态：进行中
> 执行者：session-codex
> tech-design: docs/spec/task-records/tech-design.md
> 本轮范围：feat06 场景1-2、feat07 场景1-2；C1–C6
> 范围依据：2026-11-29 v2 方案第 12 节及 2026-11-30 用户确认的二期导航
> 拆解基线：docs/spec/task-records/spec.md@8ac50bb737ce · docs/spec/task-records/tech-design.md@5850aa782b2d
> 代码基线：1a28036606c385c71980433b1485409e30020163
> risk: Q3
> 分组理由：3 组：服务端、导入脚本、网页以共享契约并行，最后合并验证。
> 创建: 2026-11-30

**状态**：`[ ] ⏳` 未开始 / `[ ] ▶️` 进行中 / `[ ] 🟡` 待验证 / `[x] 🟢` 验证通过 / `[!] 🔴` 验证失败 / `[x] ✅` 已完成 / `[ ] ↗️` 已升级

| # | 任务 | 场景回指 | 涉及文件 | 风险 | 并行组 | 依赖 | 状态 |
|---|---|---|---|---|---|---|---|
| T1 | 按正式 MCP 和 Browser API 先测试后实现批量导入、树读取及本机目录核对（C1、C2、C3、C5、C6；D16–D19；用例 T21、T22、T23、T24；集成） | feat06 场景1-2, feat07 场景2 | src/shared/task-records.ts, src/server/storage/task-records-store.ts, src/server/task-records/service.ts, src/server/task-records/browser.ts, src/server/task-records/transport.ts, src/server/transport/http.ts, src/server/transport/browser-api/router.ts, src/server/config.ts, config.yaml, tests/platform.test.ts, tests/task-records-phase-two.test.ts | 高:历史批量写入及并发去重 | A | None | [ ] ▶️ |
| T2 | 先测试后迁移既有扫描算法、可移植 CLI 和技能 F9（C2、C3、C4、C6；D15；用例 T21、T24；CLI 集成） | feat06 场景1-2 | .agents/skills/x-mingting-tools/SKILL.md, .agents/skills/x-mingting-tools/references/task-records.md, .agents/skills/x-mingting-tools/scripts/record-import/, scripts/record-import/, tests/record-import.test.ts | None | B | None | [ ] ▶️ |
| T3 | 先编写浏览器验收，替换原侧栏入口和记录页，实现任务树、详情、添加与补扫（C1、C2、C6；D17–D19；用例 T23、T24；E2E） | feat07 场景1-2, feat06 场景1-2 | src/web/page-nav.tsx, src/web/project-records.tsx, src/web/project-records.css, tests/project-records-ui.spec.ts | 高:网页触发正式导入 | C | None | [ ] ▶️ |
| T4 | 主验收从浏览器和命令行走完整链路并留证（用例 T21、T22、T23、T24；E2E） | feat06 场景1-2, feat07 场景1-2 | docs/spec/task-records/tasks/task-phase-two-records/evidence/ | None | C | T1, T2, T3 | [ ] ⏳ |

## 影响文件树

```text
x-mingting/
├── src/shared/task-records.ts M  # 正式导入和页面契约
├── src/server/storage/task-records-store.ts M  # 项目树查询
├── src/server/task-records/service.ts M  # 统一导入及查询
├── src/server/task-records/browser.ts U  # 浏览器读模型与本机导入
├── src/server/task-records/transport.ts M  # 普通 MCP 暴露批量导入
├── src/server/transport/http.ts M  # 组装服务
├── src/server/transport/browser-api/router.ts M  # 复用已校验的浏览会话
├── src/server/config.ts M  # 导入器路径及数值限额
├── config.yaml M  # 配置本机扫描模块
├── tests/platform.test.ts M  # 普通入口工具清单
├── tests/task-records-phase-two.test.ts U  # 导入和树集成回归
├── .agents/skills/x-mingting-tools/SKILL.md M  # 引导历史导入
├── .agents/skills/x-mingting-tools/references/task-records.md M  # F9 与功能清单同步
├── .agents/skills/x-mingting-tools/scripts/record-import/ U  # 迁移扫描与可移植 CLI
├── scripts/record-import/ D  # 完成迁移后撤出原型
├── tests/record-import.test.ts U  # 原扫描规则和 CLI
├── src/web/page-nav.tsx M  # 保留原导航位置和地址
├── src/web/project-records.tsx M  # 任务树及导入交互
├── src/web/project-records.css M  # 树、详情和窄屏布局
├── tests/project-records-ui.spec.ts M  # 退役旧看板断言，验证新网页
└── docs/spec/task-records/tasks/task-phase-two-records/evidence/ U  # 保留真人可读的验证结果
```
