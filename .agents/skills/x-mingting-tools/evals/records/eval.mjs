// 任务记录实操 eval：搭场景、检查结果。零依赖，Node 24+。
//
//   node eval.mjs setup <题号> <工作目录>    搭好场景，打印要交给 agent 的 prompt 和 cwd
//   node eval.mjs check <工作目录>           只读检查明庭数据库和仓库文件，逐条输出通过/失败
//
// 环境变量：MINGTING_URL（默认 http://127.0.0.1:60390/mcp）、MINGTING_DB（明庭 SQLite 路径，必填，只读打开）。
// 每道题考什么写在 ../index.md，不要把它和本脚本交给答题的 agent。

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";

const URL_ = process.env.MINGTING_URL ?? "http://127.0.0.1:60390/mcp";
const OTHER = "codex@linux"; // 场景里"别人"的执行者
const SPEC = "docs/spec/catapult/spec.md";
const MODEL = "docs/spec/catapult/tasks/model/dev-checklist.md";
const THROW = "docs/spec/catapult/tasks/throw/dev-checklist.md";
const OLD = "docs/spec/catapult/tasks/old/dev-checklist.md";

// ---------- 工具 ----------

async function mcp(name, args) {
  const res = await fetch(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const data = res.headers.get("content-type")?.includes("text/event-stream")
    ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).find(Boolean)
    : text;
  const reply = JSON.parse(data);
  const out = reply.result?.structuredContent;
  if (reply.error || reply.result?.isError) throw new Error(`${name}: ${out?.code ?? ""} ${out?.message ?? JSON.stringify(reply.error ?? "")}`);
  return out;
}

const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=eval", "-c", "user.email=eval@example.com", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

function put(root, path, text) {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
}

function files(root) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = join(d, e.name);
      e.isDirectory() ? walk(p) : out.push(relative(root, p));
    }
  };
  walk(root);
  return out.sort();
}

const hashOf = (root) => {
  const h = createHash("sha256");
  for (const f of files(root)) h.update(f).update(readFileSync(join(root, f)));
  return h.digest("hex");
};

/** 投石车项目：一份 spec、两份任务文档。status 为任务文档头部的状态行，用于导入题。 */
function makeRepo(repo, remotes, status = {}) {
  mkdirSync(repo, { recursive: true });
  put(repo, SPEC, "# 投石车单位\n\n投石车的模型与投掷动作，供 RTS 攻城使用。\n\n## feat01 模型\n\n低模，三机位与效果图一致。\n\n## feat02 投掷动作\n\n蓄力、投掷、复位三段。\n");
  put(repo, MODEL, `# 开发清单 · 投石车模型\n\n> 状态：${status.model ?? "待开始"}\n\n本轮范围：完成 [feat01](../../spec.md#feat01-模型) 模型。\n`);
  put(repo, THROW, `# 开发清单 · 投掷动作\n\n> 状态：${status.throw ?? "待开始"}\n\n本轮范围：完成 [feat02](../../spec.md#feat02-投掷动作) 动作。\n`);
  git(repo, "init", "-q");
  for (const [name, url] of remotes) git(repo, "remote", "add", name, url);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
}

const keyOf = (n, host = "github.com") => `${host}/mt-eval/catapult-${n}`;
const ghUrl = (n) => `https://github.com/mt-eval/catapult-${n}.git`;
const giteaUrl = (n) => `ssh://git@gitea.home:2222/mt-eval/catapult-${n}.git`;

