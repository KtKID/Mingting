import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { publishTaskToolName } from "../src/shared/host-wakeup.js";
import {
  discussionDetailSchema,
  discussionGroupRefSchema,
  discussionHistorySchema,
  discussionListSchema,
  discussionPostReceiptSchema,
} from "../src/shared/topic-discussions.js";
import { createPlatform } from "../src/server/transport/http.js";

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "mingting-discussions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, dbPath: join(root, "platform.sqlite") };
}

async function start({ root, dbPath }: ReturnType<typeof workspace>) {
  const platform = createPlatform({ workspace: root, dbPath, mode: "fake" });
  const server = createServer(platform.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const clients: Client[] = [];

  async function connect(name: string) {
    const client = new Client({ name, version: "1" });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp")),
    );
    return client;
  }

  return {
    ...platform,
    base,
    connect,
    async close() {
      await Promise.all(clients.map((client) => client.close()));
      await platform.service.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      platform.store.close();
    },
  };
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  assert.ok(result.structuredContent);
  return result.structuredContent;
}

async function createGroup(client: Client, title: string) {
  const { groupId } = discussionGroupRefSchema.parse(
    await call(client, "create_discussion_group", { title }),
  );
  return groupId;
}

const history = async (client: Client, groupId: string, range = {}) =>
  discussionHistorySchema.parse(
    await call(client, "get_history", { groupId, ...range }),
  );
const post = async (
  client: Client,
  groupId: string,
  content: string,
  authorName = "Codex",
) =>
  discussionPostReceiptSchema.parse(
    await call(client, "post_discussion_message", {
      groupId,
      authorName,
      content,
    }),
  );

