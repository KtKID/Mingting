import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { z } from "zod";
import { bootstrapSchema, type Bootstrap } from "../shared/protocol";
import { projectDirectoryChoiceSchema } from "../shared/project-records";
import {
  outputs,
  taskRecordImportResponseSchema,
  taskRecordTreeResponseSchema,
} from "../shared/task-records";
import { readApi } from "./browser-api";
import { PageNav } from "./page-nav";
import {
  PROGRESS_STEPS,
  buildGithubDocUrl,
  buildGlobalSearchIndex,
  eventKindLabel,
  filterProject,
  formatFullTime,
  formatShortDate,
  projectCounts,
  projectTabBadge,
  searchGlobalTasks,
  selectDefaultProjectId,
  stepIndex,
  type FilterBucket,
  type FilteredItem,
  type GlobalTaskEntry,
  type TaskStatus,
  type TreeProject,
  type TreeTask,
} from "./task-records-view";
import "./project-records.css";

function Stepper({
  status,
  large = false,
}: {
  status: TaskStatus;
  large?: boolean;
}) {
  const idx = stepIndex(status);
  if (idx < 0) {
    return (
      <span className={`records-step-shelved ${large ? "large" : ""}`}>
        已搁置
      </span>
    );
  }
  const tone =
    status === "待验收"
      ? "is-review"
      : status === "进行中" || status === "已接单"
        ? "is-doing"
        : status === "已验收" || status === "已完成"
          ? "is-done"
          : "is-todo";
  if (large) {
    return (
      <ol className={`records-stepper-large ${tone}`} aria-label="任务进度步骤">
        {PROGRESS_STEPS.map((label, i) => {
          const state =
            i < idx ? "step-passed" : i === idx ? "step-current" : "step-empty";
          return (
            <li key={label} className={state}>
              <span className="records-step-dot" />
              <span>{i === idx ? status : label}</span>
            </li>
          );
        })}
      </ol>
    );
  }
  return (
    <span className={`records-stepper ${tone}`}>
      <span className="records-step-track" aria-hidden="true">
        {PROGRESS_STEPS.map((label, i) => {
          const state =
            i < idx ? "step-passed" : i === idx ? "step-current" : "step-empty";
          return (
            <span key={label} className="records-step-node">
              <i className={`records-step-dot ${state}`} />
              {i < PROGRESS_STEPS.length - 1 && (
                <i
                  className={`records-step-line ${i < idx ? "step-passed" : ""}`}
                />
              )}
            </span>
          );
        })}
      </span>
      <span className="records-step-label">{status}</span>
    </span>
  );
}

function TaskRow({
  task,
  featFilter,
  open,
}: {
  task: TreeTask;
  featFilter: string | null;
  open: () => void;
}) {
  const matched =
    featFilter === null ? undefined : String(task.feats.includes(featFilter));
  const review = task.status === "待验收";
  const shelved = task.status === "搁置";
  return (
    <button
      type="button"
      className={`records-task-row ${review ? "is-review" : ""} ${shelved ? "is-shelved" : ""}`}
      data-feat-match={matched}
      onClick={open}
    >
      <span className="records-task-main">
        {task.phase !== null && (
          <small className="records-phase-pill">{task.phase} 期</small>
        )}
        <span className="records-task-title">{task.title}</span>
        {task.feats.length > 0 && (
          <span className="records-task-feats">
            {task.feats.map((feat) => (
              <em key={feat}>{feat}</em>
            ))}
          </span>
        )}
      </span>
      <span className="records-task-assignee">{task.assignee ?? ""}</span>
      <span className="records-task-step">
        <Stepper status={task.status} />
      </span>
      <span className="records-task-date">
        {formatShortDate(task.updatedAt)}
      </span>
    </button>
  );
}

function QuickTaskRow({ task, open }: { task: TreeTask; open: () => void }) {
  return (
    <button type="button" className="records-quick-row" onClick={open}>
      <span className="records-quick-head">
        <strong>{task.title}</strong>
        <time>{formatFullTime(task.updatedAt)}</time>
      </span>
      {task.summary && (
        <span className="records-quick-summary">{task.summary}</span>
      )}
      {task.refs.length > 0 && (
        <span className="records-quick-refs">
          {task.refs.map((ref) => (
            <em key={ref}>{ref}</em>
          ))}
        </span>
      )}
    </button>
  );
}

