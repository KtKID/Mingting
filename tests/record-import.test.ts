// @ts-nocheck
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanProject } from "../.agents/skills/x-mingting-tools/scripts/record-import/scan.js";

test("扫描历史任务并限制字段，跳过越界链接", () => {
  const root = mkdtempSync(join(tmpdir(), "mingting-scan-"));
  const outside = mkdtempSync(join(tmpdir(), "mingting-outside-"));
  try {
    const mod = join(root, "docs/spec/example");
    mkdirSync(join(mod, "tasks/a/evidence"), { recursive: true });
    writeFileSync(
      join(mod, "spec.md"),
      "# 超长事项名称\n\n摘要内容很多\n\n## feat01 示例\n",
    );
    writeFileSync(
      join(mod, "tasks/a/dev-checklist.md"),
      "# 任务标题过长\n> 状态：已完成\n> 本轮范围：feat01 摘要内容很多\n",
    );
    writeFileSync(join(outside, "coverage.json"), '{"percent":99}');
    symlinkSync(
      join(outside, "coverage.json"),
      join(mod, "tasks/a/evidence/coverage.json"),
    );
    symlinkSync(outside, join(mod, "tasks/escape"));
    const plan = scanProject(root, {
      titleMaxChars: 4,
      summaryMaxChars: 5,
      metricMaxCount: 8,
      metricKeyMaxChars: 20,
      metricValueMaxChars: 40,
    });
    assert.equal(plan.items[0].title, "超长事项");
    assert.equal(plan.tasks[0].status, "已验收");
    assert.deepEqual(plan.tasks[0].feats, ["feat01"]);
    assert.deepEqual(plan.tasks[0].metrics, {});
    assert.ok(plan.warnings.some((w) => w.includes("链接")));
    assert.deepEqual(Object.keys(plan).sort(), ["items", "tasks", "warnings"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

const tempRoots = [];
after(() =>
  tempRoots.forEach((r) => rmSync(r, { recursive: true, force: true })),
);
function makeTempDir(tag) {
  const r = mkdtempSync(join(tmpdir(), `rimp-${tag}-`));
  tempRoots.push(r);
  return r;
}
// 造一个只含一个模块、若干任务的临时项目
function makeProject(tasks) {
  const root = makeTempDir("proj");
  const mod = join(root, "docs", "spec", "demo");
  mkdirSync(join(mod, "tasks"), { recursive: true });
  writeFileSync(
    join(mod, "spec.md"),
    "# 演示模块\n\n演示正文。\n\n## feat01: 示例\n\n## feat07: 示例\n",
  );
  for (const [name, text] of Object.entries(tasks)) {
    if (name.endsWith(".md") && !name.includes("/")) {
      writeFileSync(join(mod, "tasks", name), text);
    } else {
      const [dir, file] = name.split("/");
      mkdirSync(join(mod, "tasks", dir), { recursive: true });
      writeFileSync(join(mod, "tasks", dir, file), text);
    }
  }
  return root;
}

const tableWith = (rows) =>
  ["| # | 任务 | 场景回指 | 状态 |", "| --- | --- | --- | --- |", ...rows].join(
    "\n",
  );

test("推导规则：全部 🟢 → 已验收；含 ▶️ → 进行中；已完成与未开始混合 → 进行中；全部 ⏳ → 待开始；有 🔴 → 待验收", () => {
  const root = makeProject({
    "done/dev-checklist.md": `# task-done · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(["| T1 | a | feat01 场景1 | [x] 🟢 |", "| T2 | b | feat01 场景2 | [x] ✅ |"])}\n`,
    "prog/dev-checklist.md": `# task-prog · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(["| T1 | a | feat01 场景1 | [x] 🟢 |", "| T2 | b | feat01 场景2 | [ ] ▶️ |"])}\n`,
    "mixed/dev-checklist.md": `# task-mixed · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(["| T1 | a | feat01 场景1 | [x] ✅ |", "| T2 | b | feat01 场景2 | [ ] ⏳ |"])}\n`,
    "todo/dev-checklist.md": `# task-todo · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(["| T1 | a | feat01 场景1 | [ ] ⏳ |"])}\n`,
    "review/dev-checklist.md": `# task-review · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(["| T1 | a | feat01 场景1 | [x] 🟢 |", "| T2 | b | feat01 场景2 | [!] 🔴 |"])}\n`,
  });
  const plan = scanProject(root);
  const status = Object.fromEntries(
    plan.tasks.map((t) => [t.doc.split("/")[4], t.status]),
  );
  assert.equal(status["done"], "已验收");
  assert.equal(status["prog"], "进行中");
  assert.equal(status["mixed"], "进行中");
  assert.equal(status["todo"], "待开始");
  assert.equal(status["review"], "待验收");
});

test("推导规则：没有任务表且状态未知 → 搁置；README.md 不算任务", () => {
  const root = makeProject({
    "lonely.md": "# 任务：孤儿\n\n> 状态：未知\n\n## 目标\n\n做点什么。\n",
    "README.md": "# 说明\n\n> 状态：已完成\n",
  });
  const plan = scanProject(root);
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].status, "搁置");
  assert.equal(plan.tasks[0].title, "孤儿");
});

test("标题：「·」后是通用词时用目录名，其他情况取「·」后的部分", () => {
  const root = makeProject({
    "task-a/dev-checklist.md": "# task-a · 清单\n> 创建: 2026-01-01\n",
    "task-b/dev-checklist.md": "# task-b · 模型与回执\n> 创建: 2026-01-01\n",
  });
  const titles = Object.fromEntries(
    scanProject(root).tasks.map((t) => [t.doc.split("/")[4], t.title]),
  );
  assert.equal(titles["task-a"], "task-a");
  assert.equal(titles["task-b"], "模型与回执");
});

test("日期与 feats：兼容「创建于」无冒号，以及一行里「创建：」；feats 来自 Spec 链接与场景回指列", () => {
  const root = makeProject({
    "x/dev-checklist.md":
      "# task-x · 测试\n> 归属：演示；创建：2026-02-03；状态：进行中\n> Spec [feat07](../../spec.md#feat07)\n\n" +
      tableWith(["| T1 | a | map-terrain:feat66 场景4 | [ ] ⏳ |"]) +
      "\n",
    "y/dev-checklist.md":
      "# task-y · 测试\n> 创建于 2026-02-04\n> 本轮范围：feat01 场景1\n",
  });
  const plan = scanProject(root);
  const x = plan.tasks.find((t) => t.doc.includes("/x/"));
  const y = plan.tasks.find((t) => t.doc.includes("/y/"));
  assert.equal(x.createdAt, "2026-02-03T00:00:00.000Z");
  assert.equal(y.createdAt, "2026-02-04T00:00:00.000Z");
  assert.deepEqual(x.feats, ["feat07", "map-terrain:feat66"]);
  assert.deepEqual(y.feats, ["feat01"]);
});

test("摘要：没有「本轮范围」或「目标」时取头部之后的第一段正文；第一段是表格则留空并写 warning", () => {
  const root = makeProject({
    "p/dev-checklist.md":
      "# task-p · 测试\n> 创建: 2026-01-01\n> 状态：进行中\n\n## 说明\n\n这是第一段正文。\n",
    "q/dev-checklist.md":
      "# task-q · 测试\n> 创建: 2026-01-01\n\n" +
      tableWith(["| T1 | a | feat01 | [ ] ⏳ |"]) +
      "\n",
  });
  const plan = scanProject(root);
  const p = plan.tasks.find((t) => t.doc.includes("/p/"));
  const q = plan.tasks.find((t) => t.doc.includes("/q/"));
  assert.equal(p.summary, "这是第一段正文。");
  assert.equal(q.summary, "");
  assert.ok(
    plan.warnings.some((w) => w.startsWith(q.doc) && w.includes("表格")),
  );
});

test("降级：状态行含「未通」「未验」「维持 🟡」或「🟡」时，已验收降为待验收并写 warning", () => {
  const root = makeProject({
    "a/dev-checklist.md":
      "# task-a · 测试\n> 创建: 2026-01-01\n> 状态：已完成（场景 6 未通）\n",
    "b/dev-checklist.md":
      "# task-b · 测试\n> 创建: 2026-01-01\n> 状态：已完成（未验 3 项）\n",
    "c/dev-checklist.md":
      "# task-c · 测试\n> 创建: 2026-01-01\n> 状态：已完成，维持 🟡\n",
    "d/dev-checklist.md":
      "# task-d · 测试\n> 创建: 2026-01-01\n> 状态：已完成\n",
  });
  const st = Object.fromEntries(
    scanProject(root).tasks.map((t) => [t.doc.split("/")[4], t.status]),
  );
  assert.equal(st.a, "待验收");
  assert.equal(st.b, "待验收");
  assert.equal(st.c, "待验收");
  assert.equal(st.d, "已验收");
});

test("编号不在清单：引用了不存在的 feat 编号时不收，并写 warning", () => {
  const root = makeProject({
    "z/dev-checklist.md":
      "# task-z · 测试\n> 创建: 2026-01-01\n> 本轮范围：feat01 场景1、feat09 场景2\n",
  });
  const plan = scanProject(root);
  const z = plan.tasks.find((t) => t.doc.includes("/z/"));
  assert.deepEqual(z.feats, ["feat01"]);
  assert.ok(
    plan.warnings.some(
      (w) => w.includes("引用了 feat09") && w.includes("没有这个编号"),
    ),
  );
});

test("正式 CLI 经普通 MCP 导入并重复补扫，凭据不出现在回执", async (t) => {
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const { execFileSync } = await import("node:child_process");
  const { createPlatform } = await import("../src/server/transport/http.js");
  const root = makeProject({
    "a/dev-checklist.md": "# 任务\n> 状态：已完成\n> 本轮范围：feat01\n",
  });
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", [
    "-C",
    root,
    "remote",
    "add",
    "origin",
    "https://user:secret@example.com/group/repo.git",
  ]);
  const storage = makeTempDir("mcp");
  const platform = createPlatform({
    dbPath: join(storage, "db"),
    workspace: storage,
    mode: "fake",
  });
  const server = createServer(platform.app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await platform.service.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    platform.store.close();
  });
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const cli = join(
    process.cwd(),
    ".agents/skills/x-mingting-tools/scripts/record-import/import.ts",
  );
  const run = () =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cli, root, "--url", url]);
      let out = "",
        err = "";
      child.stdout.on("data", (x) => (out += x));
      child.stderr.on("data", (x) => (err += x));
      child.on("close", (code) =>
        code === 0 ? resolve(out) : reject(new Error(err)),
      );
    });
  const first = await run();
  const again = await run();
  assert.equal(JSON.parse(first).tasks.created, 1);
  assert.equal(JSON.parse(again).tasks.existing, 1);
  assert.ok(!`${first}${again}`.includes("secret"));
});

