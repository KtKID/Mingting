import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";

export async function respondToMcp(
  mcp: McpServer,
  req: Request,
  res: Response,
) {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once("close", () => void mcp.close());
  await mcp.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
