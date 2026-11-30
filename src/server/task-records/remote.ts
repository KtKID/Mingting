/** 只返回去除凭据后的项目标识，错误中不带原始地址。 */
export function normalizeRemote(value: string): string {
  const raw = value.trim();
  let host: string;
  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    const rest = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    const slash = rest.indexOf("/");
    if (slash < 0) throw new Error("无法解析远程地址");
    host = rest.slice(0, slash).split("@").pop()!.replace(/:\d+$/, "");
    path = rest.slice(slash + 1).split(/[?#]/, 1)[0];
  } else {
    const match = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(raw);
    if (!match) throw new Error("无法解析远程地址");
    host = match[1];
    path = match[2];
  }
  path = path
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  if (!host || !path) throw new Error("无法解析远程地址");
  return `${host}/${path}`.toLowerCase();
}
