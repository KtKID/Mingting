import type { z } from "zod";
import type {
  eventSchema,
  taskRecordTreeResponseSchema,
  taskRecordTreeTaskSchema,
} from "../shared/task-records.js";

export type TreeProject = z.infer<
  typeof taskRecordTreeResponseSchema
>["projects"][number];
export type TreeItem = TreeProject["items"][number];
export type TreeTask = z.infer<typeof taskRecordTreeTaskSchema>;
export type TaskStatus = TreeTask["status"];
export type EventKind = z.infer<typeof eventSchema>["kind"];

export const PROGRESS_STEPS = ["待开始", "进行中", "待验收", "已验收"] as const;
export type StepBucket = "待开始" | "进行中" | "待验收" | "已验收" | "已搁置";
export type FilterBucket = "全部" | StepBucket;
export type FeatState =
  "active" | "review" | "todo" | "done" | "shelved" | "uncovered";

export interface ProjectCounts {
  total: number;
  activeTotal: number;
  todo: number;
  doing: number;
  review: number;
  done: number;
  shelved: number;
}

export interface FeatProgress {
  feat: string;
  state: FeatState;
  icon: string;
  label: string;
}

export interface ItemBadge {
  text: string;
  tone: "doing" | "review" | "done" | "partial" | "shelved" | "muted";
}

export interface ItemMeta {
  priority: number;
  badge: ItemBadge;
  done: number;
  activeTotal: number;
  total: number;
  shelved: number;
  doing: number;
  review: number;
  todo: number;
  feats: FeatProgress[];
  hasActive: boolean;
}

export interface FilteredItem {
  item: TreeItem;
  meta: ItemMeta;
  visibleTasks: TreeTask[];
  shelvedTasks: TreeTask[];
  defaultOpen: boolean;
}

export interface FilteredProjectView {
  items: FilteredItem[];
  archivedItems: FilteredItem[];
  directTasks: TreeTask[];
  shelvedDirectTasks: TreeTask[];
  hasAnyMatch: boolean;
}

// 将 7 种底层任务状态映射到 4 步进度轨位置（搁置为 -1）。
export function stepIndex(status: TaskStatus): number {
  switch (status) {
    case "待开始":
      return 0;
    case "已接单":
    case "进行中":
      return 1;
    case "待验收":
      return 2;
    case "已验收":
    case "已完成":
      return 3;
    case "搁置":
      return -1;
  }
}

// 将底层状态归入顶部步骤漏斗分桶（已接单并入进行中，已完成并入已验收）。
export function statusBucket(status: TaskStatus): StepBucket {
  switch (status) {
    case "待开始":
      return "待开始";
    case "已接单":
    case "进行中":
      return "进行中";
    case "待验收":
      return "待验收";
    case "已验收":
    case "已完成":
      return "已验收";
    case "搁置":
      return "已搁置";
  }
}

export function eventKindLabel(kind: EventKind): string {
  switch (kind) {
    case "create":
      return "新建";
    case "status":
      return "变更状态";
    case "update":
      return "更新记录";
    case "takeover":
      return "接手任务";
  }
}

function allProjectTasks(project: TreeProject): TreeTask[] {
  return [...project.items.flatMap((item) => item.tasks), ...project.tasks];
}

export function projectCounts(project: TreeProject): ProjectCounts {
  const counts: ProjectCounts = {
    total: 0,
    activeTotal: 0,
    todo: 0,
    doing: 0,
    review: 0,
    done: 0,
    shelved: 0,
  };
  for (const task of allProjectTasks(project)) {
    counts.total++;
    const bucket = statusBucket(task.status);
    if (bucket === "待开始") counts.todo++;
    else if (bucket === "进行中") counts.doing++;
    else if (bucket === "待验收") counts.review++;
    else if (bucket === "已验收") counts.done++;
    else counts.shelved++;
  }
  counts.activeTotal = counts.total - counts.shelved;
  return counts;
}

export function projectTabBadge(project: TreeProject): {
  text: string;
  tone: "doing" | "review" | "muted";
} {
  if (project.id === "P-misc") {
    const n = project.tasks.length;
    return { text: n > 0 ? `${n} 快记` : "快记", tone: "muted" };
  }
  const counts = projectCounts(project);
  if (counts.doing > 0)
    return { text: `${counts.doing} 进行中`, tone: "doing" };
  if (counts.review > 0)
    return { text: `${counts.review} 待验收`, tone: "review" };
  return { text: `${project.items.length} 事项`, tone: "muted" };
}

