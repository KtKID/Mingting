import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import {
  inputs,
  type RecordTask,
  type RecordEvent,
} from "../../shared/task-records.js";
import type { RecordsConfig } from "../config.js";
import { TaskRecordsStore } from "../storage/task-records-store.js";
import { normalizeRemote } from "./remote.js";

type Name = keyof typeof inputs;
/** 字符数上限；摘要、标题等可配置的上限在 config.yaml 的 records 段。 */
const FIELD_CAPS: Record<string, number> = {
  type: 20,
  branch: 200,
  doc: 300,
  itemDoc: 300,
  request_id: 100,
  accepted_by: 50,
  git_remotes: 500,
};
const LIST_CAP = { count: 100, chars: 40 };
/** 项目名只做显示，超过 50 字时截断而不报错。 */
function projectName(name: string) {
  const chars = [...name];
  return chars.length > 50 ? chars.slice(0, 49).join("") + "…" : name;
}

export class RecordError extends Error {
  constructor(
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
const fail = (
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
) => {
  throw new RecordError(code, message, extra);
};
const id = (prefix: string) => `${prefix}-${randomUUID()}`;
const now = () => new Date().toISOString();
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export class TaskRecordsService {
  constructor(
    private db: TaskRecordsStore,
    private limits: RecordsConfig,
  ) {}
  projectRemotes(id: string) {
    const p = this.db.project(id);
    return p ? (p.remotes ?? [p.key]) : undefined;
  }
  numericLimits() {
    const { importerPath: _path, ...limits } = this.limits;
    return limits;
  }
  tree() {
    const projects = this.db
      .projects()
      .sort((a, b) => Number(a.id === "P-misc") - Number(b.id === "P-misc"));
    const taskView = (t: RecordTask) => ({
      id: t.id,
      title: t.title,
      summary: t.summary,
      status: t.status,
      phase: t.phase,
      feats: t.feats,
      assignee: t.assignee,
      updatedAt: t.updatedAt,
      imported: t.imported ?? false,
      quick: t.quick,
      refs: t.refs.filter(
        (ref) => !isAbsolute(ref) && !/^[A-Za-z]:[\\/]/.test(ref),
      ),
    });
    return {
      projects: projects.map((p) => {
        const tasks = this.db.tasks(p.id);
        const github = (p.remotes ?? [p.key])
          .map((k) => /^github\.com\/([^/]+\/[^/]+)$/.exec(k))
          .find(Boolean);
        return {
          id: p.id,
          name: p.name,
          ...(github ? { githubRepo: github[1] } : {}),
          items: this.db.items(p.id).map((item) => {
            const children = tasks.filter((t) => t.itemId === item.id);
            const features = item.features ?? [];
            const used = new Set(children.flatMap((t) => t.feats));
            return {
              id: item.id,
              title: item.title,
              archived: item.archived ?? false,
              features,
              coveredFeatures: features.filter((f) => used.has(f)),
              tasks: children.map(taskView),
            };
          }),
          tasks: tasks.filter((t) => !t.itemId).map(taskView),
        };
      }),
    };
  }
  call(name: Name, raw: unknown): unknown {
    const parsed = inputs[name].safeParse(raw);
    if (!parsed.success)
      return fail(
        "invalid_input",
        `参数无效：${parsed.error.issues[0]?.path.join(".") || "请求"}，请检查输入`,
      );
    const a = parsed.data as any;
    for (const key of ["doc"])
      if (
        a[key] &&
        (isAbsolute(a[key]) ||
          /^[A-Za-z]:/.test(a[key]) ||
          a[key].includes("\\") ||
          a[key].split("/").some((v: string) => !v || v === "." || v === ".."))
      )
        return fail("invalid_input", "doc 需要规范的项目内相对路径");
    const check = (field: string, value: string | undefined, max: number) => {
      if (value !== undefined && [...value].length > max)
        fail("limit_exceeded", `${field} 超过上限 ${max}，请缩短`, {
          field,
          max,
        });
    };
    check("title", a.title, this.limits.titleMaxChars);
    check("summary", a.summary, this.limits.summaryMaxChars);
    check(
      "acceptance_note",
      a.acceptance_note,
      this.limits.acceptanceNoteMaxChars,
    );
    if (a.refs) {
      if (a.refs.length > this.limits.refMaxCount)
        fail("limit_exceeded", `refs 超过上限 ${this.limits.refMaxCount}`, {
          field: "refs",
          max: this.limits.refMaxCount,
        });
      for (const ref of a.refs) check("refs", ref, this.limits.refMaxChars);
    }
    const validateMetrics = (metrics: Record<string, string>) => {
      if (Object.keys(metrics).length > this.limits.metricMaxCount)
        fail(
          "limit_exceeded",
          `metrics 超过上限 ${this.limits.metricMaxCount}`,
          { field: "metrics", max: this.limits.metricMaxCount },
        );
      for (const [k, v] of Object.entries(metrics)) {
        check("metric_key", k, this.limits.metricKeyMaxChars);
        check("metric_value", v, this.limits.metricValueMaxChars);
      }
    };
    // 不随配置变化的字段上限，防止超长内容进库。
    const checkFields = (row: any) => {
      for (const [field, max] of Object.entries(FIELD_CAPS)) {
        const v = row[field];
        for (const x of Array.isArray(v) ? v : [v]) check(field, x, max);
      }
      for (const field of ["feats", "features"])
        if (row[field]) {
          if (row[field].length > LIST_CAP.count)
            fail("limit_exceeded", `${field} 超过上限 ${LIST_CAP.count}`, {
              field,
              max: LIST_CAP.count,
            });
          for (const x of row[field]) check(field, x, LIST_CAP.chars);
        }
    };
    checkFields(a);
    if (a.metrics) {
      a.metrics = Object.fromEntries(
        Object.entries(a.metrics).map(([k, v]) => [k, String(v)]),
      );
      validateMetrics(a.metrics);
    }
    if (name === "import_records") {
      for (const row of [...a.plan.items, ...a.plan.tasks]) {
        for (const path of [row.doc, row.itemDoc].filter(Boolean))
          if (
            isAbsolute(path) ||
            /^[A-Za-z]:/.test(path) ||
            path.includes("\\") ||
            path.split("/").some((v: string) => !v || v === "." || v === "..")
          )
            fail("invalid_input", "doc 需要规范的项目内相对路径");
        check("title", row.title, this.limits.titleMaxChars);
        check("summary", row.summary, this.limits.summaryMaxChars);
        checkFields(row);
        if (row.metrics) {
          row.metrics = Object.fromEntries(
            Object.entries(row.metrics).map(([k, v]) => [k, String(v)]),
          );
          validateMetrics(row.metrics);
        }
      }
    }
    return this.db.transaction(() => {
      const project = (pid: string) =>
        this.db.project(pid) ?? fail("not_found", "项目不存在，请先登记项目");
      const task = (tid: string) =>
        this.db.task(tid) ?? fail("not_found", "任务不存在，请检查编号");
      const event = (
        t: RecordTask,
        actor: string,
        kind: RecordEvent["kind"],
        from: RecordTask["status"] | null,
      ) => {
        const e: RecordEvent = {
          seq: this.db.events(t.id).length + 1,
          at: t.updatedAt,
          actor,
          kind,
          from,
          to: t.status,
          summary: t.summary,
          metrics: t.metrics,
          assignee: t.assignee,
          acceptedBy: t.acceptedBy,
          acceptanceNote: t.acceptanceNote,
          refs: t.refs,
        };
        this.db.addEvent(t.id, e);
      };
      if (name === "resolve_project") {
        // 解析不了的地址（如指向本机目录的 remote）跳过，至少要有一个可用。
        const keys = [
          ...new Set<string>(
            a.git_remotes.flatMap((r: string) => {
              try {
                return [normalizeRemote(r)];
              } catch {
                return [];
              }
            }),
          ),
        ];
        if (!keys.length)
          return fail("invalid_input", "远程地址无效，请检查地址");
        // 任一远程地址已登记就是同一项目；新地址补进该项目。
        const remotesOf = (p: { key: string; remotes?: string[] }) =>
          p.remotes ?? [p.key];
        const matched = this.db
          .projects()
          .filter((p) => remotesOf(p).some((k) => keys.includes(k)));
        if (matched.length > 1)
          return fail(
            "conflict",
            `这些远程地址分别属于不同项目 ${matched.map((p) => p.id).join("、")}，请让用户决定`,
          );
        if (matched.length === 1) {
          const old = matched[0];
          const missing = keys.filter((k) => !remotesOf(old).includes(k));
          const p = missing.length
            ? { ...old, remotes: [...remotesOf(old), ...missing] }
            : old;
          if (missing.length) this.db.putProject(p);
          return { project: p, limits: this.numericLimits(), created: false };
        }
        const p = {
          id: id("P"),
          key: keys[0],
          remotes: keys,
          name: projectName(a.name || keys[0].split("/").pop() || keys[0]),
          createdAt: now(),
        };
        this.db.putProject(p);
        return { project: p, limits: this.numericLimits(), created: true };
      }
      if (name === "import_records") {
        project(a.project_id);
        const result = {
          items: { created: 0, existing: 0, rows: [] as any[] },
          tasks: { created: 0, existing: 0, rows: [] as any[] },
        };
        for (const row of a.plan.items) {
          let item = this.db.itemByDoc(a.project_id, row.doc);
          const state = item ? "existing" : "created";
          if (!item) {
            const time = now();
            item = {
              id: id("I"),
              projectId: a.project_id,
              doc: row.doc,
              title: row.title,
              summary: row.summary,
              features: row.features ?? [],
              createdAt: time,
              updatedAt: time,
            };
            this.db.putItem(item!);
          }
          result.items[state]++;
          result.items.rows.push({ doc: row.doc, id: item!.id, result: state });
        }
        for (const row of a.plan.tasks) {
          let t = this.db.taskByDoc(a.project_id, row.doc);
          const state = t ? "existing" : "created";
          const item = row.itemDoc
            ? this.db.itemByDoc(a.project_id, row.itemDoc)
            : undefined;
          if (row.itemDoc && !item)
            fail("not_found", "事项不存在或不属于该项目");
          if (!t) {
            const time = row.createdAt ?? now();
            t = {
              id: id("T"),
              projectId: a.project_id,
              itemId: item?.id ?? null,
              title: row.title,
              type: row.type,
              phase: row.phase ?? null,
              feats: row.feats ?? [],
              fixes: null,
              doc: row.doc,
              branch: null,
              quick: false,
              imported: true,
              refs: [],
              summary: row.summary,
              status: row.status,
              assignee: null,
              metrics: row.metrics ?? {},
              acceptedBy: row.status === "已验收" ? "历史导入" : null,
              acceptanceNote: null,
              createdAt: time,
              updatedAt: time,
            };
            this.db.putTask(t!);
            event(t!, "import@mingting", "create", null);
          }
          result.tasks[state]++;
          result.tasks.rows.push({ doc: row.doc, id: t!.id, result: state });
        }
        return result;
      }
      if (name === "record_item") {
        project(a.project_id);
        const found = this.db.itemByDoc(a.project_id, a.doc);
        if (found) return { item: found, changed: false };
        const time = now();
        const item = {
          id: id("I"),
          projectId: a.project_id,
          title: a.title,
          summary: a.summary,
          doc: a.doc,
          features: a.features ?? [],
          createdAt: time,
          updatedAt: time,
        };
        this.db.putItem(item);
        return { item, changed: true };
      }
      if (name === "update_item") {
        const old = this.db.item(a.item_id) ?? fail("not_found", "事项不存在");
        const item = {
          ...old,
          title: a.title ?? old.title,
          summary: a.summary ?? old.summary,
          doc: a.doc ?? old.doc,
          features: a.features ?? old.features,
          archived: a.archived ?? old.archived,
        };
        if (same(item, old)) return { item: old, changed: false };
        const collision = this.db.itemByDoc(old.projectId, item.doc);
        if (collision && collision.id !== old.id)
          return fail("conflict", "文档路径已登记");
        item.updatedAt = now();
        this.db.putItem(item);
        return { item, changed: true };
      }
      if (name === "record_task") {
        project(a.project_id);
        if (a.item_id) {
          const item = this.db.item(a.item_id);
          if (!item || item.projectId !== a.project_id)
            return fail("not_found", "事项不存在或不属于该项目");
        }
        if (a.fixes) {
          const fixed = task(a.fixes);
          if (fixed.projectId !== a.project_id)
            return fail("invalid_input", "被修复任务不属于该项目");
        }
        const old = this.db.taskByDoc(a.project_id, a.doc);
        if (old) return { task: old, changed: false };
        const time = now();
        const t: RecordTask = {
          id: id("T"),
          projectId: a.project_id,
          itemId: a.item_id ?? null,
          title: a.title,
          type: a.type,
          phase: a.phase ?? null,
          feats: a.feats ?? [],
          fixes: a.fixes ?? null,
          doc: a.doc,
          branch: a.branch ?? null,
          quick: false,
          refs: [],
          summary: a.summary,
          status: a.assignee ? "进行中" : "待开始",
          assignee: a.assignee ?? null,
          metrics: {},
          acceptedBy: null,
          acceptanceNote: null,
          createdAt: time,
          updatedAt: time,
        };
        this.db.putTask(t);
        if (a.item_id) {
          const item = this.db.item(a.item_id);
          if (item?.archived)
            this.db.putItem({ ...item, archived: false, updatedAt: now() });
        }
        event(t, a.actor, "create", null);
        return { task: t, changed: true };
      }
      if (name === "quick_record") {
        const old = this.db.taskByRequest(a.request_id);
        if (old) {
          if (
            (a.project_id ?? "P-misc") !== old.projectId ||
            a.title !== old.title ||
            (a.type !== undefined && a.type !== old.type)
          )
            return fail(
              "conflict",
              "request_id 已用于其他快记，请使用新的 request_id",
            );
          const t = { ...old, summary: a.summary, refs: a.refs ?? old.refs };
          if (same(t, old)) return { task: old, changed: false };
          t.updatedAt = now();
          this.db.putTask(t);
          event(t, a.actor, "update", old.status);
          return { task: t, changed: true };
        }
        const pid = a.project_id ?? "P-misc";
        project(pid);
        const time = now();
        const t: RecordTask = {
          id: id("T"),
          projectId: pid,
          itemId: null,
          title: a.title,
          type: a.type ?? "杂项",
          phase: null,
          feats: [],
          fixes: null,
          doc: null,
          branch: null,
          quick: true,
          refs: a.refs ?? [],
          summary: a.summary,
          status: "已完成",
          assignee: null,
          metrics: {},
          acceptedBy: null,
          acceptanceNote: null,
          createdAt: time,
          updatedAt: time,
        };
        this.db.putTask(t, a.request_id);
        event(t, a.actor, "create", null);
        return { task: t, changed: true };
      }
      if (name === "update_task_record") {
        const old = task(a.task_id);
        const to = a.to ?? old.status;
        if (
          old.quick &&
          (a.to !== undefined ||
            a.metrics ||
            a.doc ||
            a.branch ||
            a.accepted_by ||
            a.acceptance_note)
        )
          return fail("immutable", "快记状态固定，只能修改摘要和引用");
        if (!old.quick && ["已验收", "搁置", "已完成"].includes(old.status)) {
          const pointerOnly =
            (a.doc !== undefined || a.branch !== undefined) &&
            a.to === undefined &&
            a.summary === undefined &&
            a.metrics === undefined &&
            a.accepted_by === undefined &&
            a.acceptance_note === undefined &&
            a.refs === undefined;
          if (pointerOnly) {
            const doc = a.doc ?? old.doc;
            const branch = a.branch ?? old.branch;
            if (doc === old.doc && branch === old.branch)
              return { task: old, changed: false };
            if (doc) {
              const existing = this.db.taskByDoc(old.projectId, doc);
              if (existing && existing.id !== old.id)
                return fail("conflict", "文档路径已登记");
            }
            const updated = { ...old, doc, branch, updatedAt: now() };
            this.db.putTask(updated);
            event(updated, a.actor, "update", old.status);
            return { task: updated, changed: true };
          }
          const last = this.db.events(old.id).at(-1);
          if (
            a.to === old.status &&
            last?.actor === a.actor &&
            (a.summary === undefined || a.summary === old.summary) &&
            (a.accepted_by === undefined || a.accepted_by === old.acceptedBy) &&
            (a.acceptance_note === undefined ||
              a.acceptance_note === old.acceptanceNote) &&
            (a.metrics === undefined ||
              Object.entries(a.metrics).every(
                ([k, v]) => old.metrics[k] === v,
              )) &&
            (a.doc === undefined || a.doc === old.doc) &&
            (a.branch === undefined || a.branch === old.branch) &&
            (a.refs === undefined || same(a.refs, old.refs))
          )
            return { task: old, changed: false };
          return fail("immutable", "任务已经结束，请新建任务");
        }
        const allowed: Record<string, string[]> = {
          待开始: ["已接单", "搁置"],
          已接单: ["进行中", "待开始", "搁置"],
          进行中: ["待验收", "待开始", "搁置"],
          待验收: ["进行中", "已验收", "搁置"],
        };
        if (to !== old.status && !allowed[old.status]?.includes(to))
          return fail("invalid_input", "状态转换无效，请检查任务状态");
        if (to === "已验收" && (!a.accepted_by || !a.acceptance_note))
          return fail("invalid_input", "验收需要验收人和依据");
        if (a.doc) {
          const collision = this.db.taskByDoc(old.projectId, a.doc);
          if (collision && collision.id !== old.id)
            return fail("conflict", "文档路径已登记");
        }
        const metrics = { ...old.metrics, ...a.metrics };
        validateMetrics(metrics);
        // 执行者只做展示：最后一次把任务推进到执行中状态的 actor。
        const assignee =
          to === "待开始"
            ? null
            : a.to && ["已接单", "进行中", "待验收"].includes(to)
              ? a.actor
              : old.assignee;
        const t: RecordTask = {
          ...old,
          status: to,
          assignee,
          summary: a.summary ?? old.summary,
          metrics,
          acceptedBy: a.accepted_by ?? old.acceptedBy,
          acceptanceNote: a.acceptance_note ?? old.acceptanceNote,
          doc: a.doc ?? old.doc,
          branch: a.branch ?? old.branch,
          refs: a.refs ?? old.refs,
        };
        if (same(t, old)) return { task: old, changed: false };
        t.updatedAt = now();
        this.db.putTask(t);
        event(t, a.actor, to !== old.status ? "status" : "update", old.status);
        return { task: t, changed: true };
      }
      if (name === "list_task_records") {
        project(a.project_id);
        const all = this.db
          .tasks(a.project_id)
          .filter(
            (t) =>
              (a.item_id ? t.itemId === a.item_id : true) &&
              (a.status
                ? t.status === a.status
                : ["待开始", "已接单", "进行中", "待验收"].includes(t.status)),
          );
        const offset = a.cursor ? Number(a.cursor) : 0;
        if (!Number.isSafeInteger(offset) || offset < 0)
          return fail("invalid_input", "cursor 无效");
        const slice = all.slice(offset, offset + this.limits.listPageSize);
        return {
          tasks: slice.map(({ id, title, status, assignee, updatedAt }) => ({
            id,
            title,
            status,
            assignee,
            updatedAt,
          })),
          ...(offset + slice.length < all.length
            ? { next_cursor: String(offset + slice.length) }
            : {}),
        };
      }
      const t = task(a.task_id);
      const item = t.itemId ? this.db.item(t.itemId) : undefined;
      const related = item
        ? this.db.tasks(t.projectId).filter((x) => x.itemId === item.id)
        : [];
      // 没有任务或全部待开始 → 待开始；全部已验收或搁置 → 已完成；其余 → 进行中。
      const ended = (x: RecordTask) => ["已验收", "搁置"].includes(x.status);
      const status = related.every((x) => x.status === "待开始")
        ? "待开始"
        : related.every(ended)
          ? "已完成"
          : "进行中";
      return {
        task: t,
        item: item ? { ...item, status } : null,
        events: this.db.events(t.id),
        fixed_by: this.db.tasks(t.projectId).filter((x) => x.fixes === t.id),
      };
    });
  }
}
