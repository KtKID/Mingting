# T20 · Codex 技能与安装检查

日期：2026-11-30。`/opt/homebrew/bin/python3 /Volumes/machub_app/proj/skill-hub/.system/skill-creator/scripts/quick_validate.py .agents/skills/x-mingting-tools` 返回 `Skill is valid!`。

设置隔离 `CODEX_HOME` 后运行仓库技能安装脚本两次：技能链接指向仓库技能目录，全局触发规则只出现一次。另在已有同名目录的隔离环境运行，脚本返回失败且未创建全局 AGENTS.md。真实 Codex 读取了安装后的 `SKILL.md` 和 `references/task-records.md`，并调用独立明庭的普通 MCP；业务行为证据见 [manual-T10.md](manual-T10.md)。

安装测试没有改动用户实际 CODEX_HOME。格式校验只检查技能结构，真实流程覆盖范围以 T10 记录为准。
