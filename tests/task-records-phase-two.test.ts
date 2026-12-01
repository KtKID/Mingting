import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  outputs,
  taskRecordTreeResponseSchema,
  taskRecordImportResponseSchema,
} from "../src/shared/task-records.js";
import { createPlatform } from "../src/server/transport/http.js";

test("批量导入只补缺并在非法行时整体回滚", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "records-phase-two-"));
  const platform = createPlatform({
    dbPath: join(root, "db"),
    workspace: root,
    mode: "fake",
  });
  const server = createServer(platform.app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    await platform.service.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    platform.store.close();
    rmSync(root, { recursive: true, force: true });
  });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${address.port}/mcp`),
    ),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      structuredContent: any;
    };
  const project = (
    await call("resolve_project", {
      git_remotes: ["https://github.com/example/test"],
    })
  ).structuredContent.project;
  const plan = {
    items: [
      {
        doc: "docs/spec/a.md",
        title: "事项",
        summary: "摘要",
        features: ["feat01"],
      },
    ],
    tasks: [
      {
        doc: "docs/spec/task.md",
        itemDoc: "docs/spec/a.md",
        title: "任务",
        summary: "摘要",
        type: "开发",
        status: "已验收",
        feats: ["feat01"],
      },
    ],
  };
  const preItem = await call("record_item", {
    project_id: project.id,
    doc: "docs/spec/a.md",
    title: "原事项",
    summary: "原摘要",
    features: ["feat01"],
  });
  await call("update_item", {
    item_id: preItem.structuredContent.item.id,
    archived: true,
  });
  const first = await call("import_records", { project_id: project.id, plan });
  assert.equal(first.isError, undefined);
  const archived = await call("update_item", {
    item_id: preItem.structuredContent.item.id,
    archived: true,
  });
  assert.equal(archived.structuredContent.changed, false);
  assert.equal(archived.structuredContent.item.title, "原事项");
  assert.equal(first.structuredContent.tasks.created, 1);
  const again = await call("import_records", { project_id: project.id, plan });
  assert.equal(again.structuredContent.tasks.existing, 1);
  const detail = await call("get_task_record", {
    task_id: first.structuredContent.tasks.rows[0].id,
  });
  assert.equal(detail.structuredContent.task.acceptedBy, "历史导入");
  assert.equal(detail.structuredContent.events.length, 1);
  const live = await call("record_task", {
    project_id: project.id,
    item_id: preItem.structuredContent.item.id,
    doc: "docs/spec/live.md",
    title: "新任务",
    type: "开发",
    summary: "",
    actor: "codex@mac",
  });
  assert.equal(live.isError, undefined);
  // 活跃任务复扫必须保留全部持久字段与事件，即使源文档描述已经变化。
  const liveId = live.structuredContent.task.id;
  await call("update_task_record", {
    task_id: liveId,
    actor: "codex@mac",
    to: "已接单",
    summary: "正在处理",
  });
  await call("update_task_record", {
    task_id: liveId,
    actor: "codex@mac",
    to: "进行中",
    metrics: { 进度: 7 },
  });
  const beforeRescan = await call("get_task_record", { task_id: liveId });
  const rescan = await call("import_records", {
    project_id: project.id,
    plan: {
      items: [],
      tasks: [
        {
          doc: "docs/spec/live.md",
          title: "文档中的新标题",
          type: "修复",
          summary: "文档中的新摘要",
          status: "已验收",
          feats: ["feat99"],
          metrics: { 进度: 99 },
        },
      ],
    },
  });
  assert.equal(rescan.structuredContent.tasks.existing, 1);
  assert.equal(rescan.structuredContent.tasks.rows[0].id, liveId);
  const afterRescan = await call("get_task_record", { task_id: liveId });
  assert.deepEqual(
    afterRescan.structuredContent,
    beforeRescan.structuredContent,
  );
  const reopened = await call("update_item", {
    item_id: preItem.structuredContent.item.id,
    archived: false,
  });
  assert.equal(reopened.structuredContent.changed, false);
  const concurrentPlan = {
    items: [],
    tasks: [
      {
        doc: "docs/spec/concurrent.md",
        title: "并发",
        summary: "",
        type: "开发",
        status: "进行中",
      },
    ],
  };
  const concurrent = await Promise.all([
    call("import_records", { project_id: project.id, plan: concurrentPlan }),
    call("import_records", { project_id: project.id, plan: concurrentPlan }),
  ]);
  assert.deepEqual(
    concurrent.map((r) => r.structuredContent.tasks.created).sort(),
    [0, 1],
  );
  const missing = await call("import_records", {
    project_id: project.id,
    plan: {
      items: [{ doc: "docs/rollback.md", title: "回滚", summary: "" }],
      tasks: [
        { ...plan.tasks[0], doc: "docs/bad.md", itemDoc: "docs/missing.md" },
      ],
    },
  });
  assert.equal(missing.isError, true);
  const afterMissing = await call("import_records", {
    project_id: project.id,
    plan: {
      items: [{ doc: "docs/rollback.md", title: "回滚", summary: "" }],
      tasks: [],
    },
  });
  assert.equal(afterMissing.structuredContent.items.created, 1);
  const bad = await call("import_records", {
    project_id: project.id,
    plan: {
      items: [{ doc: "docs/new.md", title: "新", summary: "" }],
      tasks: [{ ...plan.tasks[0], doc: "../escape" }],
    },
  });
  assert.equal(bad.isError, true);
  // 一期旧记录没有 features，树读取应给出空列表。
  platform.store.taskRecords.putItem({
    id: "I-legacy",
    projectId: project.id,
    doc: "docs/legacy.md",
    title: "旧事项",
    summary: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });
  const quick = await call("quick_record", {
    project_id: project.id,
    title: "含路径的快记",
    summary: "摘要",
    request_id: "path-filter",
    actor: "codex@mac",
    refs: [
      join(root, "private"),
      "C:\\private\\note",
      "https://github.com/example/test",
    ],
  });
  const boot = await fetch(`http://127.0.0.1:${address.port}/api/bootstrap`);
  const cookie = boot.headers.get("set-cookie")!.split(";")[0];
  const { csrf } = (await boot.json()) as { csrf: string };
  const base = `http://127.0.0.1:${address.port}`;
  const treeResponse = await fetch(base + "/api/task-records/tree", {
    headers: { cookie },
  });
  const tree = taskRecordTreeResponseSchema.parse(await treeResponse.json());
  assert.equal(
    tree.projects
      .find((p) => p.id === project.id)
      ?.items.find((item) => item.id === preItem.structuredContent.item.id)
      ?.coveredFeatures[0],
    "feat01",
  );
  assert.deepEqual(
    tree.projects
      .find((p) => p.id === project.id)
      ?.items.find((item) => item.id === "I-legacy")?.features,
    [],
  );
  assert.ok(!JSON.stringify(tree).includes(root));
  const detailResponse = await fetch(
    base + "/api/task-records/tasks/" + quick.structuredContent.task.id,
    { headers: { cookie } },
  );
  assert.equal(detailResponse.status, 200);
  const webDetail = outputs.get_task_record.parse(await detailResponse.json());
  assert.deepEqual(webDetail.task.refs, ["https://github.com/example/test"]);
  assert.deepEqual(webDetail.events[0].refs, [
    "https://github.com/example/test",
  ]);
  const unknown = await fetch(base + "/api/task-records/tasks/T-unknown", {
    headers: { cookie },
  });
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: "任务不存在，请检查编号" });
  const noSession = await fetch(base + "/api/task-records/tree");
  assert.equal(noSession.status, 403);
  const repo = join(root, "project");
  mkdirSync(join(repo, "docs/spec"), { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", [
    "-C",
    repo,
    "remote",
    "add",
    "origin",
    "https://github.com/example/other",
  ]);
  writeFileSync(join(repo, "docs/spec/spec.md"), "# 示例\n");
  const mismatch = await fetch(base + "/api/task-records/import", {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      "x-csrf-token": csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ projectRoot: repo, projectId: project.id }),
  });
  assert.equal(mismatch.status, 400);
  assert.ok(!(await mismatch.text()).includes(root));
  const afterMismatch = taskRecordTreeResponseSchema.parse(
    await (
      await fetch(base + "/api/task-records/tree", { headers: { cookie } })
    ).json(),
  );
  assert.deepEqual(afterMismatch, tree);

  const imported = await fetch(base + "/api/task-records/import", {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      "x-csrf-token": csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ projectRoot: repo }),
  });
  assert.equal(imported.status, 200, await imported.clone().text());
  const receipt = taskRecordImportResponseSchema.parse(await imported.json());
  assert.ok(receipt.projectId);
  assert.ok(Array.isArray(receipt.warnings));
  const invalidPath = await fetch(base + "/api/task-records/import", {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      "x-csrf-token": csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ projectRoot: join(root, "missing-secret") }),
  });
  assert.ok([400, 422, 503].includes(invalidPath.status));
  assert.ok(!(await invalidPath.text()).includes(root));
  const noCsrf = await fetch(base + "/api/task-records/import", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ projectRoot: repo }),
  });
  assert.equal(noCsrf.status, 403);
  const retry = await call("import_records", {
    project_id: project.id,
    plan: {
      items: [{ doc: "docs/new.md", title: "新", summary: "" }],
      tasks: [],
    },
  });
  assert.equal(retry.structuredContent.items.created, 1);
});

