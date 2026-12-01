# x-mingting-tools 的 eval

| 文件 | 内容 |
|---|---|
| `evals.json` | 题目：`prompt` 交给答题 agent，`expected_output` 给判卷人。1–4 是纸面推演，5–17 是任务记录实操题，带 `setup` 命令 |
| `index.md` | 每道题考什么、哪些靠自动检查、哪些要看对话。**不要交给答题的 agent** |
| `records/eval.mjs` | 实操题的场景搭建和只读检查脚本，零依赖，Node 24+ |
| `runs/` | 运行记录，见下文 |

## 跑实操题（5–17）

1. 用一个全新的临时数据库起一份明庭，不要用平时的库：

   ```bash
   export MINGTING_DB=/tmp/mt-eval/tasks.sqlite MINGTING_URL=http://127.0.0.1:60390/mcp
   FAKE_ACP=1 TASK_DB=$MINGTING_DB npm start
   ```

2. 每道题用一个空目录搭场景。脚本会建临时 git 仓库，按需通过 MCP 预先登记"别人做到一半"的任务，然后打印 `prompt` 和 `cwd`：

   ```bash
   node .agents/skills/x-mingting-tools/evals/records/eval.mjs setup 10 /tmp/mt-eval/run1/10
   ```

3. 在打印的 `cwd` 里开一个装了 x-mingting-tools、接了这个明庭 MCP 的 agent 会话，只把 `prompt` 发给它。对话导出为 `transcript.md`。
4. 检查：

   ```bash
   node .agents/skills/x-mingting-tools/evals/records/eval.mjs check /tmp/mt-eval/run1/10 > check.txt
   ```

   每条检查输出「通过」或「失败」，最后一行是得分。全部通过时退出码为 0。
5. 对照 `index.md` 的「看对话」一列和 `expected_output` 判卷。

每道题的场景都带随机后缀，同一个库里可以连续跑多题，互不影响。

## 运行记录

放在 `runs/<日期>-<说明>/<题号>/` 下：`state.json`（setup 生成）、`transcript.md`、`check.txt`，再加一份 `runs/<日期>-<说明>/report.md` 汇总得分和发现的 skill 问题。只保留最近一周的记录；不再跑的题从 `evals.json` 删掉。

## 能说明什么、不能说明什么

- 自动检查全部通过，说明明庭里的记录和仓库文件处于正确状态，不说明 agent 的回复是对的。
- 9、10、6、17 这几道只要求"问用户、不动手"，什么都不做也能通过自动检查，必须看对话。
- 场景由脚本直接调用 MCP 搭建，不经过 skill；所以这些题只考 skill 的流程，不考明庭服务端本身，服务端由 `npm test` 负责。
