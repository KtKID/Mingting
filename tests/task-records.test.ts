import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPlatform } from "../src/server/transport/http.js";

test("任务记录 MCP：登记、状态、接手、快记与存储约束", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "task-records-"));
  const dbPath = join(root, "db.sqlite");
  const platform = createPlatform({ dbPath, workspace: root, mode: "fake" });
  const server = createServer(platform.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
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
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return r as { isError?: boolean; structuredContent: any };
  };
  await client.listTools();
  let notifications = 0;
  platform.store.onChange = () => notifications++;
  const p = await call("resolve_project", {
    git_remotes: ["https://user:token@github.com/KtKID/foo.git"],
  });
  assert.ok(!p.isError);
  const project = p.structuredContent.project;
  for (const remote of [
    "git@github.com:KtKID/foo.git",
    "ssh://git@github.com:22/KtKID/foo",
    "https://github.com/KtKID/foo.git",
    "https://user:token@github.com/KtKID/foo/",
  ])
    assert.equal(
      (await call("resolve_project", { git_remotes: [remote] }))
        .structuredContent.project.id,
      project.id,
    );
  // GitHub 和 Gitea 同时配置时并入同一项目，之后只配 Gitea 也能找到；
  // 指向本机目录的 remote 跳过。
  const withGitea = await call("resolve_project", {
    git_remotes: [
      "ssh://git@gitea.home:2222/ktkid/foo.git",
      "https://github.com/KtKID/foo.git",
      "/backup/foo.git",
      "C:/backup/foo",
    ],
  });
  assert.equal(withGitea.structuredContent.project.id, project.id);
  assert.equal(withGitea.structuredContent.created, false);
  assert.deepEqual(withGitea.structuredContent.project.remotes, [
    "github.com/ktkid/foo",
    "gitea.home/ktkid/foo",
  ]);
  assert.equal(
    (
      await call("resolve_project", {
        git_remotes: ["https://gitea.home/ktkid/foo"],
      })
    ).structuredContent.project.id,
    project.id,
  );
  const separate = (
    await call("resolve_project", {
      git_remotes: ["https://gitea.home/ktkid/bar.git"],
    })
  ).structuredContent.project;
  assert.equal(
    (
      await call("resolve_project", {
        git_remotes: [
          "https://gitea.home/ktkid/bar.git",
          "https://github.com/KtKID/foo.git",
        ],
      })
    ).structuredContent.code,
    "conflict",
  );
  assert.notEqual(separate.id, project.id);
  assert.equal(p.structuredContent.limits.summaryMaxChars, 500);
  const item = (
    await call("record_item", {
      project_id: project.id,
      title: "事项",
      summary: "摘要",
      doc: "docs/spec.md",
    })
  ).structuredContent.item;
  const args = {
    project_id: project.id,
    item_id: item.id,
    title: "任务",
    type: "开发",
    doc: "docs/task.md",
    summary: "摘要",
    actor: "codex@mac",
    phase: 1,
    feats: ["feat01", "feat02"],
    branch: "feature/test",
  };
  const first = await call("record_task", args);
  const task = first.structuredContent.task;
  assert.equal(task.status, "待开始");
  assert.equal(task.phase, 1);
  assert.deepEqual(task.feats, ["feat01", "feat02"]);
  assert.equal(task.branch, "feature/test");
  const duplicate = await call("record_task", { ...args, title: "新标题" });
  assert.equal(duplicate.structuredContent.changed, false);
  assert.equal(duplicate.structuredContent.task.title, "任务");
  assert.equal(duplicate.structuredContent.task.id, task.id);
  assert.equal(
    (await call("get_task_record", { task_id: task.id })).structuredContent
      .events.length,
    1,
  );
  await new Promise((r) => setTimeout(r, 5));
  for (const to of ["已接单", "进行中", "待验收"])
    assert.ok(
      !(
        await call("update_task_record", {
          task_id: task.id,
          actor: "codex@mac",
          to,
        })
      ).isError,
    );
  // 服务端不校验执行者：另一台设备直接推进状态即成为执行者。
  await new Promise((r) => setTimeout(r, 5));
  const handover = await call("update_task_record", {
    task_id: task.id,
    actor: "codex@linux",
    to: "进行中",
    metrics: { 面数: "3200", 贴图: "2" },
  });
  assert.ok(!handover.isError);
  assert.equal(handover.structuredContent.task.assignee, "codex@linux");
  await call("update_task_record", {
    task_id: task.id,
    actor: "codex@linux",
    to: "待验收",
    summary: "交付模型",
    metrics: { 面数: "3000" },
  });
  const accepted = await call("update_task_record", {
    task_id: task.id,
    actor: "codex@mac",
    to: "已验收",
    accepted_by: "用户",
    acceptance_note: "可以",
  });
  assert.equal(accepted.structuredContent.task.metrics.贴图, "2");
  assert.equal(
    (
      await call("update_task_record", {
        task_id: task.id,
        actor: "codex@mac",
        to: "进行中",
      })
    ).structuredContent.code,
    "immutable",
  );
  const detail = (await call("get_task_record", { task_id: task.id }))
    .structuredContent;
  assert.equal(detail.task.acceptedBy, "用户");
  assert.equal(detail.task.acceptanceNote, "可以");
  assert.equal(detail.task.assignee, "codex@linux");
  // 精确核对时间线，防止读取时把最后一位执行者或交付摘要套到历史事件。
  assert.deepEqual(
    detail.events.map(
      ({
        actor,
        kind,
        from,
        to,
        summary,
      }: {
        actor: string;
        kind: string;
        from: string | null;
        to: string | null;
        summary?: string;
      }) => [actor, kind, from, to, summary],
    ),
    [
      ["codex@mac", "create", null, "待开始", "摘要"],
      ["codex@mac", "status", "待开始", "已接单", "摘要"],
      ["codex@mac", "status", "已接单", "进行中", "摘要"],
      ["codex@mac", "status", "进行中", "待验收", "摘要"],
      ["codex@linux", "status", "待验收", "进行中", "摘要"],
      ["codex@linux", "status", "进行中", "待验收", "交付模型"],
      ["codex@mac", "status", "待验收", "已验收", "交付模型"],
    ],
  );
  assert.deepEqual(
    detail.events.map((e: any) => e.at),
    [...detail.events.map((e: any) => e.at)].sort(),
  );
  assert.equal(
    (await call("list_task_records", { project_id: project.id }))
      .structuredContent.tasks.length,
    0,
  );
  const quickArgs = {
    title: "快记",
    summary: "完成",
    request_id: "r-1",
    actor: "codex@mac",
  };
  const quick = await call("quick_record", quickArgs);
  assert.equal(quick.structuredContent.task.projectId, "P-misc");
  const quickBefore = (
    await call("get_task_record", { task_id: quick.structuredContent.task.id })
  ).structuredContent;
  const quickRetry = await call("quick_record", quickArgs);
  assert.equal(quickRetry.structuredContent.changed, false);
  assert.equal(
    quickRetry.structuredContent.task.id,
    quick.structuredContent.task.id,
  );
  assert.deepEqual(
    (
      await call("get_task_record", {
        task_id: quick.structuredContent.task.id,
      })
    ).structuredContent,
    quickBefore,
  );
  assert.equal(
    (await call("quick_record", { ...quickArgs, summary: "更新" }))
      .structuredContent.changed,
    true,
  );
  assert.equal(
    (
      await call("record_item", {
        project_id: project.id,
        title: "x",
        summary: "x".repeat(501),
        doc: "x",
      })
    ).structuredContent.code,
    "limit_exceeded",
  );
  const quickAfter = (
    await call("get_task_record", { task_id: quick.structuredContent.task.id })
  ).structuredContent;
  assert.equal(quickAfter.task.summary, "更新");
  assert.equal(quickAfter.events.length, quickBefore.events.length + 1);
  assert.equal(quickAfter.events.at(-1).kind, "update");
  // 回归检查：快记支持通过 update_task_record 修正 refs，并仍遵守 refMaxCount 上限校验。
  const quickRefsUpdated = await call("update_task_record", {
    task_id: quick.structuredContent.task.id,
    actor: "codex@mac",
    refs: ["https://github.com/KtKID/bar"],
  });
  assert.equal(quickRefsUpdated.structuredContent.changed, true);
  assert.deepEqual(quickRefsUpdated.structuredContent.task.refs, [
    "https://github.com/KtKID/bar",
  ]);
  assert.equal(
    (
      await call("update_task_record", {
        task_id: quick.structuredContent.task.id,
        actor: "codex@mac",
        refs: ["r1", "r2", "r3", "r4"],
      })
    ).structuredContent.code,
    "limit_exceeded",
  );
  const projectQuick = await call("quick_record", {
    ...quickArgs,
    project_id: project.id,
    request_id: "project-quick",
  });
  assert.equal(projectQuick.structuredContent.task.projectId, project.id);
  // 边界拒绝后不产生记录，非法参数也走结构化错误。
  const countDb = new DatabaseSync(dbPath);
  const counts = () =>
    Object.fromEntries(
      ["record_projects", "record_items", "record_tasks", "record_events"].map(
        (table) => [
          table,
          (
            countDb.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
              n: number;
            }
          ).n,
        ],
      ),
    );
  const countsBefore = counts();
  for (const [name, input, code] of [
    ["record_task", { ...args, doc: "../outside" }, "invalid_input"],
    ["record_task", { ...args, doc: "C:\\outside" }, "invalid_input"],
    ["record_task", { ...args, doc: "docs//alias" }, "invalid_input"],
    // 不可配置的字段上限。
    ["record_task", { ...args, doc: "cap-type", type: "类".repeat(21) }, "limit_exceeded"],
    ["record_task", { ...args, doc: "cap-branch", branch: "b".repeat(201) }, "limit_exceeded"],
    ["record_task", { ...args, doc: `${"d/".repeat(150)}x` }, "limit_exceeded"],
    [
      "record_task",
      { ...args, doc: "cap-feats", feats: Array.from({ length: 101 }, (_, i) => `f${i}`) },
      "limit_exceeded",
    ],
    ["record_task", { ...args, doc: "cap-feat", feats: ["f".repeat(41)] }, "limit_exceeded"],
    ["record_task", { ...args, doc: "other", actor: "wrong" }, "invalid_input"],
    [
      "update_task_record",
      { task_id: task.id, actor: "codex@mac", to: "不存在" },
      "invalid_input",
    ],
    [
      "record_item",
      {
        project_id: project.id,
        title: "x".repeat(51),
        summary: "x",
        doc: "long",
      },
      "limit_exceeded",
    ],
  ] as const)
    assert.equal((await call(name, input)).structuredContent.code, code);
  for (const [name, input, field, max] of [
    [
      "record_item",
      {
        project_id: project.id,
        title: "x",
        summary: "x".repeat(501),
        doc: "limit-summary",
      },
      "summary",
      500,
    ],
    [
      "record_item",
      {
        project_id: project.id,
        title: "x".repeat(51),
        summary: "x",
        doc: "limit-title",
      },
      "title",
      50,
    ],
    [
      "update_task_record",
      {
        task_id: task.id,
        actor: "codex@mac",
        metrics: Object.fromEntries(
          Array.from({ length: 9 }, (_, i) => [String(i), "v"]),
        ),
      },
      "metrics",
      8,
    ],
  ] as const) {
    const error = (await call(name, input)).structuredContent;
    assert.equal(error.code, "limit_exceeded");
    assert.equal(error.field, field);
    assert.equal(error.max, max);
  }
  assert.deepEqual(counts(), countsBefore);
  countDb.close();
  const other = (
    await call("resolve_project", {
      git_remotes: ["https://github.com/KtKID/fork.git?token=secret"],
    })
  ).structuredContent.project;
  assert.notEqual(other.id, project.id);
  assert.equal(
    (await call("record_task", { ...args, project_id: other.id, doc: "cross" }))
      .structuredContent.code,
    "not_found",
  );
  // 放弃后重新接单，新接单事件的时间与第一次不同。
  const reclaimed = (await call("record_task", { ...args, doc: "reclaimed" }))
    .structuredContent.task;
  await call("update_task_record", {
    task_id: reclaimed.id,
    actor: "codex@mac",
    to: "已接单",
  });
  await call("update_task_record", {
    task_id: reclaimed.id,
    actor: "codex@mac",
    to: "待开始",
  });
  await new Promise((r) => setTimeout(r, 5));
  await call("update_task_record", {
    task_id: reclaimed.id,
    actor: "codex@mac",
    to: "已接单",
  });
  const reHistory = (await call("get_task_record", { task_id: reclaimed.id }))
    .structuredContent;
  assert.notEqual(reHistory.events[1].at, reHistory.events.at(-1).at);
  await call("update_task_record", {
    task_id: reclaimed.id,
    actor: "codex@mac",
    to: "搁置",
    summary: "结束测试",
  });
  const moving = (await call("record_task", { ...args, doc: "docs/move.md" }))
    .structuredContent.task;
  assert.equal(
    (
      await call("update_task_record", {
        task_id: moving.id,
        actor: "codex@mac",
        doc: "docs/moved.md",
      })
    ).structuredContent.changed,
    true,
  );
  assert.equal(
    (await call("record_task", { ...args, doc: "docs/moved.md" }))
      .structuredContent.task.id,
    moving.id,
  );
  assert.notEqual(
    (await call("record_task", { ...args, doc: "docs/move.md" }))
      .structuredContent.task.id,
    moving.id,
  );
  const fixed = (
    await call("record_task", {
      ...args,
      doc: "docs/fix.md",
      type: "修复",
      fixes: task.id,
      assignee: "codex@mac",
    })
  ).structuredContent.task;
  assert.equal(fixed.status, "进行中");
  assert.ok(
    (
      await call("get_task_record", { task_id: task.id })
    ).structuredContent.fixed_by.some((v: any) => v.id === fixed.id),
  );
  const updatedItem = await call("update_item", {
    item_id: item.id,
    title: "更新",
  });
  assert.equal(updatedItem.structuredContent.item.title, "更新");
  assert.equal(
    (await call("update_item", { item_id: item.id, title: "更新" }))
      .structuredContent.changed,
    false,
  );
  const tooMany = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => ["k" + i, "v"]),
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: fixed.id,
        actor: "codex@mac",
        metrics: tooMany,
      })
    ).structuredContent.code,
    "limit_exceeded",
  );
  await call("update_task_record", {
    task_id: fixed.id,
    actor: "codex@mac",
    to: "待验收",
    metrics: { 面数: 3200, 贴图: 2 },
  });
  const merged = await call("update_task_record", {
    task_id: fixed.id,
    actor: "codex@mac",
    metrics: { 面数: 3000 },
  });
  assert.deepEqual(merged.structuredContent.task.metrics, {
    面数: "3000",
    贴图: "2",
  });
  assert.equal(
    (
      await call("update_task_record", {
        task_id: fixed.id,
        actor: "codex@mac",
        to: "已验收",
      })
    ).structuredContent.code,
    "invalid_input",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: fixed.id,
        actor: "codex@mac",
        to: "搁置",
        summary: "暂停",
      })
    ).structuredContent.task.status,
    "搁置",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: fixed.id,
        actor: "codex@mac",
        to: "进行中",
      })
    ).structuredContent.code,
    "immutable",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: quick.structuredContent.task.id,
        actor: "codex@mac",
        to: "进行中",
      })
    ).structuredContent.code,
    "immutable",
  );
  const listed = await call("list_task_records", { project_id: project.id });
  assert.equal(listed.structuredContent.tasks.length, 2);
  // 完整验收请求重放，以及快记跨项目重用 request_id，都保持已有记录。
  const retry = await call("update_task_record", {
    task_id: task.id,
    actor: "codex@mac",
    to: "已验收",
    accepted_by: "用户",
    acceptance_note: "可以",
    metrics: { 面数: 3000, 贴图: 2 },
  });
  assert.equal(retry.structuredContent.changed, false);
  assert.equal(
    (
      await call("quick_record", {
        ...quickArgs,
        project_id: other.id,
        summary: "不应覆盖",
      })
    ).structuredContent.code,
    "conflict",
  );
  const withRefs = await call("quick_record", {
    title: "引用",
    summary: "原摘要",
    refs: ["https://github.com/KtKID/foo"],
    request_id: "with-refs",
    actor: "codex@mac",
  });
  const changedRefs = await call("quick_record", {
    title: "引用",
    summary: "新摘要",
    request_id: "with-refs",
    actor: "codex@mac",
  });
  assert.deepEqual(
    changedRefs.structuredContent.task.refs,
    withRefs.structuredContent.task.refs,
  );
  // 已验收任务搬动文档时保留验收结论，旧路径可供新任务使用。
  const movedAccepted = await call("update_task_record", {
    task_id: task.id,
    actor: "codex@mac",
    doc: "docs/accepted-moved.md",
    branch: "new-branch",
  });
  assert.equal(movedAccepted.structuredContent.changed, true);
  assert.equal(movedAccepted.structuredContent.task.status, "已验收");
  assert.equal(movedAccepted.structuredContent.task.acceptedBy, "用户");
  assert.equal(movedAccepted.structuredContent.task.acceptanceNote, "可以");
  assert.deepEqual(
    movedAccepted.structuredContent.task.metrics,
    accepted.structuredContent.task.metrics,
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: task.id,
        actor: "codex@mac",
        doc: "docs/accepted-moved.md",
        branch: "new-branch",
      })
    ).structuredContent.changed,
    false,
  );
  assert.equal(
    (await call("record_task", { ...args, doc: "docs/accepted-moved.md" }))
      .structuredContent.task.id,
    task.id,
  );
  assert.notEqual(
    (await call("record_task", args)).structuredContent.task.id,
    task.id,
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: task.id,
        actor: "codex@mac",
        doc: "docs/moved.md",
      })
    ).structuredContent.code,
    "conflict",
  );
  assert.equal(
    (await call("get_task_record", { task_id: task.id })).structuredContent.task
      .doc,
    "docs/accepted-moved.md",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: task.id,
        actor: "codex@mac",
        doc: "docs/other.md",
        summary: "更改验收结论",
      })
    ).structuredContent.code,
    "immutable",
  );
  const movedDetail = await call("get_task_record", { task_id: task.id });
  assert.equal(movedDetail.structuredContent.events.at(-1).kind, "update");
  assert.equal(movedDetail.structuredContent.events.at(-2).to, "已验收");
  const itemDetail = await call("get_task_record", { task_id: task.id });
  // 一个已验收、一个待开始，事项算进行中。
  assert.equal(itemDetail.structuredContent.item.status, "进行中");
  const completedItem = (
    await call("record_item", {
      project_id: project.id,
      title: "已结束",
      summary: "",
      doc: "ended",
    })
  ).structuredContent.item;
  const ended = (
    await call("record_task", {
      ...args,
      item_id: completedItem.id,
      doc: "ended-task",
    })
  ).structuredContent.task;
  await call("update_task_record", {
    task_id: ended.id,
    actor: "codex@mac",
    to: "搁置",
    summary: "暂停",
  });
  assert.equal(
    (await call("get_task_record", { task_id: ended.id })).structuredContent
      .item.status,
    "已完成",
  );
  // 错误输入和不可达对象保留原记录，并给调用方明确错误。
  for (const [name, input, code] of [
    ["resolve_project", { git_remotes: ["https://token@bad"] }, "invalid_input"],
    ["resolve_project", { git_remotes: [] }, "invalid_input"],
    ["get_task_record", { task_id: "missing" }, "not_found"],
    ["update_item", { item_id: "missing", title: "x" }, "not_found"],
    [
      "list_task_records",
      { project_id: project.id, cursor: "invalid" },
      "invalid_input",
    ],
    ["list_task_records", { project_id: "missing" }, "not_found"],
    ["record_task", { ...args, doc: "docs/./alias" }, "invalid_input"],
    ["record_task", { ...args, doc: "/absolute" }, "invalid_input"],
    [
      "quick_record",
      { ...quickArgs, request_id: "long-refs", refs: ["a", "b", "c", "d"] },
      "limit_exceeded",
    ],
    [
      "quick_record",
      { ...quickArgs, request_id: "long-ref", refs: ["x".repeat(201)] },
      "limit_exceeded",
    ],
  ] as const)
    assert.equal((await call(name, input)).structuredContent.code, code);
  const newItem = (
    await call("record_item", {
      project_id: project.id,
      title: "第二事项",
      summary: "",
      doc: "second",
    })
  ).structuredContent.item;
  assert.equal(
    (await call("update_item", { item_id: newItem.id, doc: item.doc }))
      .structuredContent.code,
    "conflict",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: moving.id,
        actor: "codex@mac",
        doc: "docs/move.md",
      })
    ).structuredContent.code,
    "conflict",
  );
  assert.equal(
    (
      await call("update_task_record", {
        task_id: moving.id,
        actor: "codex@mac",
        to: "已验收",
      })
    ).structuredContent.code,
    "invalid_input",
  );
  assert.equal(
    (await call("list_task_records", { project_id: project.id, cursor: "999" }))
      .structuredContent.tasks.length,
    0,
  );
  assert.equal(
    (
      await call("record_item", {
        project_id: project.id,
        title: "覆盖",
        summary: "新",
        doc: item.doc,
      })
    ).structuredContent.changed,
    false,
  );
  assert.equal(
    (
      await call("record_task", {
        ...args,
        doc: "cross-fix",
        fixes: (
          await call("quick_record", {
            ...quickArgs,
            request_id: "other-project",
            project_id: other.id,
          })
        ).structuredContent.task.id,
      })
    ).structuredContent.code,
    "invalid_input",
  );
  assert.equal(notifications, 0);
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  assert.throws(() => db.exec("UPDATE record_events SET data='{}'"));
  assert.throws(() => db.exec("DELETE FROM record_events"));
  const dbRows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all()
    .flatMap((row) =>
      db
        .prepare(`SELECT * FROM "${String(row.name).replaceAll('"', '""')}"`)
        .all(),
    );
  assert.ok(!JSON.stringify(dbRows).includes("token"));
  assert.ok(!JSON.stringify(dbRows).includes("secret"));
  const badRemote = await call("resolve_project", {
    git_remotes: ["https://user:token@broken"],
  });
  assert.equal(badRemote.structuredContent.code, "invalid_input");
  assert.ok(!JSON.stringify(badRemote).includes("token"));
  for (const table of ["tasks", "runs", "events", "deliveries"])
    assert.equal(
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number })
        .n,
      0,
    );
});

