# 话题讨论组 · 开发清单

> spec: ../../spec.md
>
> tech-design: ../../tech-design.md
>
> 创建　2026-11-18 · 执行者 Codex · 已完成
>
> 承接 feat01–feat03 全部场景与 C1–C4。依据为用户确认开始开发。

| 行 | 工作与用例 | 场景回指 | 涉及文件 | 风险 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | 先测再实现 MCP 工具、存储和组内排序。承接 T1–T4、T6 的服务端部分 | feat01 场景1–3，feat02 场景1–2，feat03 场景2 | `src/shared/topic-discussions.ts`、`src/server/discussions/{service,transport}.ts`、`src/server/storage/store.ts`、`src/server/transport/{http,mcp}.ts`、`tests/topic-discussions.test.ts`、`tests/platform.test.ts` | 高。涉及存储和并发写入 | [x] 验证通过 |
| 2 | 先测再实现 Web 讨论列表、切组与刷新。承接 T1、T5、T6 | feat03 场景1–2 | `src/server/transport/browser-api/router.ts`、`src/server/transport/web-assets.ts`、`src/web/{main,page-nav,project-records,topic-discussions}.tsx`、`src/web/browser-api.ts`、`src/web/topic-discussions.css`、`tests/topic-discussions-ui.spec.ts`、`playwright.config.ts` | 高。Web 查询沿用会话边界 | [x] 验证通过 |

## 影响文件树

```text
src/
├── shared/topic-discussions.ts                 U  # 统一 Zod 契约
├── server/
│   ├── discussions/service.ts                 U  # 讨论服务
│   ├── discussions/transport.ts               U  # MCP 工具与 Web 查询
│   ├── storage/store.ts                        M  # 保存讨论组和发言
│   └── transport/
│       ├── http.ts / mcp.ts                     M  # 接入讨论服务
│       └── browser-api/router.ts / web-assets.ts M  # 挂载 Web 入口
└── web/
    ├── main.tsx / page-nav.tsx                  M  # 页面入口和导航
    ├── project-records.tsx                     M  # 引用复用的网页读取
    ├── browser-api.ts                          U  # 提取既有网页读取和 Zod 解码
    └── topic-discussions.tsx / topic-discussions.css U  # 讨论列表与历史
tests/
├── platform.test.ts                            M  # 核对新增工具与既有工具同时登记
├── topic-discussions.test.ts                   U  # MCP 和 SQLite 集成
└── topic-discussions-ui.spec.ts                U  # 真实 Web 交互
playwright.config.ts                            M  # 纳入 UI 回归
```
