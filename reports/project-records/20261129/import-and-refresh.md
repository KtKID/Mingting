# 单任务导入与手动刷新验收

2026-11-29。单任务验收使用 [PR #2 的固定版本](https://github.com/KtKID/Mingting/tree/ffb17fd4904b4e944aaf424ead0daa699ea70504/scripts/record-import)。以下命令从明庭仓库根目录运行，使用有仓库读取权限的 GitHub CLI 和支持 `node:sqlite` 的 Node。

```sh
set -eu
revision=ffb17fd4904b4e944aaf424ead0daa699ea70504
evidence=$(mktemp -d)
root="$evidence/sample"
scripts="$evidence/record-import"
mkdir -p "$scripts"
for script in import.mjs scan.mjs store.mjs normalize-remote.mjs; do
  gh api -H 'Accept: application/vnd.github.raw+json' \
    "repos/KtKID/Mingting/contents/scripts/record-import/$script?ref=$revision" \
    > "$scripts/$script"
done
mkdir -p "$root/docs/spec/project-records/tasks"
cp docs/spec/project-records/spec.md "$root/docs/spec/project-records/spec.md"
cp docs/spec/project-records/tasks/task-project-directory-picker.md "$root/docs/spec/project-records/tasks/"
database="$evidence/import.sqlite"
node "$scripts/import.mjs" "$root" --db "$database"
node "$scripts/import.mjs" "$root" --db "$database"
if node "$scripts/import.mjs" "$evidence/missing" --db "$database"; then
  printf '缺失目录应导入失败\n' >&2
  exit 1
fi
sqlite3 -header -column "$database" 'select id,title,doc,status from task_records; select count(*) as event_count from record_events; select task_id,actor,to_status,summary from record_events;'
cmp docs/spec/project-records/spec.md "$root/docs/spec/project-records/spec.md"
cmp docs/spec/project-records/tasks/task-project-directory-picker.md "$root/docs/spec/project-records/tasks/task-project-directory-picker.md"
```

两次回执均为任务 `T-omzk`，标题「选择项目目录」，路径 `docs/spec/project-records/tasks/task-project-directory-picker.md`；第二次 `existing=1`，库中任务与事件均为 1，事件关联该任务。状态观察为「已验收」。不存在目录时报 `项目目录不存在` 并退出失败，随后读库仍为同一任务和事件；两份源文件 `cmp` 一致。任务 ID 随新库生成，同一库重复导入保持一致。

后端回归先模拟 30 秒使旧代码快照改变，修改后快照保持原值，显式同步更新；同步失败保留快照。浏览器回归旧代码静置 15 秒请求由 2 增至 3；修改后进入页面 GET 1 次、手动接入后累计 2 次、静置增量 0、手动刷新后累计 3 次。项目记录测试 8/8、浏览器桌面及移动端 10/10，构建通过。

主 Agent 在 Chrome 打开隔离实例的 `/records`，通过「接入项目」读取测试目录。改动该临时目录内的任务文档后，网页仍在「待验收」列显示任务，最近同步时间保持 23:56:12。点击「刷新记录」后，任务移入「已完成」列，最近同步时间更新为 23:56:44。全量单元回归 165/165。

```sh
node --import tsx --test tests/project-records.test.ts
npm run build
PROJECT_RECORDS_EVIDENCE_DIR=/private/tmp/mingting-records-evidence \
APPROVAL_REGRESSION_DIR=/private/tmp/mingting-records-playwright \
PLAYWRIGHT_CHROMIUM_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
npx playwright test tests/project-records-ui.spec.ts
```