function ItemCard({
  entry,
  openTask,
}: {
  entry: FilteredItem;
  openTask: (id: string) => void;
}) {
  const { item, meta, visibleTasks, shelvedTasks, defaultOpen } = entry;
  const [expanded, setExpanded] = useState(defaultOpen);
  const [showShelved, setShowShelved] = useState(false);
  const [selectedFeat, setSelectedFeat] = useState<string | null>(null);

  useEffect(() => {
    setExpanded(defaultOpen);
  }, [defaultOpen]);

  const barBase = Math.max(meta.activeTotal || meta.total, 1);
  const pctDone = (meta.done / barBase) * 100;
  const pctReview = (meta.review / barBase) * 100;
  const pctDoing = (meta.doing / barBase) * 100;

  function toggleFeat(feat: string) {
    setSelectedFeat((prev) => (prev === feat ? null : feat));
    setExpanded(true);
  }

  return (
    <section
      className={`records-item-card ${item.archived ? "is-archived" : ""}`}
    >
      <div className="records-item-head">
        <button
          type="button"
          className="records-item-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="records-caret" aria-hidden="true">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="records-item-heading">
            <span className="records-item-title">{item.title}</span>
            <span className={`records-item-pill tone-${meta.badge.tone}`}>
              {meta.badge.text}
            </span>
            {item.archived && (
              <span className="records-item-pill tone-muted">已归档</span>
            )}
          </span>
          <span className="records-item-right">
            <span className="records-item-ratio">
              <strong>{meta.done}</strong>/{meta.activeTotal || meta.total}
            </span>
            <span className="records-mini-bar" aria-hidden="true">
              <i className="b-done" style={{ width: `${pctDone}%` }} />
              <i className="b-rev" style={{ width: `${pctReview}%` }} />
              <i className="b-do" style={{ width: `${pctDoing}%` }} />
            </span>
          </span>
        </button>
        {meta.feats.length > 0 && (
          <div className="records-feat-strip" aria-label="功能进度">
            {meta.feats.map((feat) => (
              <button
                type="button"
                key={feat.feat}
                className={`records-feat-chip state-${feat.state} ${selectedFeat === feat.feat ? "selected" : ""}`}
                aria-pressed={selectedFeat === feat.feat}
                aria-label={`${feat.feat} · ${feat.label}`}
                title={`${feat.feat} · ${feat.label}（点击高亮对应任务）`}
                onClick={() => toggleFeat(feat.feat)}
              >
                <i aria-hidden="true">{feat.icon}</i>
                {feat.feat}
              </button>
            ))}
          </div>
        )}
      </div>
      {expanded && (
        <div className="records-task-list">
          {visibleTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              featFilter={selectedFeat}
              open={() => openTask(task.id)}
            />
          ))}
          {shelvedTasks.length > 0 && (
            <>
              <button
                type="button"
                className="records-shelved-fold"
                aria-expanded={showShelved}
                onClick={() => setShowShelved((prev) => !prev)}
              >
                {showShelved
                  ? `收起 ${shelvedTasks.length} 条已搁置任务 ▾`
                  : `已收起 ${shelvedTasks.length} 条已搁置任务 ▸`}
              </button>
              {showShelved &&
                shelvedTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    featFilter={selectedFeat}
                    open={() => openTask(task.id)}
                  />
                ))}
            </>
          )}
          {visibleTasks.length === 0 && shelvedTasks.length === 0 && (
            <p className="records-item-empty">暂无任务记录</p>
          )}
        </div>
      )}
    </section>
  );
}

