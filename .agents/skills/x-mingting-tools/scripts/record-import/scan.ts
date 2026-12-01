// 扫描项目目录，生成导入计划。纯读取：不写任何文件，git 只执行 config --get 与 log。
// 计划结构：{ project, items, tasks, warnings }

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import {
  basename,
  dirname,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";

export type ScanLimits = {
  titleMaxChars?: number;
  summaryMaxChars?: number;
  metricMaxCount?: number;
  metricKeyMaxChars?: number;
  metricValueMaxChars?: number;
};
type Status = "待开始" | "进行中" | "待验收" | "已验收" | "搁置";
type Metrics = Record<string, string>;
type Item = {
  title: string;
  summary: string;
  doc: string;
  features: string[];
  featureDocs: string[];
};
type ScanTask = {
  title: string;
  type: string;
  status: Status;
  phase: number | null;
  feats: string[];
  doc: string;
  summary: string;
  createdAt: string | null;
  metrics: Metrics;
  itemDoc: string;
};
export type ScanPlan = {
  items: Omit<Item, "featureDocs">[];
  tasks: (Omit<ScanTask, "itemDoc" | "createdAt" | "phase"> & {
    itemDoc?: string;
    createdAt?: string;
    phase?: number;
  })[];
  warnings: string[];
};
type Context = {
  itemByDoc: Map<string, Item>;
  itemByModule: Map<string, Item>;
  featureDocOwner: Map<string, Item>;
  rootAbs: string;
};
type Warning = (message: string) => void;
type ParseTaskArgs = {
  file: string;
  kind: "checklist" | "single";
  dirName: string;
  taskDirAbs: string | null;
  moduleName: string;
  defaultSpecDoc: string;
  rel: (path: string) => string;
  itemDocs: Set<string>;
  warnings: string[];
  rootAbs: string;
  ctx: Context;
};
type FeatArgs = {
  taskDoc: string;
  moduleName: string;
  ownItem: Item | null;
  lines: string[];
  scenarioCells: string[];
  ctx: Context;
  warn: Warning;
};
type Table = { header: string[]; rows: string[][] };

// 摘要上限：正式流程由明庭 resolve_project 返回（服务端配置 records.summaryMaxChars），连不上明庭时用默认 500
export const DEFAULT_SUMMARY_MAX = 500;
let summaryMax = DEFAULT_SUMMARY_MAX;
let titleMax = 50;
let activeRoot = "";
let activeWarnings: string[] = [];

const STATUS_RE = /^>\s*(?:\*\*)?状态(?:\*\*)?\s*[：:]?\s*(.+)$/;
const SKIP_DIRS = new Set(["evidence", "node_modules", ".git"]);
// 状态行里出现这些字样时，已验收降为待验收
const DOUBT_RE = /未通|未验|维持\s*🟡|🟡/;
// 标题里「·」后面如果是这些通用词，就用目录名
const GENERIC_TITLES = new Set(["开发清单", "清单", "开发与验收顺序"]);

// 按字（码点）计长度与截断
const chars = (s: string) => Array.from(s);

// 摘要截断：超出上限时以 … 结尾，总长不超过上限
function clipSummary(text: string) {
  const arr = chars(text);
  if (arr.length <= summaryMax) return text;
  return arr.slice(0, summaryMax - 1).join("") + "…";
}

// 标题截断：直接截到 50 字
function clipTitle(text: string) {
  return chars(text).slice(0, titleMax).join("");
}

// 去掉 markdown 链接的 URL 部分，只留链接文字，避免把锚点 #feat06 当成 feat
const stripLinkUrls = (s: string) => s.replace(/\]\([^)]*\)/g, "]");

