import {
  projectSchema,
  itemSchema,
  taskSchema,
  eventSchema,
  type Project,
  type Item,
  type RecordTask,
  type RecordEvent,
} from "../../shared/task-records.js";
import type { Store } from "./store.js";
import type { DatabaseSync } from "node:sqlite";

/** 记录表与既有 Store 共享连接和事务。 */
export class TaskRecordsStore {
  constructor(
    private db: DatabaseSync,
    private store: Store,
  ) {}
  transaction<T>(fn: () => T) {
    return this.store.transaction(fn, false);
  }
  private parse<T>(
    row: unknown,
    schema: { parse: (v: unknown) => T },
  ): T | undefined {
    return row
      ? schema.parse(JSON.parse((row as { data: string }).data))
      : undefined;
  }
  project(id: string) {
    return this.parse(
      this.db.prepare("SELECT data FROM record_projects WHERE id=?").get(id),
      projectSchema,
    );
  }
  projectByKey(key: string) {
    return this.parse(
      this.db.prepare("SELECT data FROM record_projects WHERE key=?").get(key),
      projectSchema,
    );
  }
  putProject(p: Project) {
    this.db
      .prepare("INSERT INTO record_projects VALUES (?,?,?)")
      .run(p.id, p.key, JSON.stringify(p));
  }
  projects() {
    return this.db
      .prepare("SELECT data FROM record_projects ORDER BY id")
      .all()
      .map((r) => projectSchema.parse(JSON.parse(String(r.data))));
  }
  items(project: string) {
    return this.db
      .prepare("SELECT data FROM record_items WHERE project_id=? ORDER BY id")
      .all(project)
      .map((r) => itemSchema.parse(JSON.parse(String(r.data))));
  }
  item(id: string) {
    return this.parse(
      this.db.prepare("SELECT data FROM record_items WHERE id=?").get(id),
      itemSchema,
    );
  }
  itemByDoc(project: string, doc: string) {
    return this.parse(
      this.db
        .prepare("SELECT data FROM record_items WHERE project_id=? AND doc=?")
        .get(project, doc),
      itemSchema,
    );
  }
  putItem(i: Item) {
    this.db
      .prepare(
        "INSERT INTO record_items VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,data=excluded.data",
      )
      .run(i.id, i.projectId, i.doc, JSON.stringify(i));
  }
  task(id: string) {
    return this.parse(
      this.db.prepare("SELECT data FROM record_tasks WHERE id=?").get(id),
      taskSchema,
    );
  }
  taskByDoc(project: string, doc: string) {
    return this.parse(
      this.db
        .prepare("SELECT data FROM record_tasks WHERE project_id=? AND doc=?")
        .get(project, doc),
      taskSchema,
    );
  }
  taskByRequest(request: string) {
    return this.parse(
      this.db
        .prepare("SELECT data FROM record_tasks WHERE request_id=?")
        .get(request),
      taskSchema,
    );
  }
  tasks(project: string) {
    return this.db
      .prepare(
        "SELECT data FROM record_tasks WHERE project_id=? ORDER BY updated_at DESC, id DESC",
      )
      .all(project)
      .map((r) => taskSchema.parse(JSON.parse(String(r.data))));
  }
  putTask(t: RecordTask, request?: string) {
    this.db
      .prepare(
        "INSERT INTO record_tasks VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,updated_at=excluded.updated_at,data=excluded.data",
      )
      .run(
        t.id,
        t.projectId,
        t.itemId,
        t.doc,
        request ?? null,
        t.updatedAt,
        JSON.stringify(t),
      );
  }
  events(id: string) {
    return this.db
      .prepare("SELECT data FROM record_events WHERE task_id=? ORDER BY seq")
      .all(id)
      .map((r) => eventSchema.parse(JSON.parse(String(r.data))));
  }
  addEvent(id: string, e: RecordEvent) {
    this.db
      .prepare("INSERT INTO record_events VALUES (?,?,?)")
      .run(id, e.seq, JSON.stringify(e));
  }
}