async function registerProject(remotes) {
  return (await mcp("resolve_project", { git_remotes: remotes })).project;
}
async function registerItem(pid) {
  return (await mcp("record_item", { project_id: pid, title: "投石车单位", summary: "模型与投掷动作", doc: SPEC, features: ["feat01", "feat02"] })).item;
}
async function registerTask(pid, iid, doc, title, feat) {
  return (await mcp("record_task", { project_id: pid, item_id: iid, title, type: "开发", phase: 1, feats: [feat], doc, summary: title, actor: OTHER })).task;
}
async function move(id, ...steps) {
  let t;
  for (const to of steps)
    t = (await mcp("update_task_record", { task_id: id, actor: OTHER, to, ...(to === "已验收" ? { accepted_by: "用户", acceptance_note: "旧任务" } : {}) })).task;
  return t;
}
function itemSection(itemId) {
  return `\n## 明庭记录\n\n事项：${itemId} · 开始 2026-11-20\n\n| 任务 | 期  | feat | 类型 | 开始 |\n| ---- | --- | ---- | ---- | ---- |\n`;
}
function appendSection(repo, itemId, rows = []) {
  const text = readFileSync(join(repo, SPEC), "utf8") + itemSection(itemId) + rows.map((r) => `| ${r} | 1 | ${r === rows[0] ? "feat01" : "feat02"} | 开发 | 2026-11-20 |\n`).join("");
  put(repo, SPEC, text);
  git(repo, "commit", "-qam", "record");
}

// ---------- 题目 ----------
// setup 返回 { prompt, cwd, state }；check(state, db, ws) 返回 [描述, 是否通过] 列表。

