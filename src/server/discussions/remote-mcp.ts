import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import express from "express";
import { z } from "zod";
import {
  discussionAccessApplySchema,
  discussionAccessClaimReceiptSchema,
  discussionAccessClaimSchema,
  discussionAccessReceiptSchema,
  discussionAccessSecretSchema,
} from "../../shared/discussion-access.js";
import { LIMITS } from "../../shared/protocol.js";
import {
  httpErrorHandler,
  localHttpGuard,
} from "../transport/http-middleware.js";
import { respondToMcp } from "../transport/mcp-http.js";
import { discussionSecretDigest } from "./access.js";
import type { DiscussionService } from "./service.js";
import { registerDiscussionTools } from "./transport.js";

const httpsOriginSchema = z
  .url({ protocol: /^https$/ })
  .transform((value) => new URL(value))
  .refine(
    (url) => !url.username && !url.password && url.href === `${url.origin}/`,
  );
const listenerPortSchema = z.coerce.number().int().min(60001).max(65535);
const credentialDigestsSchema = z.record(
  z.string().trim().min(1),
  discussionAccessSecretSchema,
);

export function configuredDiscussionMcp() {
  const credentialsFile = process.env.MINGTING_DISCUSSION_MCP_CREDENTIALS_FILE;
  if (!credentialsFile) return undefined;
  const origin = httpsOriginSchema.safeParse(
    process.env.MINGTING_DISCUSSION_MCP_ORIGIN,
  );
  if (!origin.success)
    throw new Error("MINGTING_DISCUSSION_MCP_ORIGIN 必须为 HTTPS 源站地址");
  const port = listenerPortSchema.safeParse(
    process.env.MINGTING_DISCUSSION_MCP_PORT ?? 60391,
  );
  if (!port.success)
    throw new Error("MINGTING_DISCUSSION_MCP_PORT 必须在 60001–65535 之间");
  return { credentialsFile, origin: origin.data, port: port.data };
}

export function createDiscussionMcpApp(
  discussions: DiscussionService,
  { origin, credentialsFile }: { origin: URL; credentialsFile: string },
) {
  const app = express();
  app.disable("x-powered-by");
  app.enable("case sensitive routing");
  app.enable("strict routing");
  app.use(localHttpGuard(undefined, origin));
  // Cloudflare 只转发 /mcp，申请及领取通过同一路径的显式查询参数进入。
  app.post(
    "/mcp",
    (req, _res, next) => {
      const { access } = req.query;
      next(access === "apply" || access === "claim" ? undefined : "route");
    },
    express.json({ limit: LIMITS.httpBytes }),
    (req, res) => {
      if (req.query.access === "apply") {
        const input = discussionAccessApplySchema.parse(req.body);
        const { created, receipt } = discussions.access.apply(input);
        res
          .status(created ? 201 : 200)
          .json(discussionAccessReceiptSchema.parse(receipt));
        return;
      }
      const input = discussionAccessClaimSchema.parse(req.body);
      res.json(
        discussionAccessClaimReceiptSchema.parse(
          discussions.access.claim(input),
        ),
      );
    },
  );
  app.all("/mcp", async (req, res, next) => {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(
      req.get("authorization") ?? "",
    )?.[1];
    if (token) {
      const digest = discussionSecretDigest(token);
      const status = discussions.access.credentialStatus(digest);
      if (status === "issued") {
        next();
        return;
      }
      try {
        if (status === undefined) {
          // 文件继续授权旧凭据，已撤销的数据库记录直接拒绝。
          const digests = credentialDigestsSchema.parse(
            JSON.parse(await readFile(credentialsFile, "utf8")),
          );
          if (Object.values(digests).includes(digest)) {
            next();
            return;
          }
        }
      } catch {
        res.status(503).json({ error: "讨论凭据配置暂不可用" });
        return;
      }
    }
    res.set("WWW-Authenticate", 'Bearer realm="mingting-discussions"');
    res.status(401).json({ error: "需要有效的讨论凭据" });
  });
  app.post(
    "/mcp",
    express.json({ limit: LIMITS.httpBytes }),
    async (req, res) => {
      const mcp = new McpServer({
        name: "mingting-discussions",
        version: "0.2.0",
      });
      registerDiscussionTools(mcp, discussions);
      await respondToMcp(mcp, req, res);
    },
  );
  app.all("/mcp", (_req, res) => {
    res.set("Allow", "POST");
    res.status(405).json({ error: "仅支持 MCP Streamable HTTP POST" });
  });
  app.use(httpErrorHandler);
  return app;
}
