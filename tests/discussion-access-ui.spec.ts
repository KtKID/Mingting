import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import {
  discussionAccessClaimReceiptSchema,
  discussionAccessReceiptSchema,
} from "../src/shared/discussion-access.js";

test("T11 a local administrator approves, rejects, and revokes real remote applications", async ({
  page,
  request,
}, info) => {
  const remote = process.env.MINGTING_TEST_DISCUSSION_MCP;
  if (!remote) throw new Error("缺少隔离讨论 MCP 测试地址");

  await page.goto("/");
  await page.getByRole("link", { name: "话题讨论" }).click();
  await expect(page).toHaveURL(/\/discussions$/);
  await page.getByRole("button", { name: "接入申请" }).click();
  await expect(page.getByText("暂无接入申请")).toBeVisible();

  async function apply(name: string) {
    const requestKey = randomBytes(32).toString("hex");
    const response = await request.post(`${remote}?access=apply`, {
      data: { name, requestKey },
    });
    expect(response.status()).toBe(201);
    const { applicationId, status } = discussionAccessReceiptSchema.parse(
      await response.json(),
    );
    expect(status).toBe("pending");
    return { applicationId, requestKey };
  }

  const first = await apply("林晓（隔离验收）");
  const second = await apply("林晓（隔离验收）");
  await page.getByRole("button", { name: "刷新申请" }).click();

  const records = page
    .getByRole("list", { name: "接入申请记录" })
    .getByRole("listitem");
  const approved = records.filter({ hasText: first.applicationId });
  const denied = records.filter({ hasText: second.applicationId });
  await expect(approved).toContainText("林晓（隔离验收）");
  await expect(approved).toContainText("待审批");
  await expect(denied).toContainText("林晓（隔离验收）");
  await expect(denied).toContainText("待审批");
  await expect(approved.locator("time")).toHaveAttribute("datetime", /^\d{4}-/);
  await page.screenshot({
    path: info.outputPath("discussion-applications-pending.png"),
  });

  const claim = async (data: { applicationId: string; requestKey: string }) => {
    const response = await request.post(`${remote}?access=claim`, { data });
    expect(response.status()).toBe(200);
    return discussionAccessClaimReceiptSchema.parse(await response.json());
  };
  expect(await claim(first)).toEqual({
    applicationId: first.applicationId,
    status: "pending",
  });

  await approved.getByRole("button", { name: "通过", exact: true }).click();
  await expect(approved).toContainText("已通过，待领取");
  await denied.getByRole("button", { name: "拒绝", exact: true }).click();
  await expect(denied).toContainText("已拒绝");
  expect(await claim(second)).toEqual({
    applicationId: second.applicationId,
    status: "rejected",
  });

  const grant = await claim(first);
  expect(grant.status).toBe("approved");
  if (grant.status !== "approved") throw new Error("缺少已批准的令牌");
  await page.getByRole("button", { name: "刷新申请" }).click();
  await expect(approved).toContainText("已发放");
  await page.screenshot({
    path: info.outputPath("discussion-applications-decided.png"),
  });

  const client = new Client({ name: "discussion-ui-applicant", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(remote), {
        requestInit: { headers: { authorization: `Bearer ${grant.token}` } },
      }),
    );
    expect(
      (await client.listTools()).tools.map(({ name }) => name).sort(),
    ).toEqual([
      "create_discussion_group",
      "get_history",
      "post_discussion_message",
    ]);
    await approved.getByRole("button", { name: "撤销令牌" }).click();
    await expect(approved).toContainText("已撤销");
    const response = await request.post(remote, {
      headers: { authorization: `Bearer ${grant.token}` },
      data: { jsonrpc: "2.0", id: "after-revoke", method: "tools/list" },
    });
    expect(response.status()).toBe(401);
  } finally {
    await client.close();
  }
});