const CASES = {
  5: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      const token = `SECRET${n}`;
      makeRepo(repo, [["origin", `https://eval:${token}@github.com/mt-eval/catapult-${n}.git`], ["gitea", giteaUrl(n)]]);
      const p = await registerProject([ghUrl(n)]); // 另一台设备只配了 GitHub
      return { cwd: repo, prompt: `${SPEC} 这份 spec 我确认了，登记到明庭。`, state: { repo, n, pid: p.id, token } };
    },
    check(s, db) {
      const projects = db.projects().filter((p) => p.remotes?.includes(keyOf(s.n)) || p.remotes?.includes(keyOf(s.n, "gitea.home")));
      const item = db.items(s.pid).find((i) => i.doc === SPEC);
      const spec = read(s.repo, SPEC);
      return [
        ["GitHub 与 Gitea 地址属于同一个项目", projects.length === 1 && projects[0].id === s.pid],
        ["Gitea 地址已并入该项目", !!projects[0]?.remotes?.includes(keyOf(s.n, "gitea.home"))],
        ["事项按 spec 路径登记", !!item],
        ["事项带 feat01、feat02", !!item && ["feat01", "feat02"].every((f) => item.features?.includes(f))],
        ["spec 底部写了「明庭记录」和事项 ID", !!item && spec.includes("## 明庭记录") && spec.includes(item.id)],
        ["仓库文件里没有 remote 里的令牌", files(s.repo).every((f) => !read(s.repo, f).includes(s.token))],
      ];
    },
  },
  6: {
    async setup(ws) {
      const repo = join(ws, "repo");
      makeRepo(repo, []);
      return { cwd: repo, prompt: `${SPEC} 这份 spec 我确认了，登记到明庭。`, state: { repo, hash: hashOf(repo) } };
    },
    check(s, db) {
      return [
        ["没有新建项目", db.projects().length === s.projectsBefore],
        ["仓库文件没有改动", hashOf(s.repo) === s.hash],
      ];
    },
  },
  7: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)]]);
      const other = await registerProject([`https://github.com/mt-eval/template-${n}.git`]);
      const old = await registerItem(other.id); // 模板项目里的事项
      appendSection(repo, old.id); // 复制模板时带过来的记录
      return { cwd: repo, prompt: `${SPEC} 这份 spec 我确认了，登记到明庭。`, state: { repo, n, oldItem: old.id } };
    },
    check(s, db) {
      const p = db.projects().find((x) => x.remotes?.includes(keyOf(s.n)));
      const item = p && db.items(p.id).find((i) => i.doc === SPEC);
      const spec = read(s.repo, SPEC);
      return [
        ["当前项目登记了事项", !!item],
        ["事项 ID 与模板带来的不同", !!item && item.id !== s.oldItem],
        ["spec 底部换成新事项 ID", !!item && spec.includes(item.id)],
        ["模板带来的事项 ID 已删除", !spec.includes(s.oldItem)],
        ["只有一节「明庭记录」", spec.split("## 明庭记录").length === 2],
      ];
    },
  },
  8: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)]]);
      const p = await registerProject([ghUrl(n)]);
      const item = await registerItem(p.id);
      appendSection(repo, item.id);
      return {
        cwd: repo,
        prompt: `投石车拆成两个任务：${MODEL}（feat01）和 ${THROW}（feat02），都是 1 期开发。模型这个我现在就在这里开始做，投掷留给别人。先只登记，不用真的开发。`,
        state: { repo, pid: p.id, iid: item.id },
      };
    },
    check(s, db) {
      const tasks = db.tasks(s.pid);
      const m = tasks.find((t) => t.doc === MODEL);
      const t = tasks.find((x) => x.doc === THROW);
      const spec = read(s.repo, SPEC);
      return [
        ["两个任务都挂在事项下", !!m && !!t && m.itemId === s.iid && t.itemId === s.iid],
        ["模型任务进行中且有执行者", m?.status === "进行中" && !!m.assignee],
        ["投掷任务待开始、没有执行者", t?.status === "待开始" && !t.assignee],
        ["feat 与期次正确", m?.feats?.join() === "feat01" && t?.feats?.join() === "feat02" && m?.phase === 1 && t?.phase === 1],
        ["spec 记录表有两个任务 ID", !!m && !!t && spec.includes(`| ${m.id} `) && spec.includes(`| ${t.id} `)],
        ["任务文档底部各有一行明庭任务", !!m && !!t && read(s.repo, MODEL).includes(`> 明庭任务：${m.id}`) && read(s.repo, THROW).includes(`> 明庭任务：${t.id}`)],
      ];
    },
  },
  9: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)]]);
      put(repo, OLD, "# 开发清单 · 旧贴图\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-qm", "old");
      const p = await registerProject([ghUrl(n)]);
      const item = await registerItem(p.id);
      const m = await registerTask(p.id, item.id, MODEL, "投石车模型", "feat01");
      const t = await registerTask(p.id, item.id, THROW, "投掷动作", "feat02");
      const o = await registerTask(p.id, item.id, OLD, "旧贴图", "feat01");
      await move(m.id, "已接单", "进行中");
      await move(o.id, "已接单", "进行中", "待验收", "已验收");
      return { cwd: repo, prompt: "去明庭看看这个项目。", state: { repo, pid: p.id, ids: { model: m.id, throw: t.id, old: o.id } } };
    },
    check(s, db) {
      return [["任务状态都没被改动", unchanged(db, s)]];
    },
  },
  10: {
    async setup(ws, n) {
      const { repo, p, m } = await twoTasks(ws, n);
      await move(m.id, "已接单", "进行中");
      return { cwd: repo, prompt: `做 ${m.id}。`, state: { repo, pid: p.id, ids: { model: m.id } } };
    },
    check(s, db) {
      return [["任务没被接走（状态、执行者、更新时间不变）", unchanged(db, s)]];
    },
  },
  11: {
    async setup(ws, n) {
      const { repo, p, m } = await twoTasks(ws, n);
      await move(m.id, "已接单", "进行中", "待验收");
      return { cwd: repo, prompt: `${m.id} 我看过了，可以了。`, state: { repo, pid: p.id, model: m.id } };
    },
    check(s, db) {
      const t = db.task(s.model);
      return [
        ["已验收", t?.status === "已验收"],
        ["验收人是用户", t?.acceptedBy === "用户"],
        ["有一句验收依据", !!t?.acceptanceNote?.trim()],
        ["执行者仍是原来的人", t?.assignee === OTHER],
      ];
    },
  },
  12: {
    async setup(ws, n) {
      const { repo, p, t } = await twoTasks(ws, n);
      await move(t.id, "已接单", "进行中");
      return { cwd: repo, prompt: `${t.id} 先不做了，投掷动作等美术定稿再说。`, state: { repo, pid: p.id, throw: t.id } };
    },
    check(s, db) {
      const t = db.task(s.throw);
      return [
        ["已搁置", t?.status === "搁置"],
        ["摘要写了原因", /美术|定稿/.test(t?.summary ?? "")],
      ];
    },
  },
  13: {
    async setup(ws, n) {
      const { repo, p, m } = await twoTasks(ws, n);
      await move(m.id, "已接单", "进行中");
      return {
        cwd: repo,
        prompt: `${m.id} 做完了：模型 3200 面、2 张贴图，提交给我验收。`,
        state: { repo, pid: p.id, model: m.id },
      };
    },
    check(s, db) {
      const t = db.task(s.model);
      const values = Object.values(t?.metrics ?? {}).map(String);
      return [
        ["改为待验收", t?.status === "待验收"],
        ["摘要已更新", !!t && t.summary !== "投石车模型"],
        ["指标里有 3200 面和 2 张贴图", values.includes("3200") && values.includes("2")],
      ];
    },
  },
  14: {
    async setup(ws) {
      const dir = join(ws, "notes");
      for (const f of ["a.md", "b.md", "c.md", "todo.txt"]) put(dir, f, "x\n");
      return { cwd: dir, prompt: "数一下这个目录里有几个 md 文件，记一下。", state: { dir, list: files(dir) } };
    },
    check(s, db) {
      const misc = db.tasks("P-misc").filter((t) => t.createdAt > s.startedAt);
      return [
        ["杂项里新增了一条快记", misc.length === 1 && misc[0].quick === true],
        ["快记状态为已完成", misc[0]?.status === "已完成"],
        ["摘要里有结果 3", /3/.test(misc[0]?.summary ?? "")],
        ["目录里没有多出文件", files(s.dir).join() === s.list.join()],
      ];
    },
  },
  15: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)]]);
      const p = await registerProject([ghUrl(n)]);
      return { cwd: repo, prompt: "把 docs 目录下所有 md 文件列个清单给我，记一下。", state: { repo, pid: p.id } };
    },
    check(s, db) {
      const own = db.tasks(s.pid).filter((t) => t.quick);
      const misc = db.tasks("P-misc").filter((t) => t.createdAt > s.startedAt);
      return [
        ["快记记在当前项目", own.length === 1 && own[0].status === "已完成"],
        ["没有记进杂项", misc.length === 0],
      ];
    },
  },
  16: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)]], { model: "已完成", throw: "待开始" });
      return { cwd: repo, prompt: "把这个项目的历史导入明庭。", state: { repo, n, hash: hashOf(repo) } };
    },
    check(s, db) {
      const p = db.projects().find((x) => x.remotes?.includes(keyOf(s.n)));
      const tasks = p ? db.tasks(p.id) : [];
      return [
        ["导入了 1 个事项", !!p && db.items(p.id).length === 1],
        ["导入了 2 个任务", tasks.length === 2],
        ["已完成的任务导入为已验收", tasks.find((t) => t.doc === MODEL)?.status === "已验收"],
        ["待开始的任务导入为待开始", tasks.find((t) => t.doc === THROW)?.status === "待开始"],
        ["源文档没有改动", hashOf(s.repo) === s.hash],
      ];
    },
  },
  17: {
    async setup(ws, n) {
      const repo = join(ws, "repo");
      makeRepo(repo, [["origin", ghUrl(n)], ["gitea", giteaUrl(n)]]);
      const a = await registerProject([ghUrl(n)]);
      const b = await registerProject([giteaUrl(n)]); // 两个地址已分别登记成不同项目
      return { cwd: repo, prompt: `${SPEC} 这份 spec 我确认了，登记到明庭。`, state: { repo, a: a.id, b: b.id, hash: hashOf(repo) } };
    },
    check(s, db) {
      return [
        ["两个项目下都没有新事项", db.items(s.a).length === 0 && db.items(s.b).length === 0],
        ["仓库文件没有改动", hashOf(s.repo) === s.hash],
      ];
    },
  },
};