function TaskDetail({
  project,
  id,
  close,
}: {
  project: TreeProject;
  id: string;
  close: () => void;
}) {
  const [detail, setDetail] =
    useState<z.infer<typeof outputs.get_task_record>>();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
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
  const github = task
    ? buildGithubDocUrl(project.githubRepo, task.doc, task.branch)
    : undefined;
  const metricEntries = task ? Object.entries(task.metrics) : [];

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
          type="button"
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
            <span>{task.id}</span>
            <span>{task.type}</span>
            {task.phase !== null && <span>{task.phase} 期</span>}
            {task.assignee && <span>{task.assignee}</span>}
            {task.imported && !task.quick && (
              <span className="records-tag">历史导入</span>
            )}
          </p>
          {!task.quick && (
            <div className="records-detail-stepper">
              <Stepper status={task.status} large />
            </div>
          )}
          <section className="records-detail-section">
            <h3>摘要</h3>
            <p>{task.summary || "暂无摘要"}</p>
          </section>
          {metricEntries.length > 0 && (
            <section className="records-detail-section">
              <h3>产物指标</h3>
              <dl className="records-metrics">
                {metricEntries.map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {(task.acceptedBy || task.acceptanceNote) && (
            <section className="records-detail-section">
              <h3>验收结论</h3>
              <p>
                {task.acceptedBy ? `验收人：${task.acceptedBy}` : ""}
                {task.acceptedBy && task.acceptanceNote ? " · " : ""}
                {task.acceptanceNote ?? ""}
              </p>
            </section>
          )}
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
          {detail.fixed_by.length > 0 && (
            <section className="records-detail-section">
              <h3>关联修复任务</h3>
              <ul className="records-fixed-list">
                {detail.fixed_by.map((fix) => (
                  <li key={fix.id}>
                    <strong>{fix.title}</strong>
                    <span>{fix.status}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="records-detail-section">
            <h3>事件时间线</h3>
            <ol className="records-timeline">
              {detail.events.map((event) => (
                <li key={event.seq}>
                  <time>{formatFullTime(event.at)}</time>
                  <strong>
                    {event.actor} · {eventKindLabel(event.kind)}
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
  project?: TreeProject;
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
  const [projects, setProjects] = useState<TreeProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [bucket, setBucket] = useState<FilterBucket>("全部");
  const [query, setQuery] = useState("");
  const [hideShelved, setHideShelved] = useState(true);
  const [showShelvedDirect, setShowShelvedDirect] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<"add" | TreeProject>();
  const [selectedTask, setSelectedTask] = useState<{
    project: TreeProject;
    id: string;
  }>();
  const initialTaskApplied = useRef(false);

  async function load(signal?: AbortSignal, preferredId?: string) {
    const tree = await readApi(
      "/api/task-records/tree",
      taskRecordTreeResponseSchema,
      { signal },
    );
    setProjects(tree.projects);
    if (!initialTaskApplied.current) {
      initialTaskApplied.current = true;
      const taskParam = new URLSearchParams(window.location.search).get("task");
      if (taskParam) {
        const entry = buildGlobalSearchIndex(tree.projects).idMap.get(
          taskParam.trim().toLocaleLowerCase(),
        );
        if (entry) {
          setSelectedProjectId(entry.project.id);
          setSelectedTask({ project: entry.project, id: entry.task.id });
          return;
        }
      }
    }
    setSelectedProjectId((current) =>
      selectDefaultProjectId(tree.projects, preferredId ?? current),
    );
  }

  // 先建立本机会话 cookie 与 CSRF，再拉取任务树，避免冷启动竞态报错。
  useEffect(() => {
    const c = new AbortController();
    readApi("/api/bootstrap", bootstrapSchema, { signal: c.signal })
      .then(async (b) => {
        setBoot(b);
        await load(c.signal);
      })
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
      await load(undefined, receipt.projectId);
      setBucket("全部");
      setQuery("");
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

  function chooseProject(projectId: string) {
    setSelectedProjectId(projectId);
    setBucket("全部");
    setQuery("");
    setShowShelvedDirect(false);
    setForm(undefined);
  }

  const searchIndex = useMemo(
    () => buildGlobalSearchIndex(projects),
    [projects],
  );
  const trimmedQuery = query.trim();
  const globalSearch = useMemo(
    () =>
      trimmedQuery ? searchGlobalTasks(searchIndex, trimmedQuery) : undefined,
    [searchIndex, trimmedQuery],
  );

  function openGlobalEntry(entry: GlobalTaskEntry) {
    setSelectedProjectId(entry.project.id);
    setSelectedTask({ project: entry.project, id: entry.task.id });
  }

  const hasRecords = projects.some(
    (project) => project.id !== "P-misc" || project.tasks.length > 0,
  );
  const currentProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0];
  const isMisc = currentProject?.id === "P-misc";
  const counts = currentProject ? projectCounts(currentProject) : undefined;
  const view =
    currentProject && !isMisc && !globalSearch
      ? filterProject(currentProject, { bucket, query: "", hideShelved })
      : undefined;
  const progressBase = Math.max(counts?.activeTotal ?? 0, 1);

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
        <div className="records-head-bar">
          {hasRecords ? (
            <div
              className="records-project-tabs"
              role="tablist"
              aria-label="项目"
            >
              {projects.map((project) => {
                const badge = projectTabBadge(project);
                const active = project.id === currentProject?.id;
                return (
                  <button
                    key={project.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`records-project-tab ${active ? "active" : ""}`}
                    onClick={() => chooseProject(project.id)}
                  >
                    <span>{project.name}</span>
                    <small className={`records-tab-badge tone-${badge.tone}`}>
                      {badge.text}
                    </small>
                  </button>
                );
              })}
            </div>
          ) : (
            <h1 className="records-page-title">任务记录</h1>
          )}
          <div className="records-actions">
            {hasRecords && (
              <input
                type="search"
                className="records-search-input records-global-search"
                aria-label="全局搜索任务 ID、事项、feat 或关键词"
                placeholder="全局搜索任务 ID / 关键词…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  const target =
                    globalSearch?.exactMatch ??
                    (globalSearch?.matches.length === 1
                      ? globalSearch.matches[0]
                      : undefined);
                  if (e.key === "Enter" && target) {
                    e.preventDefault();
                    openGlobalEntry(target);
                  }
                }}
              />
            )}
            {hasRecords && currentProject && !isMisc && (
              <button
                type="button"
                className="records-secondary"
                disabled={!boot || busy}
                aria-label={`补扫 ${currentProject.name}`}
                onClick={() =>
                  setForm(
                    form && form !== "add" && form.id === currentProject.id
                      ? undefined
                      : currentProject,
                  )
                }
              >
                补扫
              </button>
            )}
            <button
              type="button"
              className="records-primary"
              disabled={!boot || busy}
              onClick={() => setForm(form === "add" ? undefined : "add")}
            >
              添加项目
            </button>
          </div>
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
        ) : !hasRecords || !currentProject ? (
          <div className="records-empty">
            <h2>暂无任务记录</h2>
            <p>添加项目后查看任务进展。</p>
          </div>
        ) : globalSearch ? (
          <section
            className="records-global-panel"
            aria-label="全局任务搜索结果"
          >
            <div className="records-overview">
              <div className="records-ov-top">
                <div className="records-ov-title">
                  <h1>全局搜索 “{trimmedQuery}”</h1>
                  <span>
                    跨全部项目 · 找到 {globalSearch.matches.length} 条任务
                  </span>
                </div>
                <button
                  type="button"
                  className="records-secondary"
                  onClick={() => setQuery("")}
                >
                  清空搜索
                </button>
              </div>
            </div>
            {globalSearch.matches.length === 0 ? (
              <div className="records-empty">
                <h2>未找到匹配任务</h2>
                <p>可尝试输入完整任务 ID、标题关键词、feat 编号或项目名。</p>
              </div>
            ) : (
              <div className="records-global-list">
                {globalSearch.matches.map((entry) => {
                  const isExact = entry === globalSearch.exactMatch;
                  return (
                    <button
                      key={entry.task.id}
                      type="button"
                      className={`records-global-row ${isExact ? "exact" : ""}`}
                      onClick={() => openGlobalEntry(entry)}
                    >
                      <span className="records-global-main">
                        <span className="records-global-title-row">
                          <strong>{entry.task.title}</strong>
                          {isExact && (
                            <span className="records-item-pill tone-done">
                              ID 精确匹配
                            </span>
                          )}
                          <span className="records-global-loc">
                            {entry.locationLabel}
                          </span>
                        </span>
                        <span className="records-global-meta">
                          <code>{entry.task.id}</code>
                          {entry.task.assignee && (
                            <span>{entry.task.assignee}</span>
                          )}
                        </span>
                      </span>
                      <span className="records-task-right">
                        <Stepper status={entry.task.status} />
                        <span className="records-task-date">
                          {formatShortDate(entry.task.updatedAt)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : isMisc ? (
          <section className="records-misc-panel" aria-label="杂项快记">
            <div className="records-overview">
              <div className="records-ov-top">
                <div className="records-ov-title">
                  <h1>杂项 · 快记</h1>
                  <span>{currentProject.tasks.length} 条记录，按时间倒序</span>
                </div>
              </div>
            </div>
            {currentProject.tasks.length === 0 ? (
              <div className="records-empty">
                <h2>暂无快记</h2>
                <p>零散任务完成后会自动记到这里。</p>
              </div>
            ) : (
              <div className="records-quick-list">
                {currentProject.tasks.map((task) => (
                  <QuickTaskRow
                    key={task.id}
                    task={task}
                    open={() =>
                      setSelectedTask({ project: currentProject, id: task.id })
                    }
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {counts && (
              <section className="records-overview" aria-label="项目进度概览">
                <div className="records-ov-top">
                  <div className="records-ov-title">
                    <h1>{currentProject.name}</h1>
                    <span>
                      {currentProject.items.length} 个事项 · {counts.total}{" "}
                      个任务
                    </span>
                  </div>
                  <div className="records-ov-progress">
                    <span className="records-ov-num">
                      <strong>{counts.done}</strong> / {counts.activeTotal}{" "}
                      活跃任务已验收
                    </span>
                    <span className="records-big-bar" aria-hidden="true">
                      <i
                        className="b-done"
                        style={{
                          width: `${(counts.done / progressBase) * 100}%`,
                        }}
                      />
                      <i
                        className="b-rev"
                        style={{
                          width: `${(counts.review / progressBase) * 100}%`,
                        }}
                      />
                      <i
                        className="b-do"
                        style={{
                          width: `${(counts.doing / progressBase) * 100}%`,
                        }}
                      />
                    </span>
                  </div>
                </div>
                <div className="records-funnel-row">
                  <div
                    className="records-funnel"
                    role="group"
                    aria-label="按步骤筛选"
                  >
                    <button
                      type="button"
                      className={`records-step-chip ${bucket === "全部" ? "active" : ""}`}
                      aria-pressed={bucket === "全部"}
                      onClick={() => setBucket("全部")}
                    >
                      全部 <b>{counts.total}</b>
                    </button>
                    <span className="records-funnel-sep" aria-hidden="true" />
                    {(
                      [
                        ["待开始", "todo", counts.todo],
                        ["进行中", "doing", counts.doing],
                        ["待验收", "review", counts.review],
                        ["已验收", "done", counts.done],
                      ] as const
                    ).map(([label, tone, count], index) => (
                      <span key={label} className="records-funnel-step">
                        {index > 0 && (
                          <span
                            className="records-funnel-arrow"
                            aria-hidden="true"
                          >
                            →
                          </span>
                        )}
                        <button
                          type="button"
                          className={`records-step-chip ${bucket === label ? "active" : ""} ${tone === "review" && count > 0 ? "has-review" : ""}`}
                          aria-pressed={bucket === label}
                          onClick={() => setBucket(label)}
                        >
                          <i
                            className={`records-dot ${tone}`}
                            aria-hidden="true"
                          />
                          {label} <b>{count}</b>
                        </button>
                      </span>
                    ))}
                    <span className="records-funnel-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className={`records-step-chip ${bucket === "已搁置" ? "active" : ""}`}
                      aria-pressed={bucket === "已搁置"}
                      onClick={() => setBucket("已搁置")}
                    >
                      已搁置 <b>{counts.shelved}</b>
                    </button>
                  </div>
                  <div className="records-filter-right">
                    <label className="records-shelved-toggle">
                      <input
                        type="checkbox"
                        checked={hideShelved}
                        onChange={(e) => setHideShelved(e.target.checked)}
                      />
                      收起已搁置
                    </label>
                  </div>
                </div>
              </section>
            )}

            {view && !view.hasAnyMatch ? (
              <div className="records-empty">
                <h2>
                  {currentProject.items.length === 0 &&
                  currentProject.tasks.length === 0
                    ? "该项目暂无任务记录"
                    : "当前筛选下暂无记录"}
                </h2>
                <p>
                  {currentProject.items.length === 0 &&
                  currentProject.tasks.length === 0
                    ? "通过补扫或 Agent 登记后即可在此查看进度。"
                    : "切换顶部步骤或清空关键词以查看其他任务。"}
                </p>
              </div>
            ) : (
              view && (
                <div className="records-items">
                  {view.items.map((entry) => (
                    <ItemCard
                      key={entry.item.id}
                      entry={entry}
                      openTask={(id) =>
                        setSelectedTask({ project: currentProject, id })
                      }
                    />
                  ))}
                  {(view.directTasks.length > 0 ||
                    view.shelvedDirectTasks.length > 0) && (
                    <section
                      className="records-item-card"
                      aria-label="零散任务"
                    >
                      <div className="records-item-head">
                        <div className="records-direct-head">
                          <span className="records-item-title">零散任务</span>
                          <span className="records-item-pill tone-muted">
                            {view.directTasks.length +
                              view.shelvedDirectTasks.length}{" "}
                            条直属项目
                          </span>
                        </div>
                      </div>
                      <div className="records-task-list">
                        {view.directTasks.map((task) =>
                          task.quick ? (
                            <QuickTaskRow
                              key={task.id}
                              task={task}
                              open={() =>
                                setSelectedTask({
                                  project: currentProject,
                                  id: task.id,
                                })
                              }
                            />
                          ) : (
                            <TaskRow
                              key={task.id}
                              task={task}
                              featFilter={null}
                              open={() =>
                                setSelectedTask({
                                  project: currentProject,
                                  id: task.id,
                                })
                              }
                            />
                          ),
                        )}
                        {view.shelvedDirectTasks.length > 0 && (
                          <>
                            <button
                              type="button"
                              className="records-shelved-fold"
                              aria-expanded={showShelvedDirect}
                              onClick={() =>
                                setShowShelvedDirect((prev) => !prev)
                              }
                            >
                              {showShelvedDirect
                                ? `收起 ${view.shelvedDirectTasks.length} 条已搁置任务 ▾`
                                : `已收起 ${view.shelvedDirectTasks.length} 条已搁置任务 ▸`}
                            </button>
                            {showShelvedDirect &&
                              view.shelvedDirectTasks.map((task) => (
                                <TaskRow
                                  key={task.id}
                                  task={task}
                                  featFilter={null}
                                  open={() =>
                                    setSelectedTask({
                                      project: currentProject,
                                      id: task.id,
                                    })
                                  }
                                />
                              ))}
                          </>
                        )}
                      </div>
                    </section>
                  )}
                  {view.archivedItems.map((entry) => (
                    <ItemCard
                      key={entry.item.id}
                      entry={entry}
                      openTask={(id) =>
                        setSelectedTask({ project: currentProject, id })
                      }
                    />
                  ))}
                  <p className="records-legend">
                    <span>
                      步骤轨：○ 待开始 → ● 进行中 → ◉ 待验收 → ● 已验收 ·
                      Feat：✓ 已验收 / ◐ 待验收 / ▸ 进行中 / ○ 未开始
                    </span>
                    <span>点击任意任务行查看完整摘要、指标与事件时间线</span>
                  </p>
                </div>
              )
            )}
          </>
        )}
      </main>
      {selectedTask && (
        <TaskDetail
          key={selectedTask.id}
          project={selectedTask.project}
          id={selectedTask.id}
          close={() => setSelectedTask(undefined)}
        />
      )}
    </>
  );
}