test("自定义上限从配置进入 MCP，合法边界可以写入", async (t) => {
  const { writeFileSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "task-records-limits-"));
  const configPath = join(root, "config.yaml");
  writeFileSync(
    configPath,
    "tasks:\n  wakeupResultTextLimit: 100\nrecords:\n  summaryMaxChars: 300\n  listPageSize: 1\n",
  );
  const platform = createPlatform({
    dbPath: join(root, "db.sqlite"),
    workspace: root,
    mode: "fake",
    configPath,
  });
  const server = createServer(platform.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new Client({ name: "limits", version: "1" });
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
    (await client.callTool({ name, arguments: args })).structuredContent as any;
  const resolved = await call("resolve_project", {
    git_remotes: ["https://github.com/example/limits"],
  });
  assert.equal(resolved.limits.summaryMaxChars, 300);
  // 用配置的单条分页验证游标推进和最后一页结束。
  for (const doc of ["page-a", "page-b"]) {
    await new Promise((r) => setTimeout(r, 5));
    await call("record_task", {
      project_id: resolved.project.id,
      title: doc,
      type: "开发",
      doc,
      summary: "",
      actor: "codex@mac",
    });
  }
  const page1 = await call("list_task_records", {
    project_id: resolved.project.id,
  });
  assert.equal(page1.tasks.length, 1);
  assert.equal(page1.tasks[0].title, "page-b");
  assert.deepEqual(
    Object.keys(page1.tasks[0]).sort(),
    ["assignee", "id", "status", "title", "updatedAt"].sort(),
  );
  assert.equal(page1.next_cursor, "1");
  const page2 = await call("list_task_records", {
    project_id: resolved.project.id,
    cursor: page1.next_cursor,
  });
  assert.equal(page2.tasks.length, 1);
  assert.equal(page2.tasks[0].title, "page-a");
  assert.ok(page1.tasks[0].updatedAt > page2.tasks[0].updatedAt);
  assert.notEqual(page1.tasks[0].id, page2.tasks[0].id);
  assert.equal(page2.next_cursor, undefined);

  assert.equal(
    (
      await call("record_item", {
        project_id: resolved.project.id,
        title: "测试",
        summary: "字".repeat(301),
        doc: "bad",
      })
    ).code,
    "limit_exceeded",
  );
  assert.equal(
    (
      await call("record_item", {
        project_id: resolved.project.id,
        title: "测试",
        summary: "字".repeat(300),
        doc: "good",
      })
    ).changed,
    true,
  );
});
