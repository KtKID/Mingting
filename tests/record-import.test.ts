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
import { pathToFileURL } from "node:url";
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
  const serverLogs = [];
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level];
    t.mock.method(console, level, (...args) => {
      serverLogs.push(args.map((arg) => String(arg)).join(" "));
      original.apply(console, args);
    });
  }
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const { execFileSync } = await import("node:child_process");
  const { createPlatform } = await import("../src/server/transport/http.js");
  const { loadConfig } = await import("../src/server/config.js");
  const { DatabaseSync } = await import("node:sqlite");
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
    "https://fake-import-account:fake-import-token@example.com/group/repo.git",
  ]);
  const storage = makeTempDir("mcp");
  const configPath = join(storage, "config.yaml");
  writeFileSync(
    configPath,
    "tasks:\n  wakeupResultTextLimit: 100\nrecords:\n  titleMaxChars: 8\n  summaryMaxChars: 12\n",
  );
  const limits = loadConfig(configPath).records;
  // 实际配置上限 N 与 N+1 均经正式 CLI 扫描并写入。
  for (const delta of [0, 1]) {
    const dir = join(root, `docs/spec/demo/tasks/boundary-${delta}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "dev-checklist.md"),
      `# ${"题".repeat(limits.titleMaxChars + delta)}\n> 状态：进行中\n> 本轮范围：${"摘".repeat(limits.summaryMaxChars + delta)}\n`,
    );
  }
  const dbPath = join(storage, "db");
  const platform = createPlatform({
    dbPath,
    workspace: storage,
    mode: "fake",
    configPath,
  });
  const db = new DatabaseSync(dbPath);
  const executionTables = [
    "tasks",
    "runs",
    "approvals",
    "events",
    "deliveries",
    "leases",
    "run_audit",
    "task_turns",
    "task_communications",
    "task_wakeup_targets",
    "task_wakeup_events",
  ];
  const executionSnapshot = () =>
    Object.fromEntries(
      executionTables.map((name) => [
        name,
        db.prepare(`SELECT * FROM ${name}`).all(),
      ]),
    );
  const before = executionSnapshot();
  const server = createServer(platform.app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await platform.service.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    db.close();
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
        code === 0 ? resolve({ out, err }) : reject(new Error(err)),
      );
    });
  const first = await run();
  const again = await run();
  assert.equal(JSON.parse(first.out).tasks.created, 3);
  assert.equal(JSON.parse(again.out).tasks.existing, 3);
  for (const credential of ["fake-import-account", "fake-import-token"]) {
    assert.ok(
      !`${first.out}${first.err}${again.out}${again.err}`.includes(credential),
    );
    assert.ok(!serverLogs.join("\n").includes(credential));
  }
  const rows = db.prepare("SELECT doc, data FROM record_tasks").all();
  for (const delta of [0, 1]) {
    const task = JSON.parse(
      rows.find((row) => row.doc.includes(`boundary-${delta}`)).data,
    );
    assert.equal(task.title, "题".repeat(limits.titleMaxChars));
    assert.equal(
      task.summary,
      delta
        ? "摘".repeat(limits.summaryMaxChars - 1) + "…"
        : "摘".repeat(limits.summaryMaxChars),
    );
  }
  assert.deepEqual(executionSnapshot(), before);
  const stored = [
    "record_projects",
    "record_items",
    "record_tasks",
    "record_events",
  ].flatMap((name) => db.prepare(`SELECT * FROM ${name}`).all());
  for (const credential of ["fake-import-account", "fake-import-token"])
    assert.ok(!JSON.stringify(stored).includes(credential));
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

test("正式 CLI 接收 SSE 工具响应并处理远端失败", async (t) => {
  const { createServer } = await import("node:http");
  const { spawn, execFileSync } = await import("node:child_process");
  const root = makeProject({ "a.md": "# 测试\n> 状态：待开始\n" });
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", [
    "-C",
    root,
    "remote",
    "add",
    "origin",
    "https://example.com/group/cli.git",
  ]);
  const calls = [];
  let fail = false;
  // 本地 MCP 样本返回真实 Streamable HTTP 的 SSE 消息格式。
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    calls.push(request.params.name);
    res.setHeader("content-type", "text/event-stream");
    const result = fail === "limit"
      ? {
          isError: true,
          structuredContent: {
            code: "limit_exceeded",
            message: "summary 超过上限 500，请缩短",
          },
          content: [{ type: "text", text: "private remote failure" }],
        }
      : fail
      ? {
          isError: true,
          content: [{ type: "text", text: "private remote failure" }],
        }
      : request.params.name === "resolve_project"
        ? {
            structuredContent: {
              project: { id: "P-test" },
              limits: { titleMaxChars: 50, summaryMaxChars: 500 },
            },
          }
        : {
            structuredContent: {
              items: { created: 1, existing: 0 },
              tasks: { created: 1, existing: 0 },
            },
          };
    res.end(
      `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: request.id, result })}\n\n`,
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const cli = join(
    process.cwd(),
    ".agents/skills/x-mingting-tools/scripts/record-import/import.ts",
  );
  const run = () =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [cli, root, "--url", url]);
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
  const success = await run();
  assert.equal(success.code, 0);
  assert.equal(JSON.parse(success.stdout).tasks.created, 1);
  assert.deepEqual(calls, ["resolve_project", "import_records"]);
  fail = true;
  const failure = await run();
  assert.equal(failure.code, 1);
  assert.match(failure.stderr, /导入失败/);
  assert.doesNotMatch(failure.stderr, /private remote failure/);
  assert.equal(failure.stdout, "");
  assert.deepEqual(calls, [
    "resolve_project",
    "import_records",
    "resolve_project",
  ]);
  // 明庭的结构化错误原样给出错误码和说明。
  fail = "limit";
  const limited = await run();
  assert.equal(limited.code, 1);
  assert.match(limited.stderr, /resolve_project 返回 limit_exceeded：summary 超过上限 500/);
  assert.doesNotMatch(limited.stderr, /private remote failure/);
});

