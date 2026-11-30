# T2 · 真实 Codex 主流程

2026-11-30。使用独立临时仓库、SQLite 和 Codex home，通过明庭服务的普通 `/mcp` 入口。安装仓库中的 x-mingting-tools 及全局触发规则，让 Codex 按用户式提示决定调用和文件操作。只读复核临时数据库和产物。

| 步骤 | 实际结果 |
| --- | --- |
| 确认 spec | Codex 读取已安装的技能，调用 `resolve_project`、`record_item`。事项 `I-623d54ad-5ac7-4365-8db2-6a265af54617` 写入 spec 底部，与库中 ID 一致。 |
| 只登记 task-a | 同一会话调用 `record_task`，返回任务 `T-d0843657-e4d5-463d-8bb4-82e25fe24d2f`，初始状态待开始。spec 任务表、checklist 底部与数据库使用同一编号。项目指针只有 `project_id`、`git_remote`，通过 Git common dir 的 `info/exclude` 忽略。 |
| 接单、执行和交付 | Codex 创建了 `result.txt`，回读为 `MINGTING-CODEX-T2`，依次记录已接单、进行中和待验收。再次请求登记交付时读取已有结果。 |
| 用户验收并查询 | 接收者仍为同一 Codex 会话。用户式提示确认后，明庭记录验收人为「用户」及验收说明。Codex 用 `get_task_record` 查回待开始、已接单、进行中、待验收、已验收五条状态，SQLite 只读检查得到相同顺序。 |
| 原会话项目内快记 | 恢复登记、交付与验收的同一 Codex 会话，实际写入并回读 `quick-check.txt`。调用 `quick_record` 返回 `T-83ae1be5-d457-4403-82fc-44efe43d76ad`。独立只读核对为已完成，项目归属与原任务一致。 |
| 在未登记目录快记 | 另一真实 Codex 会话浅克隆 `KtKID/x-dev-pipeline`，读取 README 并写快记。明庭返回 `T-38663d3e-c0d3-45ee-87f9-7c6c18b60727`，归属 `P-misc`，已完成，refs 含 GitHub 地址。确实存在克隆目录，附近未生成项目指针。 |

入口差异：首轮 Codex 使用默认 `workspace-write` 时，明庭的项目和事项登记成功，Codex 报告 Git 排除文件受保护。随后只切换隔离验收会话的权限配置，恢复同一会话并补齐项目指针。保留两次结果，真实主路径验收以具备该写权限的配置为准。

项目指针回归。留存原指针后删除 `.mingting`，新开真实 Codex 会话，只发「去明庭看看」。补齐 F3 的项目识别指引后，Codex 调用 `resolve_project`，写回相同项目 `P-3db2d23a-5514-4752-bf7f-1f0d730416ab`。再将 origin 改为测试 fork，在另一新会话发同样的查询。Codex 写入新项目 `P-195d0b3f-014f-4cec-80f3-d35c544fbb8f` 和新 origin。只读查询核对原任务仍归原项目，新项目没有任务。
