import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { scanProject, readGitRemotes } from "./scan.ts";

async function callTool(url: string, name: string, args: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  if (!response.ok) throw new Error(`MCP 请求失败（HTTP ${response.status}）`);
  const body = await response.text();
  const data = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .find(Boolean)
    : body;
  if (!data) throw new Error("MCP 返回空响应");
  const reply = JSON.parse(data);
  if (reply.error || reply.result?.isError) throw new Error(`${name} 调用失败`);
  return (
    reply.result?.structuredContent ?? JSON.parse(reply.result.content[0].text)
  );
}

async function main() {
  const args = process.argv.slice(2);
  if (
    !args[0] ||
    (args.length !== 1 && !(args.length === 3 && args[1] === "--url"))
  )
    throw new Error("用法：node import.ts <项目目录> [--url <MCP 地址>]");
  const root = execFileSync(
    "git",
    ["-C", resolve(args[0]), "rev-parse", "--show-toplevel"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
  const remotes = readGitRemotes(root);
  if (!remotes.length) {
    process.stderr.write("项目没有远程仓库，请先 git remote add（不需要推送）。\n");
    process.exitCode = 1;
    return;
  }
  const url = args[2] ?? "http://127.0.0.1:60390/mcp";
  const resolved = await callTool(url, "resolve_project", {
    git_remotes: remotes,
    name: basename(root),
  });
  const { warnings, ...plan } = scanProject(root, resolved.limits);
  const result = await callTool(url, "import_records", {
    project_id: resolved.project.id,
    plan,
  });
  process.stdout.write(
    JSON.stringify(
      { projectId: resolved.project.id, ...result, warnings },
      null,
      2,
    ) + "\n",
  );
}

main().catch(() => {
  process.stderr.write("导入失败，请检查项目目录、明庭 MCP 地址及服务状态。\n");
  process.exitCode = 1;
});
