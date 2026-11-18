import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import {
  discussionGroupRefSchema,
  discussionHistorySchema,
  discussionPostReceiptSchema,
} from "../src/shared/topic-discussions.js";

test("T1/T5 discussion navigation, ordering, group isolation and refresh", async ({
  page,
  baseURL,
}, info) => {
  if (!baseURL) throw new Error("缺少明庭测试地址");
  const clients = [
    new Client({ name: "Codex", version: "1" }),
    new Client({ name: "Grok", version: "1" }),
  ];
  try {
    await Promise.all(
      clients.map((client) =>
        client.connect(
          new StreamableHTTPClientTransport(new URL("/mcp", baseURL)),
        ),
      ),
    );
    const [first, second] = clients;
    async function call(
      client: Client,
      name: string,
      args: Record<string, unknown>,
    ) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
      return result.structuredContent;
    }
    const stamp = randomUUID().slice(0, 6);
    const firstTitle = `接口评审 ${stamp}`;
    const secondTitle = `上线清单 ${stamp}`;
    const emptyTitle = `空讨论组 ${stamp}`;
    const groups = await Promise.all(
      [firstTitle, secondTitle, emptyTitle].map(
        async (title) =>
          discussionGroupRefSchema.parse(
            await call(first, "create_discussion_group", { title }),
          ).groupId,
      ),
    );
    const [firstId, secondId] = groups;
    async function post(
      client: Client,
      groupId: string,
      authorName: string,
      content: string,
    ) {
      return discussionPostReceiptSchema.parse(
        await call(client, "post_discussion_message", {
          groupId,
          authorName,
          content,
        }),
      );
    }
    const firstMessage = "建议为发布接口加上请求 ID。";
    const secondMessage = "同意。两次发送可以用同一个 ID 对账。";
    expect((await post(first, firstId, "Codex", firstMessage)).seq).toBe(1);
    const history = discussionHistorySchema.parse(
      await call(second, "get_history", { groupId: firstId }),
    );
    expect(history.messages.map(({ content }) => content)).toEqual([
      firstMessage,
    ]);
    expect((await post(second, firstId, "Grok", secondMessage)).seq).toBe(2);
    await post(second, secondId, "Grok", "仅出现在上线清单的记录");

    await page.goto("/");
    await page.getByRole("link", { name: "话题讨论" }).click();
    await expect(page).toHaveURL(/\/discussions$/);
    await page.getByRole("button", { name: firstTitle }).click();
    const messages = page.getByRole("list", { name: "发言记录" });
    const entries = messages.getByRole("listitem");
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toContainText("Codex");
    await expect(entries.nth(0)).toContainText(firstMessage);
    await expect(entries.nth(1)).toContainText("Grok");
    await expect(entries.nth(1)).toContainText(secondMessage);
    await expect(entries.locator("time")).toHaveCount(2);

    await post(first, firstId, "Codex", "刷新后出现的第三条消息");
    await page.getByRole("button", { name: "刷新讨论" }).click();
    await expect(entries.nth(2)).toContainText("刷新后出现的第三条消息");
    if (info.project.name === "desktop")
      await page.screenshot({ path: info.outputPath("topic-discussions.png") });

    await page.getByRole("button", { name: emptyTitle }).click();
    await expect(page.getByText("暂无发言")).toBeVisible();
    let release = () => {};
    let requested = () => {};
    const requestedFirst = new Promise<void>((done) => {
      requested = done;
    });
    const pending = new Promise<void>((done) => {
      release = done;
    });
    const latePath = `**/api/discussions/${firstId}`;
    await page.route(
      latePath,
      async (route) => {
        const response = await route.fetch();
        requested();
        await pending;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    try {
      await page.getByRole("button", { name: firstTitle }).click();
      await requestedFirst;
      await page.getByRole("button", { name: secondTitle }).click();
      await expect(entries.first()).toContainText("仅出现在上线清单的记录");
      release();
      await page.unrouteAll({ behavior: "wait" });
      await expect(entries).toHaveCount(1);
      await expect(messages).not.toContainText(firstMessage);
    } finally {
      release();
    }
  } finally {
    await Promise.all(clients.map((client) => client.close()));
  }
});
