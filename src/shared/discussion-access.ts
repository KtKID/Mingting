import { z } from "zod";

export const discussionAccessSecretSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const discussionApplicationIdSchema = z.uuid();
const applicantNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((name) => !/[\p{Cc}]/u.test(name), "姓名含有控制字符");

export const discussionAccessApplySchema = z.strictObject({
  name: applicantNameSchema,
  requestKey: discussionAccessSecretSchema,
});

export const discussionAccessClaimSchema = z.strictObject({
  applicationId: discussionApplicationIdSchema,
  requestKey: discussionAccessSecretSchema,
});

const applicationReceipt = z.strictObject({
  applicationId: discussionApplicationIdSchema,
});

export const discussionAccessReceiptSchema = applicationReceipt.extend({
  status: z.enum(["pending", "approved", "rejected", "revoked"]),
});

export const discussionAccessClaimReceiptSchema = z.union([
  applicationReceipt.extend({
    status: z.literal("approved"),
    token: discussionAccessSecretSchema,
  }),
  applicationReceipt.extend({
    status: z.enum(["pending", "rejected", "revoked"]),
  }),
]);

export const discussionAccessDecisionSchema = z.strictObject({
  decision: z.enum(["approve", "reject"]),
});

export const discussionAccessApplicationSchema =
  discussionAccessReceiptSchema.extend({
    name: applicantNameSchema,
    appliedAt: z.iso.datetime(),
    claimedAt: z.iso.datetime().nullable(),
  });

export const discussionAccessApplicationsSchema = z.array(
  discussionAccessApplicationSchema,
);
export type DiscussionAccessApply = z.infer<typeof discussionAccessApplySchema>;
export type DiscussionAccessClaim = z.infer<typeof discussionAccessClaimSchema>;
export type DiscussionAccessDecision = z.infer<
  typeof discussionAccessDecisionSchema
>["decision"];
export type DiscussionAccessApplication = z.infer<
  typeof discussionAccessApplicationSchema
>;