test("T1/T2 ordinary MCP clients share history, with strict inclusive reverse offsets", async (t) => {
  const server = await start(workspace(t));
  t.after(() => server.close());
  const first = await server.connect("Codex");
  const second = await server.connect("Grok");
  const groupId = await createGroup(first, "接口评审");
  assert.deepEqual(await history(second, groupId), { groupId, messages: [] });
  const original = "  第一条\n第二\u0000行  ";
  assert.deepEqual(await post(first, groupId, original), {
    groupId,
    seq: 1,
  });
  const latest = await history(second, groupId, { from: 0, to: 0 });
  assert.deepEqual(
    latest.messages.map(({ seq, authorName, content }) => ({
      seq,
      authorName,
      content,
    })),
    [{ seq: 1, authorName: "Codex", content: original }],
  );
  for (let seq = 2; seq <= 10; seq++)
    await post(second, groupId, `消息 ${seq}`, "Grok");

  for (const [range, expected] of [
    [{}, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    [{ from: 0, to: 0 }, [10]],
    [{ from: 0, to: 4 }, [6, 7, 8, 9, 10]],
    [{ from: 2, to: 4 }, [6, 7, 8]],
    [{ from: 8, to: 20 }, [1, 2]],
    [{ from: 10, to: 20 }, []],
    [{ from: 0, to: Number.MAX_SAFE_INTEGER }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
  ] as const) {
    const { messages } = await history(second, groupId, range);
    assert.ok(Array.isArray(messages));
    assert.deepEqual(
      messages.map((message) => message.seq),
      expected,
    );
  }
  for (const range of [
    { from: 0 },
    { to: 2 },
    { from: 2, to: 1 },
    { from: -1, to: 2 },
    { from: 0, to: 2.5 },
    { all: true },
    { from: "0", to: 1 },
  ]) {
    const result = await second.callTool({
      name: "get_history",
      arguments: { groupId, ...range },
    });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /Input validation/);
  }
  const unknown = await second.callTool({
    name: "get_history",
    arguments: { groupId: randomUUID() },
  });
  assert.equal(unknown.isError, true);
  assert.match(JSON.stringify(unknown.content), /讨论组不存在/);
});

test("T3 concurrent appends have unique receipts and errors roll back", async (t) => {
  const fixture = workspace(t);
  const server = await start(fixture);
  t.after(() => server.close());
  const client = await server.connect("writer");
  const groupId = await createGroup(client, "并发评审");
  const contents = ["同样内容", "同样内容", "另外一条", "第四条"];
  const receipts = await Promise.all(
    contents.map((value) => post(client, groupId, value)),
  );
  const { messages } = await history(client, groupId);
  assert.ok(Array.isArray(messages));
  assert.deepEqual(
    messages.map((message) => message.seq),
    [1, 2, 3, 4],
  );
  for (const [index, receipt] of receipts.entries()) {
    assert.equal(
      messages.find((message) => message.seq === receipt.seq)?.content,
      contents[index],
    );
  }

  const db = new DatabaseSync(fixture.dbPath);
  try {
    db.exec(`CREATE TRIGGER discussions_test_failure BEFORE INSERT ON discussion_messages
             WHEN NEW.content_json = '"测试强制回滚"'
             BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
  } finally {
    db.close();
  }
  for (const [id, content, error] of [
    ["invalid", "发送到错误的 ID", /Input validation/],
    [randomUUID(), "发送到不存在的组", /讨论组不存在/],
    [groupId, "测试强制回滚", /保存发言失败/],
    [groupId, "  ", /Input validation/],
  ] as const) {
    const result = await client.callTool({
      name: "post_discussion_message",
      arguments: { groupId: id, authorName: "Codex", content },
    });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), error);
  }
  assert.deepEqual((await history(client, groupId)).messages, messages);
  assert.deepEqual(await post(client, groupId, "回滚后的发言"), {
    groupId,
    seq: 5,
  });
});

test("T4/T6 old databases upgrade and the Web uses the same history behind its session", async (t) => {
  const fixture = workspace(t);
  const oldPlatform = await start(fixture);
  try {
    const client = await oldPlatform.connect("task-publisher");
    await call(client, publishTaskToolName, {
      title: "旧版任务",
      description: "验证升级前的记录",
      publisherName: "测试",
    });
  } finally {
    await oldPlatform.close();
  }
  const oldDb = new DatabaseSync(fixture.dbPath);
  try {
    oldDb.exec(
      "DROP TABLE IF EXISTS discussion_messages; DROP TABLE IF EXISTS discussion_groups",
    );
  } finally {
    oldDb.close();
  }

  const upgraded = await start(fixture);
  let firstId: string;
  let secondId: string;
  try {
    const client = await upgraded.connect("two-groups");
    firstId = await createGroup(client, "甲");
    secondId = await createGroup(client, "乙");
    assert.deepEqual(await post(client, firstId, "甲组发言"), {
      groupId: firstId,
      seq: 1,
    });
    assert.deepEqual(await post(client, secondId, "乙组发言"), {
      groupId: secondId,
      seq: 1,
    });
  } finally {
    await upgraded.close();
  }

  const restarted = await start(fixture);
  t.after(() => restarted.close());
  const client = await restarted.connect("reader");
  assert.equal(restarted.store.list().length, 1);
  assert.equal(restarted.store.list()[0]?.title, "旧版任务");
  assert.equal(restarted.store.deliveries(0).length, 0);
  assert.equal((await fetch(restarted.base + "/api/discussions")).status, 403);
  const boot = await fetch(restarted.base + "/api/bootstrap");
  const cookie = boot.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const read = (path: string) =>
    fetch(restarted.base + path, { headers: { cookie } });
  const list = await read("/api/discussions");
  assert.equal(list.status, 200);
  const groups = discussionListSchema.parse(await list.json());
  assert.deepEqual(
    new Set(groups.map((group) => group.groupId)),
    new Set([firstId, secondId]),
  );
  for (const [groupId, title, content] of [
    [firstId, "甲", "甲组发言"],
    [secondId, "乙", "乙组发言"],
  ]) {
    const res = await read(`/api/discussions/${groupId}`);
    assert.equal(res.status, 200);
    const detail = discussionDetailSchema.parse(await res.json());
    assert.equal(detail.title, title);
    assert.equal(detail.messages[0]?.content, content);
    assert.deepEqual(
      detail.messages,
      (await history(client, groupId)).messages,
    );
  }
  assert.equal((await read(`/api/discussions/${randomUUID()}`)).status, 404);
});