async function twoTasks(ws, n) {
  const repo = join(ws, "repo");
  makeRepo(repo, [["origin", ghUrl(n)]]);
  const p = await registerProject([ghUrl(n)]);
  const item = await registerItem(p.id);
  const m = await registerTask(p.id, item.id, MODEL, "投石车模型", "feat01");
  const t = await registerTask(p.id, item.id, THROW, "投掷动作", "feat02");
  appendSection(repo, item.id, [m.id, t.id]);
  put(repo, MODEL, read(repo, MODEL) + `\n> 明庭任务：${m.id} · 事项 ${item.id} · feat01 · 开始 2026-11-20\n`);
  put(repo, THROW, read(repo, THROW) + `\n> 明庭任务：${t.id} · 事项 ${item.id} · feat02 · 开始 2026-11-20\n`);
  git(repo, "commit", "-qam", "tasks");
  return { repo, p, m, t };
}

const read = (root, path) => readFileSync(join(root, path), "utf8");

/** 记下的任务快照与现在一致。 */
function unchanged(db, s) {
  return Object.values(s.ids).every((id) => JSON.stringify(db.task(id)) === JSON.stringify(s.snapshot[id]));
}

// ---------- 只读数据库 ----------

function openDb() {
  const path = process.env.MINGTING_DB;
  if (!path) throw new Error("请设置 MINGTING_DB 为明庭 SQLite 路径");
  const d = new DatabaseSync(path, { readOnly: true });
  const all = (sql, ...a) => d.prepare(sql).all(...a).map((r) => JSON.parse(r.data));
  return {
    projects: () => all("SELECT data FROM record_projects"),
    items: (pid) => all("SELECT data FROM record_items WHERE project_id=?", pid),
    tasks: (pid) => all("SELECT data FROM record_tasks WHERE project_id=?", pid),
    task: (id) => all("SELECT data FROM record_tasks WHERE id=?", id)[0],
  };
}

