import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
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
import { createDiscussionMcpApp } from "../src/server/discussions/remote-mcp.js";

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

test("T7/T8 discussion MCP shares the local group, scopes tools and enforces current credentials", async (t) => {
  const fixture = workspace(t);
  const local = await start(fixture);
  t.after(() => local.close());
  const origin = new URL("https://mingting.ktkid.ai");
  const credentialsFile = join(fixture.root, "discussion-credentials.json");
  const firstToken = randomBytes(32).toString("hex");
  const secondToken = randomBytes(32).toString("hex");
  const digest = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  const firstDigest = digest(firstToken);
  const secondDigest = digest(secondToken);
  writeFileSync(
    credentialsFile,
    JSON.stringify({ first: firstDigest, second: secondDigest }),
  );
  const server = createServer(
    createDiscussionMcpApp(local.discussions, { origin, credentialsFile }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const publicHeaders = { host: origin.host, origin: origin.origin };
  const connect = async (token: string) => {
    const client = new Client({ name: "remote-agent", version: "1" });
    t.after(() => client.close());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: {
          headers: { authorization: `Bearer ${token}` },
        },
      }),
    );
    return client;
  };

  const first = await connect(firstToken);
  const second = await connect(secondToken);
  assert.deepEqual(
    (await first.listTools()).tools.map(({ name }) => name).sort(),
    ["create_discussion_group", "get_history", "post_discussion_message"],
  );
  const groupId = await createGroup(first, "远程评审");
  await post(first, groupId, "来自第一台服务器", "Agent A");
  await post(second, groupId, "来自第二台服务器", "Agent B");
  const remoteHistory = await history(second, groupId);
  assert.deepEqual(
    remoteHistory.messages.map(({ seq }) => seq),
    [1, 2],
  );

  const browser = await fetch(local.base + "/api/bootstrap");
  const cookie = browser.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const localDetail = await fetch(local.base + `/api/discussions/${groupId}`, {
    headers: { cookie },
  });
  assert.equal(localDetail.status, 200);
  assert.deepEqual(
    discussionDetailSchema.parse(await localDetail.json()).messages,
    remoteHistory.messages,
  );
  const localClient = await local.connect("local-agent");
  assert.ok(
    (await localClient.listTools()).tools.some(
      ({ name }) => name === publishTaskToolName,
    ),
  );
  const blocked = await first.callTool({
    name: publishTaskToolName,
    arguments: {
      title: "测试权限",
      description: "测试权限",
      publisherName: "test",
    },
  });
  assert.equal(blocked.isError, true);
  assert.equal(local.store.list().length, 0);
  assert.equal(
    (
      await fetch(base + "/api/bootstrap", {
        headers: { authorization: `Bearer ${firstToken}` },
      })
    ).status,
    404,
  );

  const probe = (token?: string, headers = publicHeaders) =>
    new Promise<number | undefined>((resolve, reject) => {
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/list",
      });
      const probeRequest = request(
        base + "/mcp",
        {
          method: "POST",
          headers: {
            ...headers,
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            accept: "application/json, text/event-stream",
            ...(token && { authorization: `Bearer ${token}` }),
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode));
        },
      );
      probeRequest.once("error", reject);
      probeRequest.end(body);
    });
  assert.equal(await probe(firstToken), 200);
  assert.equal(await probe(), 401);
  assert.equal(await probe(randomBytes(32).toString("hex")), 401);
  assert.equal(
    await probe(firstToken, {
      ...publicHeaders,
      origin: "https://other.example",
    }),
    403,
  );
  writeFileSync(credentialsFile, JSON.stringify({ second: secondDigest }));
  assert.equal(await probe(firstToken), 401);
  assert.deepEqual(await history(second, groupId), remoteHistory);
  writeFileSync(credentialsFile, "{");
  assert.equal(await probe(secondToken), 503);
});

