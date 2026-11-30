# 干净检出可以运行完整回归

> spec: docs/spec/engineering/spec.md
> feat: 工程维护 · 构建与 CI
> 创建: 2026-11-30

## ① 需求

GitHub 从干净环境运行项目回归时，首页路由检查读取本次构建产物。测试批次仍保留各阶段结果和输出。

## ② 测试用例

- 红灯。以远端 `main` 为基线，在没有 `dist/web/index.html` 的检出中运行 `tests/routing.test.ts` 的 KMH 框架安全头测试，复现缺静态入口的失败。
- 绿灯。在同样的干净环境运行 `npm test`。构建先结束，后端、网页、审批测试随后运行，归档保留阶段结果。现有审批专项仍由构建和审批回放组成。

## ③ 技术实现

回归入口在建立批次后先运行构建。构建成功后，完整回归依次运行后端测试、浏览器测试和审批回放，保留各阶段的退出码和输出。审批专项沿用构建与回放。

涉及 [scripts/run-regression.ts](../../../../scripts/run-regression.ts) 和 [tests/readme.md](../../../../tests/readme.md)。

## ④ 验证结果

- 改动前，干净检出中的 KMH 路由检查 1 项失败。期望 `frame-ancestors 'none'`，实际收到 `default-src 'none'`。
- 改动后，同一干净副本直接运行 `npm test`，批次先记录成功的 `build`，再记录成功的 `unit`。147 项后端与接口测试通过，KMH 路由单独复验 1 项通过。当前明庭的讨论入口占用本机浏览器回归端口 `60391`，网页和审批以独立 GitHub Runner 的结果为准。
- 远端 `main` 提交 `98790bb` 的 [GitHub Actions](https://github.com/KtKID/Mingting/actions/runs/46343023618) 通过。日志中 `build` 先于 `test:unit`，原失败路由通过。147 项后端与接口、30 项浏览器、10 项审批回放通过，批次结果为 `passed`。
- 本机明庭由项目内后台脚本启动，首页、项目记录、话题讨论页面均返回 HTTP 200。通过普通 MCP 探测到一期 8 个任务记录工具。

### 结论

- [x] 干净检出的构建顺序与路由检查已验证。
- [x] GitHub 的完整回归和审批批次归档均通过。
