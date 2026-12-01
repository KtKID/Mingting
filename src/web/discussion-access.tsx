import { useEffect, useState } from "react";
import { z } from "zod";
import {
  discussionAccessApplicationsSchema,
  type DiscussionAccessApplication,
  type DiscussionAccessDecision,
} from "../shared/discussion-access";
import { readApi } from "./browser-api";

const api = "/api/discussion-access";
const writeReceiptSchema = z.strictObject({ ok: z.literal(true) });
const formatTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
  hour12: false,
});
const reportError = (failure: unknown) =>
  failure instanceof Error ? failure.message : "操作失败，请重试";
const statusLabels = {
  pending: "待审批",
  rejected: "已拒绝",
  revoked: "已撤销",
  approved: "已通过，待领取",
};

export function DiscussionAccessPanel({ csrf }: { csrf: string }) {
  const [applications, setApplications] =
    useState<DiscussionAccessApplication[]>();
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    readApi(`${api}/applications`, discussionAccessApplicationsSchema, {
      signal,
    })
      .then((items) => {
        if (!signal.aborted) setApplications(items);
      })
      .catch((failure: unknown) => {
        if (!signal.aborted) setError(reportError(failure));
      });
    return () => controller.abort();
  }, [csrf, revision]);

  function refresh() {
    setError("");
    setRevision((value) => value + 1);
  }

  async function change(
    applicationId: string,
    action: DiscussionAccessDecision | "revoke",
  ) {
    setPending(true);
    setError("");
    try {
      const revoke = action === "revoke";
      await readApi(
        `${api}/applications/${applicationId}/${revoke ? "revoke" : "decision"}`,
        writeReceiptSchema,
        {
          method: "POST",
          headers: { "x-csrf-token": csrf, "content-type": "application/json" },
          body: revoke ? "{}" : JSON.stringify({ decision: action }),
        },
      );
      refresh();
    } catch (failure: unknown) {
      setError(reportError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="discussion-thread discussion-access"
      aria-label="接入申请"
    >
      <header className="discussion-thread-heading">
        <h2>接入申请</h2>
        <button type="button" onClick={refresh}>
          刷新申请
        </button>
      </header>
      {error && (
        <p className="discussion-status" role="alert">
          {error}
        </p>
      )}
      {!applications && !error && (
        <p className="discussion-status" role="status">
          正在读取申请…
        </p>
      )}
      {applications?.length === 0 && (
        <p className="discussion-status">暂无接入申请</p>
      )}
      {applications && applications.length > 0 && (
        <ul className="discussion-messages" aria-label="接入申请记录">
          {applications.map(
            ({ applicationId, name, appliedAt, status, claimedAt }) => (
              <li className="discussion-application" key={applicationId}>
                <div>
                  <strong>{name}</strong>
                  <code
                    className="discussion-application-id"
                    aria-label={`申请编号 ${applicationId}`}
                  >
                    {applicationId}
                  </code>
                </div>
                <time dateTime={appliedAt}>
                  {formatTime.format(new Date(appliedAt))}
                </time>
                <span>
                  {status === "approved" && claimedAt
                    ? "已发放"
                    : statusLabels[status]}
                </span>
                <div className="discussion-actions">
                  {status === "pending" && (
                    <>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void change(applicationId, "approve")}
                      >
                        通过
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void change(applicationId, "reject")}
                      >
                        拒绝
                      </button>
                    </>
                  )}
                  {status === "approved" && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void change(applicationId, "revoke")}
                    >
                      撤销令牌
                    </button>
                  )}
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