function latestActiveAt(project: TreeProject): string {
  let latest = "";
  for (const task of allProjectTasks(project)) {
    const bucket = statusBucket(task.status);
    if (
      (bucket === "进行中" || bucket === "待验收") &&
      task.updatedAt > latest
    ) {
      latest = task.updatedAt;
    }
  }
  return latest;
}

// 默认选中活跃任务（进行中/待验收）最近更新的项目，其次首个有记录的非杂项项目，避免首屏全折叠。
export function selectDefaultProjectId(
  projects: TreeProject[],
  preferredId?: string,
): string {
  if (preferredId && projects.some((p) => p.id === preferredId)) {
    return preferredId;
  }
  const regular = projects.filter((p) => p.id !== "P-misc");
  let bestId = "";
  let bestAt = "";
  for (const project of regular) {
    const at = latestActiveAt(project);
    if (at > bestAt) {
      bestAt = at;
      bestId = project.id;
    }
  }
  if (bestId) return bestId;
  const populated = regular.find(
    (p) => p.items.length > 0 || p.tasks.length > 0,
  );
  if (populated) return populated.id;
  return regular[0]?.id ?? projects[0]?.id ?? "";
}

// 按关联任务的真实状态推导每个 Feat 的进度，优先级：进行中 > 待验收 > 待开始 > 已验收 > 已搁置 > 未开始。
export function featProgress(item: TreeItem, feat: string): FeatProgress {
  const related = item.tasks.filter((t) => t.feats.includes(feat));
  if (related.length === 0) {
    return { feat, state: "uncovered", icon: "○", label: "未开始" };
  }
  if (related.some((t) => statusBucket(t.status) === "进行中")) {
    return { feat, state: "active", icon: "▸", label: "进行中" };
  }
  if (related.some((t) => statusBucket(t.status) === "待验收")) {
    return { feat, state: "review", icon: "◐", label: "待验收" };
  }
  if (related.some((t) => statusBucket(t.status) === "待开始")) {
    return { feat, state: "todo", icon: "○", label: "待开始" };
  }
  if (related.some((t) => statusBucket(t.status) === "已验收")) {
    return { feat, state: "done", icon: "✓", label: "已验收" };
  }
  return { feat, state: "shelved", icon: "–", label: "已搁置" };
}

// 汇总单个事项的排序权重、Feat 进度条与真实完成徽标。
export function itemMeta(item: TreeItem): ItemMeta {
  let doing = 0;
  let review = 0;
  let todo = 0;
  let done = 0;
  let shelved = 0;
  for (const task of item.tasks) {
    const bucket = statusBucket(task.status);
    if (bucket === "进行中") doing++;
    else if (bucket === "待验收") review++;
    else if (bucket === "待开始") todo++;
    else if (bucket === "已验收") done++;
    else shelved++;
  }
  const total = item.tasks.length;
  const activeTotal = total - shelved;
  const feats = item.features.map((feat) => featProgress(item, feat));
  const doneFeats = feats.filter((f) => f.state === "done").length;

  let badge: ItemBadge;
  let priority: number;
  if (doing > 0) {
    badge = { text: `${doing} 进行中`, tone: "doing" };
    priority = 0;
  } else if (review > 0) {
    badge = { text: `${review} 待验收`, tone: "review" };
    priority = 1;
  } else if (total === 0) {
    badge = { text: "未拆任务", tone: "muted" };
    priority = 5;
  } else if (activeTotal === 0) {
    badge = { text: "已搁置", tone: "shelved" };
    priority = 6;
  } else if (done === activeTotal) {
    if (feats.length > 0 && doneFeats < feats.length) {
      badge = {
        text: `${doneFeats}/${feats.length} feat 已验收`,
        tone: "partial",
      };
      priority = 3;
    } else {
      badge = { text: "全部已验收", tone: "done" };
      priority = 4;
    }
  } else {
    badge = { text: `${todo} 待开始`, tone: "muted" };
    priority = 2;
  }

  return {
    priority,
    badge,
    done,
    activeTotal,
    total,
    shelved,
    doing,
    review,
    todo,
    feats,
    hasActive: doing > 0 || review > 0,
  };
}

function taskUrgency(status: TaskStatus): number {
  switch (statusBucket(status)) {
    case "进行中":
      return 0;
    case "待验收":
      return 1;
    case "待开始":
      return 2;
    case "已验收":
      return 3;
    case "已搁置":
      return 4;
  }
}

