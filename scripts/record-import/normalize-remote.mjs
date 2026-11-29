// 把 git 远程地址规整成「主机/路径」小写形式，用于跨设备识别同一个项目。
// 支持：https/http/ssh/git 等 URL 写法，以及 scp 写法 git@host:owner/repo.git。
// 会去掉账号与令牌（user:token@）、端口、末尾的 / 与 .git；GitLab 子组路径完整保留。
// 结果里绝不含账号或令牌。

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
// scp 写法：可选 user@，然后 host:path；host 不含 : 和 /
const SCP_RE = /^(?:[^@/]+@)?([^:/]+):(.+)$/;

// 报错信息里也不能泄露令牌：把 //user:token@ 替换成 //***@
function redact(raw) {
  return raw.replace(/\/\/[^/]*@/, '//***@');
}

export function normalizeRemote(url) {
  if (typeof url !== 'string' || url.trim() === '') {
    throw new Error('远程地址为空');
  }
  const raw = url.trim();
  let host;
  let path;

  if (SCHEME_RE.test(raw)) {
    // URL 写法：scheme://[user[:token]@]host[:port]/path
    const rest = raw.replace(SCHEME_RE, '');
    const slash = rest.indexOf('/');
    if (slash < 0) {
      throw new Error(`无法解析远程地址：${redact(raw)}`);
    }
    let authority = rest.slice(0, slash);
    path = rest.slice(slash + 1);
    // 去掉账号与令牌：只保留最后一个 @ 之后的部分
    authority = authority.slice(authority.lastIndexOf('@') + 1);
    // 去掉端口
    host = authority.replace(/:\d+$/, '');
  } else {
    // scp 写法：git@host:owner/repo.git
    const m = SCP_RE.exec(raw);
    if (!m) {
      throw new Error(`无法解析远程地址：${redact(raw)}`);
    }
    host = m[1];
    path = m[2];
  }

  // 路径：去掉首尾的 /，再去掉末尾的 .git，最后再去一次末尾 /
  path = path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');

  host = host.toLowerCase();
  path = path.toLowerCase();
  if (!host || !path) {
    throw new Error(`无法解析远程地址：${redact(raw)}`);
  }
  return `${host}/${path}`;
}

// 去掉 URL 里的账号与令牌，用于在计划里保存「原始配置值」时不泄露凭据
export function stripCredentials(url) {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1');
}
