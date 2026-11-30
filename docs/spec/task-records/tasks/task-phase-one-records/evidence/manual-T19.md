# T19 · 原始文档读取与数据字段检查

2026-11-30。核对 `src/shared/task-records.ts` 的实体字段及八个工具出入参、`src/server/task-records/service.ts` 的写入路径、`src/server/storage/task-records-store.ts` 的记录读写，以及 `src/server/storage/store.ts` 的四张记录表。

- 文档字段是相对路径 `doc`。事项和任务数据结构包含摘要、指标与定位信息，记录表没有文档正文字段。
- 对记录服务、协议、记录存储执行 `rg 'readFile|from .*fs|\.readFile' src/server/task-records src/server/storage/task-records-store.ts src/shared/task-records.ts`，无匹配。服务端从 MCP 入参登记路径。Codex 技能在调用方读取本地文件与维护文档编号。
- MCP 集成测试以绝对路径、目录穿越路径和带无关字段的负例检查入参，错误调用不会留下新记录。
