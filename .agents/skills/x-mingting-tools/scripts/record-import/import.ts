import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { scanProject, readGitRemotes } from "./scan.ts";

/** 本脚本自己写的错误信息，可以原样告诉用户；其他异常只给笼统提示。 */
class ImportError extends Error {}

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
  }).catch(() => {
    throw new ImportError(`连不上明庭 MCP：${url}`);
  });
  if (!response.ok)
    throw new ImportError(`MCP 请求失败（HTTP ${response.status}）`);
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
  if (!data) throw new ImportError("MCP 返回空响应");
  const reply = JSON.parse(data);
  if (reply.error || reply.result?.isError) {
    // 只取明庭的结构化错误码和说明，不转出其他文本。
    const e = reply.result?.structuredContent;
    throw new ImportError(
      e?.code ? `${name} 返回 ${e.code}：${e.message}` : `${name} 调用失败`,
    );
  }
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
    throw new ImportError("用法：node import.ts <项目目录> [--url <MCP 地址>]");
  let root: string;
  try {
    root = execFileSync(
      "git",
      ["-C", resolve(args[0]), "rev-parse", "--show-toplevel"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    throw new ImportError(`不是 Git 仓库：${args[0]}`);
  }
  const remotes = readGitRemotes(root);
  if (!remotes.length)
    throw new ImportError("项目没有远程仓库，请先 git remote add（不需要推送）");
  const url = args[2] ?? "http://127.0.0.1:60390/mcp";
  const dirName = basename(root);
  const resolved = await callTool(url, "resolve_project", {
    git_remotes: remotes,
    name:
      [...dirName].length > 50
        ? [...dirName].slice(0, 49).join("") + "…"
        : dirName,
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

main().catch((e) => {
  process.stderr.write(
    `导入失败：${e instanceof ImportError ? e.message : "请检查项目目录、明庭 MCP 地址及服务状态"}\n`,
  );
  process.exitCode = 1;
});
