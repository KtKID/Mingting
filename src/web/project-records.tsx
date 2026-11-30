import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { bootstrapSchema, type Bootstrap } from "../shared/protocol";
import { projectDirectoryChoiceSchema } from "../shared/project-records";
import {
  outputs,
  taskRecordTreeResponseSchema,
  taskRecordTreeTaskSchema,
  taskRecordImportResponseSchema,
} from "../shared/task-records";
import { PageNav } from "./page-nav";
import { readApi } from "./browser-api";
import "./project-records.css";

type TreeTask = z.infer<typeof taskRecordTreeTaskSchema>;
type Project = z.infer<typeof taskRecordTreeResponseSchema>["projects"][number];
const time = (v: string) =>
  new Date(v).toLocaleString("zh-CN", { hour12: false });

function TaskRow({ task, open }: { task: TreeTask; open: () => void }) {
  return (
    <button className="records-task" onClick={open}>
      <span className="records-task-title">
        {task.title}{" "}
        {task.imported && !task.quick && (
          <small className="records-tag">导入</small>
        )}
      </span>
      {task.summary && (
        <span className="records-task-summary">{task.summary}</span>
      )}
      {task.quick ? (
        task.refs.length > 0 && (
          <span className="records-task-meta">{task.refs.join(" · ")}</span>
        )
      ) : (
        <span className="records-task-meta">
          {task.status} · {task.phase ? `${task.phase} 期 · ` : ""}
          {task.feats.length ? `${task.feats.join("、")} · ` : ""}
          {task.assignee ?? "未分配"} · {time(task.updatedAt)}
        </span>
      )}
    </button>
  );
}
function TaskDetail({
  project,
  id,
  close,
}: {
  project: Project;
  id: string;
  close: () => void;
}) {
  const [detail, setDetail] =
    useState<z.infer<typeof outputs.get_task_record>>();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    const c = new AbortController();
    readApi(
      `/api/task-records/tasks/${encodeURIComponent(id)}`,
      outputs.get_task_record,
      { signal: c.signal },
    )
      .then(setDetail)
      .catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : "读取失败");
      });
    return () => c.abort();
  }, [id]);
  const task = detail?.task;
  const github =
    task?.doc && project.githubRepo
      ? `https://github.com/${project.githubRepo}/blob/${encodeURIComponent(task.branch || "HEAD")}/${task.doc.split("/").map(encodeURIComponent).join("/")}`
      : undefined;
  return (
    <dialog
      ref={dialog}
      className="records-detail"
      aria-label="任务详情"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="records-detail-head">
        <span className="eyebrow">TASK / 任务详情</span>
        <button
          className="records-close"
          aria-label="关闭任务详情"
          onClick={close}
        >
          ×
        </button>
      </div>
      {error ? (
        <p role="alert" className="records-error">
          {error}
        </p>
      ) : !detail || !task ? (
        <p>正在读取任务详情…</p>
      ) : (
        <>
          <h2>{task.title}</h2>
          <p className="records-detail-meta">
            {task.id} · {task.status} · {task.type} ·{" "}
            {task.assignee ?? "未分配"}
          </p>
          <section className="records-detail-section">
            <h3>摘要</h3>
            <p>{task.summary || "暂无摘要"}</p>
          </section>
          {task.doc && (
            <section className="records-detail-section">
              <h3>文档</h3>
              {github ? (
                <a href={github} target="_blank" rel="noreferrer">
                  {task.doc}
                </a>
              ) : (
                <span className="records-path">{task.doc}</span>
              )}
            </section>
          )}
          {task.refs.length > 0 && (
            <section className="records-detail-section">
              <h3>参考</h3>
              {task.refs.map((ref) => (
                <p key={ref}>{ref}</p>
              ))}
            </section>
          )}
          <section className="records-detail-section">
            <h3>事件时间线</h3>
            <ol className="records-timeline">
              {detail.events.map((event) => (
                <li key={event.seq}>
                  <time>{time(event.at)}</time>
                  <strong>
                    {event.actor} · {event.kind}
                  </strong>
                  <span>
                    {[event.from, event.to].filter(Boolean).join(" → ")}
                  </span>
                  {event.summary && <p>{event.summary}</p>}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </dialog>
  );
}
function ImportForm({
  csrf,
  project,
  busy,
  submit,
  cancel,
}: {
  csrf: string;
  project?: Project;
  busy: boolean;
  submit: (root: string) => void;
  cancel: () => void;
}) {
  const [root, setRoot] = useState("");
  const directoryId = useId();
  const [choosing, setChoosing] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function choose() {
    setChoosing(true);
    setError("");
    setMessage("");
    try {
      const result = await readApi(
        "/api/project-records/choose-directory",
        projectDirectoryChoiceSchema,
        { method: "POST", headers: { "x-csrf-token": csrf } },
      );
      if (result.status === "selected") setRoot(result.projectRoot);
      else setMessage("已取消选择文件夹");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法打开文件夹选择器");
    } finally {
      setChoosing(false);
    }
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    submit(root);
  }
  return (
    <form
      className="records-connect"
      aria-label={project ? `补扫 ${project.name}` : "添加项目"}
      onSubmit={onSubmit}
    >
      <label htmlFor={directoryId}>项目目录</label>
      <div className="records-directory">
        <input
          id={directoryId}
          required
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          placeholder="/你的项目目录"
        />
        <button
          type="button"
          className="records-secondary"
          disabled={busy || choosing}
          onClick={() => void choose()}
        >
          {choosing ? "选择中…" : "选择文件夹"}
        </button>
      </div>
      <button className="records-primary" disabled={busy || choosing}>
        {busy ? "扫描中…" : project ? "开始补扫" : "开始导入"}
      </button>
      <button
        type="button"
        className="records-secondary"
        onClick={cancel}
        disabled={busy}
      >
        取消
      </button>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="records-error">
          {error}
        </p>
      )}
      <p>选择项目所在的 Git 仓库，也可以直接填写目录。</p>
    </form>
  );
}
export function ProjectRecordsPage() {
  const [boot, setBoot] = useState<Bootstrap>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<"add" | Project>();
  const [selected, setSelected] = useState<{ project: Project; id: string }>();
  const [focus, setFocus] = useState("");
  async function load(signal?: AbortSignal) {
    const tree = await readApi(
      "/api/task-records/tree",
      taskRecordTreeResponseSchema,
      {
        signal,
      },
    );
    setProjects(tree.projects);
  }
  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      readApi("/api/bootstrap", bootstrapSchema, { signal: c.signal }),
      load(c.signal),
    ])
      .then(([b]) => setBoot(b))
      .catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : "读取失败");
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, []);
  async function submit(root: string) {
    if (!boot || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setWarnings([]);
    try {
      const receipt = await readApi(
        "/api/task-records/import",
        taskRecordImportResponseSchema,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": boot.csrf,
          },
          body: JSON.stringify({
            projectRoot: root,
            ...(form && form !== "add" ? { projectId: form.id } : {}),
          }),
        },
      );
      await load();
      setFocus(receipt.projectId);
      setForm(undefined);
      setNotice(
        `事项新增 ${receipt.items.created}，已有 ${receipt.items.existing}；任务新增 ${receipt.tasks.created}，已有 ${receipt.tasks.existing}`,
      );
      setWarnings(receipt.warnings);
    } catch (e) {
      setError(e instanceof Error ? e.message : "导入失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark">明</span> 明庭{" "}
          <span className="version">WORKSPACE</span>
        </a>
        <div className="connection">
          <span className={`connection-dot ${error ? "offline" : ""}`} />
          {error ? "连接待检查" : "本机工作空间"}
        </div>
      </header>
      <PageNav current="records" />
      <main className="records-workspace">
        <div className="records-heading">
          <h1>任务记录</h1>
          <button
            className="records-primary"
            disabled={!boot || busy}
            onClick={() => setForm(form === "add" ? undefined : "add")}
          >
            添加项目
          </button>
        </div>
        {form && boot && (
          <ImportForm
            key={form === "add" ? "add" : form.id}
            csrf={boot.csrf}
            project={form === "add" ? undefined : form}
            busy={busy}
            submit={(root) => void submit(root)}
            cancel={() => setForm(undefined)}
          />
        )}
        {error && (
          <p role="alert" className="records-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="records-notice">
            {notice}
          </p>
        )}
        {warnings.length > 0 && (
          <details className="records-import-warnings">
            <summary>查看 {warnings.length} 条导入提示</summary>
            <ul>
              {warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </details>
        )}
        {loading ? (
          <div className="records-empty">正在读取任务记录…</div>
        ) : !projects.some(
            (project) => project.id !== "P-misc" || project.tasks.length > 0,
          ) ? (
          <div className="records-empty">
            <h2>暂无任务记录</h2>
            <p>添加项目后查看任务进展。</p>
          </div>
        ) : (
          <div className="records-tree">
            {projects.map((project) => (
              <details
                key={project.id}
                open={focus === project.id ? true : undefined}
                className="records-project"
              >
                <summary>
                  <span>{project.name}</span>
                  <small>
                    {project.items.length} 个事项 ·{" "}
                    {project.tasks.length +
                      project.items.reduce(
                        (n, i) => n + i.tasks.length,
                        0,
                      )}{" "}
                    个任务
                  </small>
                </summary>
                <div className="records-project-body">
                  {project.id !== "P-misc" && (
                    <div className="records-project-actions">
                      <button
                        className="records-secondary"
                        disabled={!boot || busy}
                        aria-label={`补扫 ${project.name}`}
                        onClick={() => setForm(project)}
                      >
                        补扫
                      </button>
                    </div>
                  )}
                  {project.items.map((item) => (
                    <details
                      key={item.id}
                      open={!item.archived}
                      className="records-item"
                    >
                      <summary>
                        <span>{item.title}</span>
                        {item.archived && (
                          <small className="records-tag">已归档</small>
                        )}
                      </summary>
                      {item.features.length > 0 && (
                        <div className="records-features">
                          {item.features.map((feat) => (
                            <span key={feat}>
                              {feat} ·{" "}
                              {item.coveredFeatures.includes(feat)
                                ? "已覆盖"
                                : "未覆盖"}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="records-tasks">
                        {item.tasks.map((task) => (
                          <TaskRow
                            key={task.id}
                            task={task}
                            open={() => setSelected({ project, id: task.id })}
                          />
                        ))}
                      </div>
                    </details>
                  ))}
                  <div className="records-tasks">
                    {project.tasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        open={() => setSelected({ project, id: task.id })}
                      />
                    ))}
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      </main>
      {selected && (
        <TaskDetail
          key={selected.id}
          project={selected.project}
          id={selected.id}
          close={() => setSelected(undefined)}
        />
      )}
    </>
  );
}
