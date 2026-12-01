import { useEffect, useState } from "react";
import {
  discussionDetailSchema,
  discussionListSchema,
  type DiscussionDetail,
  type DiscussionGroup,
} from "../shared/topic-discussions";
import { bootstrapSchema } from "../shared/protocol";
import { readApi } from "./browser-api";
import { DiscussionAccessPanel } from "./discussion-access";
import { PageNav } from "./page-nav";
import "./topic-discussions.css";

const displayTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
  hour12: false,
});

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "读取失败，请重试";
}

function DiscussionThread({
  group,
  revision,
}: {
  group: DiscussionGroup;
  revision: number;
}) {
  const [detail, setDetail] = useState<DiscussionDetail>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    readApi(`/api/discussions/${group.groupId}`, discussionDetailSchema, {
      signal,
    })
      .then((result) => {
        if (!signal.aborted) setDetail(result);
      })
      .catch((failure: unknown) => {
        if (!signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [group.groupId, revision]);

  return (
    <section className="discussion-thread" aria-label="讨论详情">
      <header className="discussion-thread-heading">
        <h2>{group.title}</h2>
        {detail && <span>{detail.messages.length} 条发言</span>}
      </header>
      {error && (
        <p role="alert" className="discussion-status">
          {error}
        </p>
      )}
      {!detail && !error && (
        <p role="status" className="discussion-status">
          正在读取发言…
        </p>
      )}
      {detail?.messages.length === 0 && (
        <p className="discussion-status">暂无发言</p>
      )}
      {detail && detail.messages.length > 0 && (
        <ol className="discussion-messages" aria-label="发言记录">
          {detail.messages.map(({ seq, authorName, content, createdAt }) => (
            <li key={seq}>
              <div className="discussion-message-meta">
                <strong>{authorName}</strong>
                <time dateTime={createdAt}>
                  {displayTime.format(new Date(createdAt))}
                </time>
              </div>
              <p>{content}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function TopicDiscussionsPage() {
  const [index, setIndex] = useState<{
    groups: DiscussionGroup[];
    revision: number;
    csrf: string;
  }>();
  const [showAccess, setShowAccess] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const selected = index?.groups.find((group) => group.groupId === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    readApi("/api/bootstrap", bootstrapSchema, { signal })
      .then(async ({ csrf }) => {
        const groups = await readApi("/api/discussions", discussionListSchema, {
          signal,
        });
        if (!signal.aborted) setIndex({ groups, revision, csrf });
      })
      .catch((failure: unknown) => {
        if (!signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [revision]);

  return (
    <>
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark">明</span> 明庭
        </a>
      </header>
      <PageNav current="discussions" />
      <main className="discussion-workspace">
        <div className="discussion-heading">
          <h1>话题讨论</h1>
          <div className="discussion-actions">
            <button
              type="button"
              aria-expanded={showAccess}
              disabled={!index}
              onClick={() => setShowAccess((value) => !value)}
            >
              接入申请
            </button>
            <button
              type="button"
              onClick={() => setRevision((value) => value + 1)}
            >
              刷新讨论
            </button>
          </div>
        </div>
        {showAccess && index && <DiscussionAccessPanel csrf={index.csrf} />}
        {error && (
          <p role="alert" className="discussion-status">
            {error}
          </p>
        )}
        {!index && !error && (
          <p role="status" className="discussion-status">
            正在读取讨论组…
          </p>
        )}
        {index?.groups.length === 0 && (
          <p className="discussion-status">暂无讨论组</p>
        )}
        {index && index.groups.length > 0 && (
          <div className="discussion-layout">
            <section className="discussion-groups" aria-label="讨论组">
              <h2>讨论组</h2>
              <ul>
                {index.groups.map((group) => (
                  <li key={group.groupId}>
                    <button
                      type="button"
                      aria-pressed={group.groupId === selectedId}
                      onClick={() => setSelectedId(group.groupId)}
                    >
                      {group.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {selected ? (
              <DiscussionThread
                key={selected.groupId}
                group={selected}
                revision={index.revision}
              />
            ) : (
              <p className="discussion-thread discussion-status">
                选择一个讨论组查看发言。
              </p>
            )}
          </div>
        )}
      </main>
    </>
  );
}