export function sortTasks(tasks: TreeTask[]): TreeTask[] {
  return [...tasks].sort((a, b) => {
    const diff = taskUrgency(a.status) - taskUrgency(b.status);
    if (diff !== 0) return diff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function taskMatchesQuery(task: TreeTask, needle: string): boolean {
  const haystack =
    `${task.title} ${task.summary} ${task.feats.join(" ")} ${task.assignee ?? ""}`.toLocaleLowerCase();
  return haystack.includes(needle);
}

// 按步骤漏斗、搜索词和搁置开关过滤当前项目的事项与零散任务。
export function filterProject(
  project: TreeProject,
  opts: { bucket: FilterBucket; query: string; hideShelved: boolean },
): FilteredProjectView {
  const needle = opts.query.trim().toLocaleLowerCase();
  const filtering = opts.bucket !== "全部" || needle.length > 0;
  const showShelvedInline = opts.bucket === "已搁置" || !opts.hideShelved;
  const projectHasActive = project.items.some(
    (item) => !item.archived && itemMeta(item).hasActive,
  );

  const mapItem = (item: TreeItem): FilteredItem | null => {
    const meta = itemMeta(item);
    const itemTextMatch =
      needle.length > 0 &&
      `${item.title} ${item.features.join(" ")}`
        .toLocaleLowerCase()
        .includes(needle);
    const matched = sortTasks(item.tasks).filter((task) => {
      if (opts.bucket !== "全部" && statusBucket(task.status) !== opts.bucket) {
        return false;
      }
      if (
        needle.length > 0 &&
        !itemTextMatch &&
        !taskMatchesQuery(task, needle)
      ) {
        return false;
      }
      return true;
    });

    if (
      filtering &&
      matched.length === 0 &&
      !(opts.bucket === "全部" && itemTextMatch)
    ) {
      return null;
    }

    const visibleTasks = showShelvedInline
      ? matched
      : matched.filter((t) => statusBucket(t.status) !== "已搁置");
    const shelvedTasks = showShelvedInline
      ? []
      : matched.filter((t) => statusBucket(t.status) === "已搁置");

    const defaultOpen = item.archived
      ? false
      : filtering
        ? true
        : projectHasActive
          ? meta.hasActive
          : visibleTasks.length > 0;

    return { item, meta, visibleTasks, shelvedTasks, defaultOpen };
  };

  const activeItems: FilteredItem[] = [];
  const archivedItems: FilteredItem[] = [];
  for (const item of project.items) {
    const mapped = mapItem(item);
    if (!mapped) continue;
    if (item.archived) archivedItems.push(mapped);
    else activeItems.push(mapped);
  }
  activeItems.sort((a, b) => a.meta.priority - b.meta.priority);

  const matchedDirect = sortTasks(project.tasks).filter((task) => {
    if (opts.bucket !== "全部" && statusBucket(task.status) !== opts.bucket) {
      return false;
    }
    if (needle.length > 0 && !taskMatchesQuery(task, needle)) {
      return false;
    }
    return true;
  });
  const directTasks = showShelvedInline
    ? matchedDirect
    : matchedDirect.filter((t) => statusBucket(t.status) !== "已搁置");
  const shelvedDirectTasks = showShelvedInline
    ? []
    : matchedDirect.filter((t) => statusBucket(t.status) === "已搁置");

  return {
    items: activeItems,
    archivedItems,
    directTasks,
    shelvedDirectTasks,
    hasAnyMatch:
      activeItems.length > 0 ||
      archivedItems.length > 0 ||
      directTasks.length > 0 ||
      shelvedDirectTasks.length > 0,
  };
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatFullTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

export function buildGithubDocUrl(
  githubRepo: string | undefined,
  doc: string | null,
  branch: string | null,
): string | undefined {
  if (!githubRepo || !doc) return undefined;
  const encodedPath = doc.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${githubRepo}/blob/${encodeURIComponent(branch || "HEAD")}/${encodedPath}`;
}

export interface GlobalTaskEntry {
  project: TreeProject;
  item?: TreeItem;
  task: TreeTask;
  locationLabel: string;
  searchText: string;
}

export interface GlobalSearchIndex {
  idMap: Map<string, GlobalTaskEntry>;
  tokenIndex: Map<string, Set<GlobalTaskEntry>>;
}

export interface GlobalSearchResult {
  exactMatch?: GlobalTaskEntry;
  matches: GlobalTaskEntry[];
}

function addToken(
  tokenIndex: Map<string, Set<GlobalTaskEntry>>,
  token: string,
  entry: GlobalTaskEntry,
) {
  let bucket = tokenIndex.get(token);
  if (!bucket) {
    bucket = new Set();
    tokenIndex.set(token, bucket);
  }
  bucket.add(entry);
}

// 将文本切分为完整词、连续 2-gram 与单字，供倒排索引 O(1) 桶查找。
function indexText(
  tokenIndex: Map<string, Set<GlobalTaskEntry>>,
  text: string,
  entry: GlobalTaskEntry,
) {
  const segments = text.toLocaleLowerCase().split(/[\s/_,.:;!?()[\]{}<>"'`]+/);
  for (const seg of segments) {
    if (!seg) continue;
    addToken(tokenIndex, seg, entry);
    for (let i = 0; i < seg.length; i++) {
      addToken(tokenIndex, seg[i], entry);
      if (i + 2 <= seg.length) addToken(tokenIndex, seg.slice(i, i + 2), entry);
    }
  }
}

// 在数据加载时构建一次 O(1) ID 哈希表与倒排词条索引，避免每次按键线性扫全库。
export function buildGlobalSearchIndex(
  projects: TreeProject[],
): GlobalSearchIndex {
  const idMap = new Map<string, GlobalTaskEntry>();
  const tokenIndex = new Map<string, Set<GlobalTaskEntry>>();

  const register = (
    project: TreeProject,
    task: TreeTask,
    item?: TreeItem,
  ) => {
    const locationLabel = item
      ? `${project.name} · ${item.title}`
      : project.id === "P-misc"
        ? "杂项 · 快记"
        : `${project.name} · 零散任务`;
    const searchText = [
      task.id,
      task.title,
      task.summary,
      task.assignee ?? "",
      project.name,
      item?.title ?? "",
      ...task.feats,
      ...task.refs,
    ]
      .join(" ")
      .toLocaleLowerCase();
    const entry: GlobalTaskEntry = {
      project,
      item,
      task,
      locationLabel,
      searchText,
    };
    idMap.set(task.id, entry);
    idMap.set(task.id.toLocaleLowerCase(), entry);
    indexText(tokenIndex, searchText, entry);
  };

  for (const project of projects) {
    for (const item of project.items) {
      for (const task of item.tasks) register(project, task, item);
    }
    for (const task of project.tasks) register(project, task);
  }

  return { idMap, tokenIndex };
}

function queryTokens(needle: string): string[] {
  const tokens: string[] = [];
  for (const seg of needle.split(/[\s/_,.:;!?()[\]{}<>"'`]+/)) {
    if (!seg) continue;
    if (seg.length === 1) {
      tokens.push(seg);
      continue;
    }
    for (let i = 0; i <= seg.length - 2; i++) {
      tokens.push(seg.slice(i, i + 2));
    }
  }
  return tokens;
}

// 先按 O(1) 哈希表查精确任务 ID，再用倒排索引按最小桶求交过滤跨项目关键词。
export function searchGlobalTasks(
  index: GlobalSearchIndex,
  rawQuery: string,
): GlobalSearchResult {
  const needle = rawQuery.trim().toLocaleLowerCase();
  if (!needle) return { matches: [] };

  const exactMatch = index.idMap.get(needle);
  const terms = needle.split(/\s+/).filter(Boolean);
  const buckets = queryTokens(needle).map((tok) => index.tokenIndex.get(tok));
  let candidates: GlobalTaskEntry[] = [];

  if (buckets.length > 0 && buckets.every((b): b is Set<GlobalTaskEntry> => !!b)) {
    buckets.sort((a, b) => a.size - b.size);
    const [smallest, ...rest] = buckets;
    candidates = [...smallest].filter(
      (entry) =>
        rest.every((b) => b.has(entry)) &&
        terms.every((t) => entry.searchText.includes(t)),
    );
  }

  const ordered = sortTasks(candidates.map((e) => e.task));
  const byId = new Map(candidates.map((e) => [e.task.id, e]));
  const matches = ordered
    .map((t) => byId.get(t.id)!)
    .filter((e) => e !== exactMatch);
  if (exactMatch) matches.unshift(exactMatch);

  return exactMatch ? { exactMatch, matches } : { matches };
}
