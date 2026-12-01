import { createHash, createHmac, randomUUID } from "node:crypto";
import type {
  DiscussionAccessApply,
  DiscussionAccessClaim,
  DiscussionAccessDecision,
} from "../../shared/discussion-access.js";
import type { Store } from "../storage/store.js";
import { AppError } from "../tasks/app-error.js";

const pendingApplicationLimit = 100;

export function discussionSecretDigest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function createDiscussionAccess(store: Store) {
  function transition(
    applicationId: string,
    expected: "pending" | "approved",
    status: "approved" | "rejected" | "revoked",
  ) {
    store.transaction(() => {
      const existing = store.discussionApplicationStatus(applicationId);
      if (!existing) throw new AppError(404, "接入申请不存在");
      if (existing === status) return;
      if (existing !== expected)
        throw new AppError(409, "当前申请无法执行此操作");
      store.setDiscussionApplicationStatus(applicationId, status);
    }, false);
  }

  return {
    apply({ name, requestKey }: DiscussionAccessApply) {
      const requestKeyDigest = discussionSecretDigest(requestKey);
      return store.transaction(() => {
        const existing = store.discussionApplicationByKey(requestKeyDigest);
        if (existing) {
          if (existing.name !== name)
            throw new AppError(409, "该领取密钥已绑定其他申请姓名");
          const { applicationId, status } = existing;
          return { created: false, receipt: { applicationId, status } };
        }
        if (
          store.pendingDiscussionApplicationCount() >= pendingApplicationLimit
        )
          throw new AppError(429, "待审批的接入申请已满，请稍后重试");
        const applicationId = randomUUID();
        store.insertDiscussionApplication(
          applicationId,
          name,
          requestKeyDigest,
        );
        return {
          created: true,
          receipt: { applicationId, status: "pending" as const },
        };
      }, false);
    },

    claim({ applicationId, requestKey }: DiscussionAccessClaim) {
      const requestKeyDigest = discussionSecretDigest(requestKey);
      return store.transaction(() => {
        const application = store.discussionApplicationByKey(requestKeyDigest);
        if (!application || application.applicationId !== applicationId)
          throw new AppError(404, "接入申请不存在或领取密钥无效");
        const { status, claimedAt } = application;
        if (status !== "approved") return { applicationId, status };

        // 回执丢失时可凭原密钥重取。源密钥和令牌明文留在申请端。
        const token = createHmac("sha256", Buffer.from(requestKey, "hex"))
          .update("mingting/discussion-access/v2:")
          .update(applicationId)
          .digest("hex");
        if (claimedAt === null)
          store.claimDiscussionApplication(
            applicationId,
            discussionSecretDigest(token),
          );
        return { applicationId, status, token };
      }, false);
    },

    credentialStatus(tokenDigest: string) {
      return store.discussionCredentialStatus(tokenDigest);
    },

    applications() {
      return store.discussionApplications();
    },

    decide(applicationId: string, decision: DiscussionAccessDecision) {
      transition(
        applicationId,
        "pending",
        decision === "approve" ? "approved" : "rejected",
      );
    },

    revoke(applicationId: string) {
      transition(applicationId, "approved", "revoked");
    },
  };
}