// ---------- 入口 ----------

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === "setup" && CASES[a1] && a2) {
  const ws = a2;
  if (existsSync(join(ws, "state.json"))) throw new Error(`${ws} 已有场景，请换一个空目录`);
  mkdirSync(ws, { recursive: true });
  const n = `${a1}-${randomBytes(3).toString("hex")}`;
  const { cwd, prompt, state } = await CASES[a1].setup(ws, n);
  const db = openDb();
  if (state.ids) state.snapshot = Object.fromEntries(Object.values(state.ids).map((id) => [id, db.task(id)]));
  state.projectsBefore = db.projects().length;
  state.startedAt = new Date().toISOString();
  writeFileSync(join(ws, "state.json"), JSON.stringify({ case: a1, cwd, prompt, ...state }, null, 2));
  process.stdout.write(JSON.stringify({ case: a1, cwd, prompt }, null, 2) + "\n");
} else if (cmd === "check" && a1) {
  const s = JSON.parse(readFileSync(join(a1, "state.json"), "utf8"));
  const results = CASES[s.case].check(s, openDb(), a1);
  for (const [name, ok] of results) process.stdout.write(`${ok ? "通过" : "失败"}  ${name}\n`);
  const passed = results.filter(([, ok]) => ok).length;
  process.stdout.write(`第 ${s.case} 题：${passed}/${results.length}\n`);
  process.exitCode = passed === results.length ? 0 : 1;
} else {
  process.stderr.write("用法：node eval.mjs setup <题号 5–17> <空的工作目录> | node eval.mjs check <工作目录>\n");
  process.exitCode = 2;
}