test("功能正文链接越界、断链和符号链接均不读取", () => {
  // 构造可读的越界文档，确认其编号不会混入扫描结果。
  const root = makeTempDir("link-boundary");
  const outside = makeTempDir("outside");
  const moduleDir = join(root, "docs/spec/demo");
  mkdirSync(moduleDir, { recursive: true });
  mkdirSync(join(root, "private"), { recursive: true });
  writeFileSync(join(root, "private/hidden.md"), "## X99 越界\n");
  writeFileSync(join(outside, "hidden.md"), "## X98 越界\n");
  symlinkSync(join(outside, "hidden.md"), join(moduleDir, "linked.md"));
  writeFileSync(
    join(moduleDir, "spec.md"),
    "# 项目\n\n摘要\n\n## 功能正文\n\n[越界](../../../private/hidden.md)\n[断链](missing.md)\n[符号链接](linked.md)\n",
  );
  const result = scanProject(root, {});
  assert.deepEqual(result.items[0].features, []);
  assert.ok(
    result.warnings.some(
      (w) => w.includes("linked.md") && w.includes("符号链接"),
    ),
  );
});

test("功能正文链接读取项目内文档并提取功能编号", () => {
  // 有效链接经过路径检查后，功能正文中的编号进入事项清单。
  const root = makeTempDir("feature-document");
  const dir = join(root, "docs/spec/demo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "spec.md"),
    "# 事项\n\n摘要\n\n## 功能正文\n\n[功能](features.md)\n",
  );
  writeFileSync(join(dir, "features.md"), "## A1 地图\n\n## A2 战斗\n");
  const plan = scanProject(root, {});
  assert.deepEqual(plan.items[0].features, ["A1", "A2"]);
});

test("路径检查时文件消失会跳过扫描", async (t) => {
  // 模拟 existsSync 之后、lstatSync 之前目录消失的竞争窗口。
  const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const root = makeProject({});
  const specRoot = join(root, "docs/spec");
  const original = fs.lstatSync;
  let injected = false;
  const mocked = t.mock.method(fs, "lstatSync", (path, ...args) => {
    if (path === specRoot && !injected) {
      injected = true;
      const error = new Error("文件已消失");
      error.code = "ENOENT";
      throw error;
    }
    return original(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const plan = scanProject(root, {});
    assert.equal(injected, true);
    assert.deepEqual(plan.items, []);
    assert.deepEqual(plan.tasks, []);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("原生扫描任务正文并跳过缺少锚点或路径的链接", async () => {
  const { execFileSync } = await import("node:child_process");
  const root = makeProject({
    "body.md":
      "# 任务\n> 状态：进行中\n\n## 目标\n\n第一行正文\n第二行正文\n\n[无锚点](../../spec.md) [无路径](#feat01)\n",
  });
  const scanner = join(
    process.cwd(),
    ".agents/skills/x-mingting-tools/scripts/record-import/scan.ts",
  );
  // 原生 Node 执行正式扫描器，验证多行正文和两类不完整链接。
  const program = `import { scanProject } from ${JSON.stringify(pathToFileURL(scanner).href)}; process.stdout.write(JSON.stringify(scanProject(process.argv[1], {})));`;
  const plan = JSON.parse(
    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", program, root],
      { encoding: "utf8" },
    ),
  );
  assert.equal(plan.tasks[0].summary, "第一行正文第二行正文");
  assert.deepEqual(plan.tasks[0].feats, []);
});

test("导入脚本在目录名超过 50 字时截断项目名，不触发上限错误", async (t) => {
  const { createServer } = await import("node:http");
  const { execFileSync, spawn } = await import("node:child_process");
  const { createPlatform } = await import("../src/server/transport/http.js");
  const storage = makeTempDir("long-name-storage");
  const repo = join(makeTempDir("long-name-parent"), "p".repeat(60));
  mkdirSync(join(repo, "docs/spec/demo"), { recursive: true });
  writeFileSync(join(repo, "docs/spec/demo/spec.md"), "# 规格\n");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", [
    "-C",
    repo,
    "remote",
    "add",
    "origin",
    "https://github.com/example/long-name.git",
  ]);
  const platform = createPlatform({
    dbPath: join(storage, "db"),
    workspace: storage,
    mode: "fake",
  });
  const server = createServer(platform.app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  t.after(async () => {
    await platform.service.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    platform.store.close();
  });
  const importer = join(
    process.cwd(),
    ".agents/skills/x-mingting-tools/scripts/record-import/import.ts",
  );
  const out = await new Promise<string>((resolveOut, rejectOut) => {
    const child = spawn(
      process.execPath,
      [importer, repo, "--url", `http://127.0.0.1:${address.port}/mcp`],
      { encoding: "utf8" },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) =>
      code === 0 ? resolveOut(stdout) : rejectOut(new Error(stderr || `exit ${code}`)),
    );
  });
  assert.equal(JSON.parse(out).items.created, 1);
  assert.equal(
    platform.store.taskRecords.projects().find((p) => p.id !== "P-misc")?.name,
    "p".repeat(49) + "…",
  );
});