// 读取全部 remote 的原始地址；没有远程或不是 git 仓库时返回空数组。地址只交给明庭，不进计划。
export function readGitRemotes(root: string): string[] {
  try {
    return execFileSync(
      "git",
      ["-C", root, "config", "--get-regexp", "^remote\\..*\\.url$"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    )
      .split("\n")
      .map((line) => line.trim().split(/\s+/)[1])
      .filter(Boolean);
  } catch {
    return [];
  }
}

// 文件首次加入 git 的日期（只读 git log），作为 createdAt 的最后兜底
function readGitFirstAdded(root: string, doc: string): string | null {
  try {
    const out = execFileSync(
      "git",
      [
        "-C",
        root,
        "log",
        "--diff-filter=A",
        "--follow",
        "--format=%cs",
        "--",
        doc,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    const lines = out.split("\n").filter(Boolean);
    return lines.length ? lines[lines.length - 1] : null;
  } catch {
    return null;
  }
}

// 拒绝越过项目根、docs/spec 及任何符号链接；只输出相对路径。
function safePath(path: string) {
  const rel = relative(activeRoot, resolve(path));
  if (
    rel.startsWith(".." + sep) ||
    rel === ".." ||
    !rel
      .split(sep)
      .slice(0, 2)
      .every((v, i) => v === ["docs", "spec"][i])
  )
    return false;
  let cursor = activeRoot;
  for (const part of rel.split(sep)) {
    cursor = join(cursor, part);
    try {
      if (lstatSync(cursor).isSymbolicLink()) {
        activeWarnings.push(`${rel.split(sep).join("/")}：跳过符号链接`);
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

// 递归收集文件与目录，不进入 evidence、node_modules、.git
function collect(
  dirAbs: string,
  out: { files: string[]; dirs: string[] } = { files: [], dirs: [] },
) {
  for (const e of readdirSync(dirAbs, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = join(dirAbs, e.name);
    if (e.isSymbolicLink()) {
      activeWarnings.push(
        `${relative(activeRoot, full).split(sep).join("/")}：跳过符号链接`,
      );
      continue;
    }
    if (e.isDirectory()) {
      out.dirs.push(full);
      collect(full, out);
    } else if (e.isFile()) {
      out.files.push(full);
    }
  }
  return out;
}

// 标题后的第一段正文（spec.md 用）：跳过空行，取连续非空行（遇到下一个标题停止）
function firstParagraph(lines: string[], startIndex: number) {
  let i = startIndex;
  while (i < lines.length && lines[i].trim() === "") i++;
  const buf = [];
  while (i < lines.length && lines[i].trim() !== "" && !/^#/.test(lines[i])) {
    buf.push(lines[i].trim());
    i++;
  }
  return buf.join("");
}

// 从 start 起取第一段正文；第一段是表格时返回 table:true，由调用方留空并写 warning
function paragraphAt(lines: string[], start: number) {
  let i = start;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i >= lines.length) return { text: "", table: false };
  if (lines[i].trim().startsWith("|")) return { text: "", table: true };
  const buf = [];
  while (
    i < lines.length &&
    lines[i].trim() !== "" &&
    !/^#/.test(lines[i]) &&
    !lines[i].trim().startsWith("|")
  ) {
    buf.push(lines[i].trim());
    i++;
  }
  return { text: buf.join(""), table: false };
}

// 头部 > 块之后的第一段正文：跳过标题行、> 行、空行，以及「**状态**」图例与 HTML 锚点
function bodyFirstParagraph(lines: string[]) {
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (
      t === "" ||
      /^#/.test(t) ||
      /^>/.test(t) ||
      /^\*\*状态\*\*/.test(t) ||
      /^<a\s/.test(t)
    ) {
      i++;
      continue;
    }
    break;
  }
  return paragraphAt(lines, i);
}

function firstHeadingIndex(lines: string[]) {
  return lines.findIndex((l) => /^#\s+\S/.test(l));
}

// 解析文件里的所有表格：{ header: [列名], rows: [[单元格]] }，rows 只保留以「| T」开头的任务行
function readTaskTables(lines: string[]) {
  const tables: Table[] = [];
  let cur: Table | null = null;
  const splitRow = (line: string) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|\s*$/, "")
      .split("|")
      .map((s) => s.trim());
  for (const line of lines) {
    if (!line.trim().startsWith("|")) {
      cur = null;
      continue;
    }
    if (!cur) {
      cur = { header: splitRow(line), rows: [] };
      tables.push(cur);
      continue;
    }
    if (/^\|\s*:?-{3,}/.test(line.trim())) continue; // 分隔行
    if (line.trim().startsWith("| T")) cur.rows.push(splitRow(line));
  }
  return tables;
}

// 状态映射（状态行）。返回 null 表示认不出
function mapStatus(raw: string): { status: Status; accepted?: boolean } | null {
  if (raw.startsWith("已验证")) return { status: "已验收", accepted: true };
  if (raw.startsWith("已实现")) return { status: "待验收" };
  if (/已验收|已完成|验收通过/.test(raw))
    return { status: "已验收", accepted: true };
  if (/待实现|未开始|待开始/.test(raw)) return { status: "待开始" };
  if (/进行中/.test(raw)) return { status: "进行中" };
  if (/待验证|待验收/.test(raw)) return { status: "待验收" };
  return null;
}

// 单个任务行的状态符号
function symbolKind(
  cell: string,
): "review" | "progress" | "done" | "todo" | null {
  if (/🔴|🟡/.test(cell)) return "review";
  if (/▶/.test(cell)) return "progress";
  if (/🟢|✅|↗/.test(cell)) return "done";
  if (/⏳/.test(cell)) return "todo";
  return null;
}

// 按任务表推导状态。没有可识别的任务行时返回 null
function deriveFromTable(
  statusCells: string[],
): { status: Status; summary: string } | null {
  const kinds = statusCells.map(symbolKind).filter(Boolean);
  if (kinds.length === 0) return null;
  const count = (k: string) => kinds.filter((x) => x === k).length;
  const summary = `共 ${kinds.length} 行：🟢/✅ ${count("done")}、▶️ ${count("progress")}、⏳ ${count("todo")}、🔴/🟡 ${count("review")}`;
  let status: Status | null;
  if (kinds.every((k) => k === "done")) status = "已验收";
  else if (kinds.includes("review")) status = "待验收";
  else if (
    kinds.includes("progress") ||
    (kinds.includes("done") && kinds.includes("todo"))
  )
    status = "进行中";
  else if (kinds.every((k) => k === "todo")) status = "待开始";
  else status = null;
  return status ? { status, summary } : null;
}

// 读取 evidence/coverage.json 得到 metrics
function readMetrics(coveragePath: string, warn: Warning): Metrics {
  if (!existsSync(coveragePath) || !safePath(coveragePath)) return {};
  let cov: unknown;
  try {
    cov = JSON.parse(readFileSync(coveragePath, "utf8"));
  } catch {
    warn("evidence/coverage.json 解析失败，未记录指标");
    return {};
  }
  if (typeof cov !== "object" || cov === null) {
    warn("evidence/coverage.json 格式无效，未记录指标");
    return {};
  }
  const metrics: Metrics = {};
  if ("percent" in cov && typeof cov.percent === "number")
    metrics["覆盖率"] = `${cov.percent}%`;
  if ("tests_ok" in cov && typeof cov.tests_ok === "boolean")
    metrics["测试"] = cov.tests_ok ? "通过" : "未通过";
  if ("ok" in cov && cov.ok === false)
    warn("coverage.json 的 ok 为 false，仅记录覆盖率与测试结果");
  return metrics;
}

// ---------- 功能编号抽取 ----------

const moduleOfDoc = (doc: string) => posix.basename(posix.dirname(doc));

// 链接 [文字](目标#锚点)，外部链接跳过
function extractLinks(line: string) {
  const out = [];
  for (const m of line.matchAll(/\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[2];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const hash = target.indexOf("#");
    out.push({
      text: m[1],
      path: hash < 0 ? target : target.slice(0, hash),
      anchor: hash < 0 ? "" : target.slice(hash + 1),
    });
  }
  return out;
}

// 事项的功能编号清单：spec.md 的 ## featNN 标题优先；没有时取「功能正文」一节链接的文档里的 ## [A-Z]\d+ 标题
function featureListOf(lines: string[], rootAbs: string, specDoc: string) {
  const features: string[] = [];
  for (const l of lines) {
    const m = /^#{2,3} (feat\d+)\b/.exec(l);
    if (m && !features.includes(m[1])) features.push(m[1]);
  }
  const featureDocs: string[] = [];
  if (features.length) return { features, featureDocs };
  const start = lines.findIndex((l) => /^##\s+功能正文/.test(l));
  if (start < 0) return { features, featureDocs };
  let end = start + 1;
  while (end < lines.length && !/^##\s/.test(lines[end])) end++;
  for (const line of lines.slice(start + 1, end)) {
    for (const link of extractLinks(line)) {
      if (!/\.md$/i.test(link.path)) continue;
      const doc = posix.normalize(
        posix.join(posix.dirname(specDoc), link.path),
      );
      if (!existsSync(join(rootAbs, doc)) || !safePath(join(rootAbs, doc)))
        continue;
      featureDocs.push(doc);
      for (const l of readFileSync(join(rootAbs, doc), "utf8").split(/\r?\n/)) {
        const m = /^#{2,3} ([A-Z]\d+)\s/.exec(l);
        if (m && !features.includes(m[1])) features.push(m[1]);
      }
    }
  }
  return { features, featureDocs };
}

// 所有事项的查找表：按 doc、按模块名、按功能正文文档
function buildCtx(items: Item[], rootAbs: string): Context {
  const itemByDoc = new Map<string, Item>();
  const itemByModule = new Map<string, Item>();
  const featureDocOwner = new Map<string, Item>();
  for (const it of items) {
    itemByDoc.set(it.doc, it);
    itemByModule.set(moduleOfDoc(it.doc), it);
    for (const fd of it.featureDocs) featureDocOwner.set(fd, it);
  }
  return { itemByDoc, itemByModule, featureDocOwner, rootAbs };
}

// 头部（第一个 ## 之前）加第一个 ## 小节的文本
function bareSectionText(lines: string[]) {
  const firstH2 = lines.findIndex((l) => /^##\s/.test(l));
  if (firstH2 < 0) return lines.join("\n");
  let end = firstH2 + 1;
  while (end < lines.length && !/^##\s/.test(lines[end])) end++;
  return [...lines.slice(0, firstH2), ...lines.slice(firstH2, end)].join("\n");
}

// 任务的功能编号：只收清单里的编号。来源：全文链接锚点（强引用）、头部与第一个 ## 小节的裸写、场景回指列（强引用）
function computeFeats({
  taskDoc,
  moduleName,
  ownItem,
  lines,
  scenarioCells,
  ctx,
  warn,
}: FeatArgs): Set<string> {
  const ownModule = ownItem ? moduleOfDoc(ownItem.doc) : moduleName;
  const out = new Set<string>();
  const warned = new Set<string>();
  const warnOnce = (msg: string) => {
    if (!warned.has(msg)) {
      warned.add(msg);
      warn(msg);
    }
  };

  const addCode = (mod: string, code: string, strong: boolean) => {
    const isOwn = mod === ownModule;
    const target = isOwn ? ownItem : (ctx.itemByModule.get(mod) ?? null);
    const shown = isOwn ? code : `${mod}:${code}`;
    if (!target) {
      // 对应的 spec 不在导入范围内：无法校验，照收并带前缀
      out.add(shown);
      return;
    }
    if (target.features.includes(code)) {
      out.add(shown);
      return;
    }
    // 不在清单里：feat 编号一律提示；字母编号只在强引用且字母类型与清单一致时提示（D1、C2 这类不提示也不收）
    const isFeat = /^feat\d+$/.test(code);
    const kind = isFeat ? "feat" : code.replace(/\d+$/, "");
    const listKinds = new Set(
      target.features.map((f) =>
        /^feat\d+$/.test(f) ? "feat" : f.replace(/\d+$/, ""),
      ),
    );
    if (isFeat || (strong && listKinds.has(kind))) {
      warnOnce(`引用了 ${shown}，但 ${target.doc} 里没有这个编号`);
    }
  };

  const scanBare = (text: string, strong: boolean) => {
    // 区间写法：A1–A3、W1–W3、H1–H4
    for (const m of text.matchAll(
      /(?<![A-Za-z0-9])([A-Z])(\d+)\s*[–—\-~～至到]\s*(?:\1)?(\d+)(?!\d)/g,
    )) {
      const [, letter, a, b] = m;
      const start = Number(a);
      const end = Number(b);
      if (end >= start && end - start < 30) {
        for (let k = start; k <= end; k++) {
          addCode(
            ownModule,
            letter + String(k).padStart(a.length, "0"),
            strong,
          );
        }
      }
    }
    for (const m of text.matchAll(/(?<![A-Za-z0-9])([A-Z])(\d{1,2})(?!\d)/g)) {
      addCode(ownModule, m[1] + m[2], strong);
    }
    // feat 编号：可带模块前缀（map-terrain:feat66、city feat06），feat66/67 展开为两个
    for (const m of text.matchAll(
      /(?:([a-zA-Z][a-zA-Z0-9-]*)(?::|\s+))?feat(\d+)(?:\s*\/\s*(\d+))?/g,
    )) {
      const prefix = m[1] && m[1].toLowerCase() !== "spec" ? m[1] : null;
      const mod = prefix ?? ownModule;
      addCode(mod, `feat${m[2]}`, strong);
      if (m[3]) addCode(mod, `feat${m[3]}`, strong);
    }
  };

  // 1. 全文链接锚点：指向本 spec（或其功能正文文档）或其他 spec
  for (const line of lines) {
    for (const link of extractLinks(line)) {
      if (!link.anchor || !link.path) continue;
      const docPath = posix.normalize(
        posix.join(posix.dirname(taskDoc), link.path),
      );
      let mod = null;
      let code = null;
      const owner = ctx.featureDocOwner.get(docPath);
      const specMatch = /^docs\/spec\/([^/]+)\/spec\.md$/.exec(docPath);
      if (owner) {
        mod = moduleOfDoc(owner.doc);
        const m = /^([a-z]\d+)(?:-|$)/i.exec(link.anchor);
        if (m) code = m[1].toUpperCase();
      } else if (specMatch) {
        mod = specMatch[1];
        const m = /^(feat\d+)(?:-|$)/i.exec(link.anchor);
        if (m) code = m[1].toLowerCase();
      }
      if (mod && code) addCode(mod, code, true);
    }
  }

  // 2. 头部与第一个 ## 小节里的裸写（链接只留文字）
  scanBare(stripLinkUrls(bareSectionText(lines)), false);

  // 3. 任务表「场景回指」列
  for (const cell of scenarioCells) scanBare(stripLinkUrls(cell), true);

  return out;
}

export function scanProject(root: string, limits: ScanLimits = {}): ScanPlan {
  const max = limits.summaryMaxChars ?? DEFAULT_SUMMARY_MAX;
  titleMax = limits.titleMaxChars ?? 50;

  if (!Number.isInteger(max) || max < 2)
    throw new Error(`摘要上限须为不小于 2 的整数：${max}`);
  summaryMax = max;
  const rootAbs = resolve(root);
  if (!existsSync(rootAbs)) throw new Error(`项目目录不存在：${rootAbs}`);
  const warnings: string[] = [];
  activeRoot = rootAbs;
  activeWarnings = warnings;
  const rel = (abs: string) => relative(rootAbs, abs).split(sep).join("/");

  const specRoot = join(rootAbs, "docs", "spec");
  const { files, dirs } =
    existsSync(specRoot) && safePath(specRoot)
      ? collect(specRoot)
      : { files: [], dirs: [] };

  // ---- 事项：docs/spec/**/spec.md ----
  const items: Item[] = [];
  for (const f of files.filter((p) => basename(p) === "spec.md").sort()) {
    const doc = rel(f);
    const lines = readFileSync(f, "utf8").split(/\r?\n/);
    const h1 = firstHeadingIndex(lines);
    let title;
    let summary = "";
    if (h1 < 0) {
      title = basename(dirname(f));
      warnings.push(`${doc}：没有 # 标题，标题改用目录名`);
    } else {
      title = clipTitle(lines[h1].replace(/^#\s+/, "").trim());
      summary = firstParagraph(lines, h1 + 1);
      if (!summary) warnings.push(`${doc}：标题后没有正文段落，摘要留空`);
    }
    const { features, featureDocs } = featureListOf(lines, rootAbs, doc);
    items.push({
      title,
      summary: clipSummary(summary),
      doc,
      features,
      featureDocs,
    });
  }
  const itemDocs = new Set(items.map((i) => i.doc));
  const ctx = buildCtx(items, rootAbs);

  // ---- 任务：docs/spec/<模块>/tasks/ 下的任务目录与单文件任务 ----
  const tasks: ScanTask[] = [];
  const tasksDirs = dirs.filter((d) => basename(d) === "tasks").sort();
  for (const tdir of tasksDirs) {
    const moduleDir = dirname(tdir);
    const moduleName = basename(moduleDir);
    const defaultSpecDoc = rel(join(moduleDir, "spec.md"));
    const entries = readdirSync(tdir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );

    for (const e of entries) {
      // README.md（不分大小写）是说明文件，不是任务
      if (e.isFile() && e.name.toLowerCase() === "readme.md") continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        const taskDirAbs = join(tdir, e.name);
        const checklist = join(taskDirAbs, "dev-checklist.md");
        if (!existsSync(checklist) || !safePath(checklist)) {
          warnings.push(`${rel(taskDirAbs)}：没有 dev-checklist.md，跳过`);
          continue;
        }
        tasks.push(
          parseTask({
            file: checklist,
            kind: "checklist",
            dirName: e.name,
            taskDirAbs,
            moduleName,
            defaultSpecDoc,
            rel,
            itemDocs,
            warnings,
            rootAbs,
            ctx,
          }),
        );
      } else if (e.isFile() && e.name.endsWith(".md")) {
        tasks.push(
          parseTask({
            file: join(tdir, e.name),
            kind: "single",
            dirName: e.name.replace(/\.md$/, ""),
            taskDirAbs: null,
            moduleName,
            defaultSpecDoc,
            rel,
            itemDocs,
            warnings,
            rootAbs,
            ctx,
          }),
        );
      }
    }
  }
  tasks.sort((a, b) => (a.doc < b.doc ? -1 : a.doc > b.doc ? 1 : 0));

  return {
    items: items.map(({ featureDocs, ...item }) => item),
    tasks: tasks.map(({ itemDoc, createdAt, phase, ...task }) => ({
      ...task,
      ...(itemDocs.has(itemDoc) ? { itemDoc } : {}),
      ...(createdAt ? { createdAt: `${createdAt}T00:00:00.000Z` } : {}),
      ...(phase && phase > 0 ? { phase } : {}),
      metrics: Object.fromEntries(
        Object.entries(task.metrics)
          .slice(0, limits.metricMaxCount ?? 8)
          .map(([k, v]) => [
            chars(k)
              .slice(0, limits.metricKeyMaxChars ?? 20)
              .join(""),
            chars(v)
              .slice(0, limits.metricValueMaxChars ?? 40)
              .join(""),
          ]),
      ),
    })),
    warnings,
  };
}

// 标题：取「·」后面的部分；后面是通用词或为空时用目录名
function titleOf(
  heading: string,
  kind: "checklist" | "single",
  dirName: string,
) {
  let t = heading;
  if (kind === "single") {
    const m = /^任务[：:](.+)$/.exec(t);
    if (m) t = m[1].trim();
  }
  if (t.includes("·")) t = t.split("·").slice(1).join("·").trim();
  if (!t || GENERIC_TITLES.has(t)) t = dirName;
  return clipTitle(t);
}

// 解析一个任务文件，返回任务计划项；警告直接写进共享的 warnings
function parseTask({
  file,
  kind,
  dirName,
  taskDirAbs,
  moduleName,
  defaultSpecDoc,
  rel,
  itemDocs,
  warnings,
  rootAbs,
  ctx,
}: ParseTaskArgs): ScanTask {
  const doc = rel(file);
  const warn: Warning = (msg) => warnings.push(`${doc}：${msg}`);
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const header = lines.slice(0, 30);

  // 标题
  const h1 = firstHeadingIndex(lines);
  const headingText = h1 >= 0 ? lines[h1].replace(/^#\s+/, "").trim() : "";
  const title = titleOf(headingText, kind, dirName);
  if (!headingText) warn("没有 # 标题，标题改用文件名");

  // 任务表：状态列与场景回指列
  const tables = readTaskTables(lines);
  const statusCells: string[] = [];
  const scenarioCells: string[] = [];
  for (const t of tables) {
    const si = t.header.indexOf("状态");
    const ri = t.header.indexOf("场景回指");
    for (const row of t.rows) {
      if (si >= 0 && row[si] !== undefined) statusCells.push(row[si]);
      if (ri >= 0 && row[ri] !== undefined) scenarioCells.push(row[ri]);
    }
  }

  // 状态：先看头部前 30 行的状态行；缺失或为「未知」时按任务表推导
  const statusLine = header.find((l) => STATUS_RE.test(l));
  const rawStatus = statusLine?.match(STATUS_RE)?.[1].trim() ?? null;
  const statusDate = rawStatus
    ? (/(\d{4}-\d{2}-\d{2})/.exec(rawStatus) || [])[1]
    : undefined;
  const mapped =
    rawStatus === null || rawStatus === "未知" ? null : mapStatus(rawStatus);
  let status: Status;
  if (mapped) {
    status = mapped.status;
    const doubt = rawStatus ? DOUBT_RE.exec(rawStatus) : null;
    if (status === "已验收" && doubt) {
      status = "待验收";
      warn(
        `状态行含「${doubt[0]}」，已验收降为待验收：${chars(rawStatus ?? "")
          .slice(0, 40)
          .join("")}`,
      );
    }
  } else if (rawStatus === null || rawStatus === "未知") {
    const derived = deriveFromTable(statusCells);
    if (derived) {
      status = derived.status;
      warn(
        `状态行${rawStatus === null ? "缺失" : "为「未知」"}，按任务表推导为「${status}」（${derived.summary}）`,
      );
    } else {
      status = "搁置";
      const shown = rawStatus === null ? "(无状态行)" : rawStatus;
      warn(
        `状态行${rawStatus === null ? "缺失" : "为「未知」"}，且没有可识别的任务表，导入为「搁置」`,
      );
    }
  } else {
    status = "搁置";
    warn(
      `状态行认不出，导入为「搁置」：${chars(rawStatus).slice(0, 30).join("")}`,
    );
  }

  // 阶段：头部出现 N 期
  const phaseMatch = /(\d+)\s*期/.exec(header.join("\n"));
  const phase = phaseMatch ? Number(phaseMatch[1]) : null;

  // 创建日期：头部 > 行里的「创建/日期」（可带「于」，冒号可省）→ 状态行日期 → 头部其他日期 → git 首次提交
  const headerQuoteLines = header.filter((l) => /^>/.test(l));
  const createdMatch = headerQuoteLines
    .map((l) => /(?:创建|日期)(?:于)?\s*[：:]?\s*(\d{4}-\d{2}-\d{2})/.exec(l))
    .find(Boolean);
  let createdAt = createdMatch ? createdMatch[1] : (statusDate ?? null);
  if (!createdAt) {
    const anyDate = headerQuoteLines
      .map((l) => /(\d{4}-\d{2}-\d{2})/.exec(l))
      .find(Boolean);
    if (anyDate) createdAt = anyDate[1];
  }
  if (!createdAt) {
    createdAt = readGitFirstAdded(rootAbs, doc);
    if (createdAt)
      warn(`头部没有日期，createdAt 取自 git 首次提交日期 ${createdAt}`);
    else warn("头部没有日期，且 git 无记录，createdAt 为空");
  }

  // 归属的 spec：头部 > spec: 指向的 .md 文件（需在导入的事项里），否则同模块的 spec.md
  let itemDoc = defaultSpecDoc;
  const specLine = header.find((l) => /^>\s*spec\s*[：:]/i.test(l));
  if (specLine) {
    const m = /^>\s*spec\s*[：:]\s*`?([\w./-]+\.md)/i.exec(
      stripLinkUrls(specLine),
    );
    if (m) {
      const normalized = posix.normalize(m[1]).replace(/^\.\//, "");
      if (itemDocs.has(normalized)) itemDoc = normalized;
      else
        warn(`> spec: 指向的 ${m[1]} 不在导入的事项里，改用同模块的 spec.md`);
    }
  }
  if (!itemDocs.has(itemDoc))
    warn(`找不到归属的事项 ${itemDoc}，任务将不挂事项`);

  // 功能点：头部「本轮范围 / 规格真源 / Spec」行，加上任务表「场景回指」列
  const feats = computeFeats({
    taskDoc: doc,
    moduleName,
    ownItem: ctx.itemByDoc.get(itemDoc) ?? null,
    lines,
    scenarioCells,
    ctx,
    warn,
  });

  // 摘要
  let summary = "";
  let summaryWarn = null;
  if (kind === "checklist") {
    const scopeLine = header.find((l) => /^>\s*本轮范围[：:]/.test(l));
    if (scopeLine) {
      summary = scopeLine.replace(/^>\s*本轮范围[：:]\s*/, "").trim();
    } else {
      const p = bodyFirstParagraph(lines);
      if (p.table)
        summaryWarn = "头部没有「本轮范围」行，正文第一段是表格，摘要留空";
      else if (!p.text)
        summaryWarn = "头部没有「本轮范围」行，也没有正文段落，摘要留空";
      else {
        summary = p.text;
        summaryWarn = null;
        warn("头部没有「本轮范围」行，摘要取头部之后的第一段正文");
      }
    }
  } else {
    const targetIdx = lines.findIndex((l) =>
      /^#{2,6}\s*(?:\d+[.、]\s*)?目标\s*$/.test(l),
    );
    if (targetIdx >= 0) {
      const p = paragraphAt(lines, targetIdx + 1);
      if (p.table) summaryWarn = "「目标」一节第一段是表格，摘要留空";
      else summary = p.text;
    } else {
      const p = bodyFirstParagraph(lines);
      if (p.table) summaryWarn = "没有「目标」一节，正文第一段是表格，摘要留空";
      else if (!p.text)
        summaryWarn = "没有「目标」一节，也没有正文段落，摘要留空";
      else {
        summary = p.text;
        warn("没有「目标」一节，摘要取头部之后的第一段正文");
      }
    }
  }
  if (summaryWarn) warn(summaryWarn);
  summary = clipSummary(summary);

  // 指标：仅任务目录的 evidence/coverage.json
  const metrics = taskDirAbs
    ? readMetrics(join(taskDirAbs, "evidence", "coverage.json"), warn)
    : {};

  const task = {
    title,
    type: "开发",
    status,
    phase,
    feats: [...feats].sort(),
    doc,
    summary,
    createdAt,
    metrics,
    itemDoc,
  };

  return task;
}