test("T10 remote discussion applicants need administrator approval and their own key", async (t) => {
  const fixture = workspace(t);
  const local = await start(fixture);
  t.after(() => local.close());
  const origin = new URL("https://mingting.ktkid.ai");
  const secret = () => randomBytes(32).toString("hex");
  const digest = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  const fileToken = secret();
  const retiredInvite = secret();
  const retiredToken = secret();
  const retiredId = randomUUID();
  const retiredTime = new Date().toISOString();
  const credentialsFile = join(fixture.root, "discussion-credentials.json");
  writeFileSync(credentialsFile, JSON.stringify({ legacy: digest(fileToken) }));
  const db = new DatabaseSync(fixture.dbPath);
  t.after(() => db.close());
  db.prepare(
    `
    INSERT INTO discussion_access_invites
      (application_id, invite_digest, expires_at, name, applied_at, token_digest)
    VALUES (?, ?, ?, ?, ?, ?)
  `,
  ).run(
    retiredId,
    digest(retiredInvite),
    new Date(Date.now() + 86400000).toISOString(),
    "旧邀请申请",
    retiredTime,
    digest(retiredToken),
  );

  const remoteServer = createServer(
    createDiscussionMcpApp(local.discussions, { origin, credentialsFile }),
  );
  await new Promise<void>((resolve) =>
    remoteServer.listen(0, "127.0.0.1", resolve),
  );
  t.after(
    () => new Promise<void>((resolve) => remoteServer.close(() => resolve())),
  );
  const address = remoteServer.address();
  assert.ok(address && typeof address === "object");
  const remote = `http://127.0.0.1:${address.port}/mcp`;

  const boot = await fetch(`${local.base}/api/bootstrap`);
  const cookie = boot.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const { csrf } = await boot.json();
  const admin = { cookie, origin: local.base, "x-csrf-token": String(csrf) };
  function postJson(
    url: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }
  const apply = (name: string, requestKey: string) =>
    postJson(`${remote}?access=apply`, { name, requestKey });
  const claim = (applicationId: string, requestKey: string) =>
    postJson(`${remote}?access=claim`, { applicationId, requestKey });
  const list = `${local.base}/api/discussion-access/applications`;
  const decision = (applicationId: string, action: string, headers = admin) =>
    postJson(
      `${list}/${applicationId}/decision`,
      { decision: action },
      headers,
    );
  const revoke = (applicationId: string) =>
    postJson(`${list}/${applicationId}/revoke`, {}, admin);
  const checkMcp = (token: string) =>
    postJson(remote, {}, { authorization: `Bearer ${token}` });

  const firstKey = secret();
  const requests = await Promise.all([
    apply(" 林晓 ", firstKey),
    apply("林晓", firstKey),
  ]);
  assert.deepEqual(
    requests.map((response) => response.status).sort(),
    [200, 201],
  );
  const first = await requests[0].json();
  assert.deepEqual(await requests[1].json(), first);
  assert.deepEqual(first, {
    applicationId: first.applicationId,
    status: "pending",
  });
  assert.match(first.applicationId, /^[a-f0-9-]{36}$/);
  assert.equal((await apply("另一个姓名", firstKey)).status, 409);
  assert.equal((await apply(" ", secret())).status, 400);
  assert.equal((await apply("格式错误", "not-a-key")).status, 400);
  assert.equal(
    (
      await postJson(`${remote}?access=apply`, {
        name: "旧版",
        inviteCode: retiredInvite,
        requestKey: secret(),
      })
    ).status,
    400,
  );
  assert.equal(
    (await postJson(`${local.base}/api/discussion-access/invites`, {}, admin))
      .status,
    404,
  );
  assert.equal((await checkMcp(retiredToken)).status, 401);
  assert.deepEqual(
    await (await claim(first.applicationId, firstKey)).json(),
    first,
  );
  assert.equal((await claim(first.applicationId, secret())).status, 404);
  assert.equal((await claim(randomUUID(), firstKey)).status, 404);
  assert.equal(
    (await decision(first.applicationId, "approve", { ...admin, cookie: "" }))
      .status,
    403,
  );
  assert.equal(
    (
      await decision(first.applicationId, "approve", {
        ...admin,
        "x-csrf-token": "missing",
      })
    ).status,
    403,
  );
  assert.equal(
    (await decision(first.applicationId, "fake-decision")).status,
    400,
  );
  assert.equal((await revoke(first.applicationId)).status, 409);
  assert.equal((await fetch(list)).status, 403);
  assert.equal(
    (
      await fetch(
        `http://127.0.0.1:${address.port}/api/discussion-access/applications`,
      )
    ).status,
    404,
  );

  assert.equal((await decision(first.applicationId, "approve")).status, 200);
  assert.equal((await decision(first.applicationId, "approve")).status, 200);
  assert.equal((await decision(first.applicationId, "reject")).status, 409);
  assert.equal((await claim(first.applicationId, secret())).status, 404);
  const claimed = await claim(first.applicationId, firstKey);
  assert.equal(claimed.status, 200);
  assert.equal(claimed.headers.get("cache-control"), "no-store");
  const grant = await claimed.json();
  assert.match(grant.token, /^[a-f0-9]{64}$/);
  assert.deepEqual(grant, {
    applicationId: first.applicationId,
    status: "approved",
    token: grant.token,
  });
  assert.deepEqual(
    await (await claim(first.applicationId, firstKey)).json(),
    grant,
  );
  assert.deepEqual(await (await apply("林晓", firstKey)).json(), {
    applicationId: first.applicationId,
    status: "approved",
  });
  const client = new Client({ name: "remote-applicant", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(remote), {
      requestInit: { headers: { authorization: `Bearer ${grant.token}` } },
    }),
  );
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name).sort(),
    ["create_discussion_group", "get_history", "post_discussion_message"],
  );
  const groupId = await createGroup(client, "审批接入联调");
  await post(client, groupId, "领取批准的凭据后发出的消息");
  assert.equal((await history(client, groupId)).messages.length, 1);

  const rejectedKey = secret();
  const rejected = await (await apply("第二位", rejectedKey)).json();
  assert.equal((await decision(rejected.applicationId, "reject")).status, 200);
  assert.equal((await decision(rejected.applicationId, "approve")).status, 409);
  assert.deepEqual(
    await (await claim(rejected.applicationId, rejectedKey)).json(),
    {
      applicationId: rejected.applicationId,
      status: "rejected",
    },
  );
  const rows = await (await fetch(list, { headers: { cookie } })).json();
  const shown = rows.find(
    (row: { applicationId: string }) =>
      row.applicationId === first.applicationId,
  );
  assert.ok(Date.parse(shown.appliedAt) <= Date.now());
  assert.ok(Date.parse(shown.claimedAt) <= Date.now());
  assert.deepEqual(shown, {
    applicationId: first.applicationId,
    name: "林晓",
    status: "approved",
    appliedAt: shown.appliedAt,
    claimedAt: shown.claimedAt,
  });
  assert.deepEqual(
    rows.find(
      (row: { applicationId: string }) => row.applicationId === retiredId,
    ),
    {
      applicationId: retiredId,
      name: "旧邀请申请",
      status: "revoked",
      appliedAt: retiredTime,
      claimedAt: retiredTime,
    },
  );
  assert.equal((await revoke(first.applicationId)).status, 200);
  assert.equal((await revoke(first.applicationId)).status, 200);
  assert.equal((await checkMcp(grant.token)).status, 401);
  assert.deepEqual(await (await claim(first.applicationId, firstKey)).json(), {
    applicationId: first.applicationId,
    status: "revoked",
  });
  const older = new Client({ name: "legacy-file-token", version: "1" });
  t.after(() => older.close());
  await older.connect(
    new StreamableHTTPClientTransport(new URL(remote), {
      requestInit: { headers: { authorization: `Bearer ${fileToken}` } },
    }),
  );
  assert.equal((await history(older, groupId)).messages.length, 1);
  const reopened = await start(fixture);
  t.after(() => reopened.close());
  const newCookie = (await fetch(`${reopened.base}/api/bootstrap`)).headers
    .get("set-cookie")
    ?.split(";")[0];
  assert.ok(newCookie);
  const reopenedRows = await (
    await fetch(`${reopened.base}/api/discussion-access/applications`, {
      headers: { cookie: newCookie },
    })
  ).json();
  assert.equal(
    reopenedRows.find(
      (row: { applicationId: string }) =>
        row.applicationId === first.applicationId,
    ).status,
    "revoked",
  );

  const pendingKey = secret();
  const pending = await (await apply("队列测试", pendingKey)).json();
  const add = db.prepare(`
    INSERT INTO discussion_access_applications (application_id, request_key_digest, name, applied_at, status)
    VALUES (?, ?, ?, ?, 'pending')
  `);
  for (let n = 1; n < 100; n++)
    add.run(randomUUID(), digest(secret()), "临时夹具", retiredTime);
  assert.equal((await apply("满队列的新申请", secret())).status, 429);
  assert.deepEqual(await (await apply("队列测试", pendingKey)).json(), pending);
  assert.equal((await decision(pending.applicationId, "reject")).status, 200);
  assert.equal((await apply("可继续申请", secret())).status, 201);
});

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
