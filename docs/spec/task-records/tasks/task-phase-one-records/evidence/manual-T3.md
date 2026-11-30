# T3 · 真实服务的 Git 凭据日志检查

2026-11-30。运行最终代码版本，启动独立正常入口的明庭服务，将其 stdout、stderr 一并留在测试目录。用真实 MCP 客户端先列工具，再向 `resolve_project` 提交同一仓库的 HTTPS、SCP、含端口 SSH、带合成凭据和 query 的 HTTPS、带合成凭据和 fragment 的 Git+HTTPS。五次回执返回同一项目 ID。另提交带合成凭据的非法地址，错误码为 `invalid_input`。

核对所有回执、错误内容、SQLite 全库转储、服务 stdout 和 stderr，合成凭据均无匹配。没有使用真实 Git 凭据。
