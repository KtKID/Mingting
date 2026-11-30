import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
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
      git_remote: "https://github.com/example/test",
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
  assert.ok(!JSON.stringify(tree).includes(root));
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