test("覆盖率证据、说明目录与跨模块功能编号按源文档处理", () => {
  // 覆盖率只从任务目录的 evidence 读取；说明目录和 README 不生成任务。
  const root = makeProject({
    "task-a/dev-checklist.md":
      "# 任务\n> 状态：进行中\n> 本轮范围：feat01、other:feat02\n",
    "README.md": "# 说明\n",
    "notes/notes.md": "# 备注\n",
  });
  const evidence = join(root, "docs/spec/demo/tasks/task-a/evidence");
  mkdirSync(evidence, { recursive: true });
  writeFileSync(
    join(evidence, "coverage.json"),
    JSON.stringify({ percent: 92.5, tests_ok: true }),
  );
  mkdirSync(join(root, "docs/spec/other"), { recursive: true });
  writeFileSync(
    join(root, "docs/spec/other/spec.md"),
    "# 其他模块\n\n内容\n\n## feat02 示例\n",
  );
  const plan = scanProject(root);
  assert.equal(plan.tasks.length, 1);
  assert.equal(
    plan.tasks[0].doc,
    "docs/spec/demo/tasks/task-a/dev-checklist.md",
  );
  assert.deepEqual(plan.tasks[0].metrics, { 覆盖率: "92.5%", 测试: "通过" });
  assert.deepEqual(plan.tasks[0].feats, ["feat01", "other:feat02"]);
  assert.ok(
    plan.warnings.some((w) => w.includes("tasks/notes") && w.includes("跳过")),
  );
});

// 历史文档使用当前明庭的「已验收」状态时，导入保留验收状态。
test("识别已验收状态，不误判为搁置", () => {
  const root = makeProject({ "accepted.md": "# 已验收任务\n> 状态：已验收\n" });
  const plan = scanProject(root, {});
  assert.equal(plan.tasks[0].status, "已验收");
  assert.ok(
    plan.warnings.every((warning) => !warning.includes("状态行认不出")),
  );
});
