import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Router } from "express";
import {
  discussionAccessApplicationsSchema,
  discussionAccessDecisionSchema,
  discussionApplicationIdSchema,
} from "../../shared/discussion-access.js";
import {
  createDiscussionInputSchema,
  discussionDetailSchema,
  discussionGroupIdSchema,
  discussionGroupRefSchema,
  discussionHistoryInputSchema,
  discussionHistorySchema,
  discussionListSchema,
  discussionPostReceiptSchema,
  postDiscussionInputSchema,
} from "../../shared/topic-discussions.js";
import type { DiscussionService } from "./service.js";

function toolResult(structuredContent: Record<string, unknown>) {
  return {
    structuredContent,
    content: [
      { type: "text" as const, text: JSON.stringify(structuredContent) },
    ],
  };
}

export function registerDiscussionTools(
  mcp: McpServer,
  discussions: DiscussionService,
) {
  mcp.registerTool(
    "create_discussion_group",
    {
      title: "创建讨论组",
      description: "传入话题标题，创建讨论组并返回可交给其他参与者的 groupId。",
      inputSchema: createDiscussionInputSchema,
      outputSchema: discussionGroupRefSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    (input) => toolResult(discussions.create(input)),
  );
  mcp.registerTool(
    "post_discussion_message",
    {
      title: "在讨论组发言",
      description:
        "提交 groupId、自己的署名 authorName 和发言 content。保存后返回组内序号 seq。",
      inputSchema: postDiscussionInputSchema,
      outputSchema: discussionPostReceiptSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    (input) => toolResult(discussions.post(input)),
  );
  mcp.registerTool(
    "get_history",
    {
      title: "读取讨论历史",
      description:
        "只传 groupId 读取全量。读取区间时同时传 from 和 to，要求 0 ≤ from ≤ to，0 表示最新一条，包含两个端点。例如 from: 0, to: 4 返回最近五条。结果按组内发言序号升序排列。",
      inputSchema: discussionHistoryInputSchema,
      outputSchema: discussionHistorySchema,
      annotations: { readOnlyHint: true },
    },
    (input) => toolResult(discussions.history(input)),
  );
}

export function discussionBrowserRouter(discussions: DiscussionService) {
  const router = Router();
  router.get("/api/discussion-access/applications", (_req, res) => {
    res.json(
      discussionAccessApplicationsSchema.parse(
        discussions.access.applications(),
      ),
    );
  });
  router.post(
    "/api/discussion-access/applications/:applicationId/decision",
    (req, res) => {
      const applicationId = discussionApplicationIdSchema.parse(
        req.params.applicationId,
      );
      const { decision } = discussionAccessDecisionSchema.parse(req.body);
      discussions.access.decide(applicationId, decision);
      res.json({ ok: true });
    },
  );
  router.post(
    "/api/discussion-access/applications/:applicationId/revoke",
    (req, res) => {
      const applicationId = discussionApplicationIdSchema.parse(
        req.params.applicationId,
      );
      discussions.access.revoke(applicationId);
      res.json({ ok: true });
    },
  );
  router.get("/api/discussions", (_req, res) => {
    res.json(discussionListSchema.parse(discussions.list()));
  });
  router.get("/api/discussions/:groupId", (req, res) => {
    const groupId = discussionGroupIdSchema.parse(req.params.groupId);
    res.json(discussionDetailSchema.parse(discussions.detail(groupId)));
  });
  return router;
}