test("浏览器读取不加载扫描器，详情意外错误统一脱敏", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "records-read-canary-"));
  const marker = join(root, "importer-loaded");
  const importer = join(root, "canary.mjs");
  // 模块加载即写标记，扫描结果留空；GET 必须保持标记不存在。
  writeFileSync(
    importer,
    `import {writeFileSync} from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'loaded');\nexport function readGitRemotes() { return ["https://github.com/example/canary"]; }\nexport function scanProject() { return {items: [], tasks: [], warnings: []}; }\n`,
  );
  const configPath = join(root, "config.yaml");
  writeFileSync(
    configPath,
    `tasks:\n  wakeupResultTextLimit: 5000\nrecords:\n  importerPath: ${JSON.stringify(importer)}\n`,
  );
  const platform = createPlatform({
    dbPath: join(root, "db"),
    workspace: root,
    mode: "fake",
    configPath,
  });
  const server = createServer(platform.app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const client = new Client({ name: "canary-test", version: "1" });
  t.after(async () => {
    await client.close();
    await platform.service.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    platform.store.close();
    rmSync(root, { recursive: true, force: true });
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp")),
  );
  const result = await client.callTool({
    name: "quick_record",
    arguments: {
      title: "读取",
      summary: "摘要",
      request_id: "canary",
      actor: "codex@mac",
    },
  });
  const taskId = (result.structuredContent as { task: { id: string } }).task.id;
  const boot = await fetch(base + "/api/bootstrap");
  const cookie = boot.headers.get("set-cookie")!.split(";")[0];
  const { csrf } = (await boot.json()) as { csrf: string };
  assert.equal(
    (await fetch(base + "/api/task-records/tree", { headers: { cookie } }))
      .status,
    200,
  );
  assert.equal(
    (
      await fetch(base + "/api/task-records/tasks/" + taskId, {
        headers: { cookie },
      })
    ).status,
    200,
  );
  assert.equal(existsSync(marker), false);
  // 存储读取突然抛出含敏感内容的异常，HTTP 只能返回统一错误。
  const fault = t.mock.method(platform.store.taskRecords, "task", () => {
    throw new Error("private-storage-failure");
  });
  const failed = await fetch(base + "/api/task-records/tasks/" + taskId, {
    headers: { cookie },
  });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "服务错误" });
  fault.mock.restore();
  const repo = join(root, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", repo]);
  const imported = await fetch(base + "/api/task-records/import", {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      "x-csrf-token": csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ projectRoot: repo }),
  });
  assert.equal(imported.status, 200, await imported.clone().text());
  assert.equal(existsSync(marker), true);
});
