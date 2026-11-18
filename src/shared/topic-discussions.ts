import { z } from "zod";

export const discussionGroupIdSchema = z.uuid();
const titleSchema = z.string().trim().min(1);
const authorNameSchema = z.string().trim().min(1);
const contentSchema = z
  .string()
  .refine((content) => content.trim().length > 0, "发言内容不能为空");
const seqSchema = z.int().positive();
const createdAtSchema = z.iso.datetime();

export const createDiscussionInputSchema = z.strictObject({
  title: titleSchema,
});
export const discussionGroupRefSchema = z.strictObject({
  groupId: discussionGroupIdSchema,
});
export const postDiscussionInputSchema = discussionGroupRefSchema.extend({
  authorName: authorNameSchema,
  content: contentSchema,
});
export const discussionPostReceiptSchema = discussionGroupRefSchema.extend({
  seq: seqSchema,
});

const offsetSchema = z.int().nonnegative();
export const discussionHistoryInputSchema = discussionGroupRefSchema
  .extend({ from: offsetSchema.optional(), to: offsetSchema.optional() })
  .refine(
    ({ from, to }) => (from === undefined) === (to === undefined),
    "from 和 to 必须同时提供",
  )
  .refine(
    ({ from, to }) => from === undefined || to === undefined || from <= to,
    { path: ["to"], message: "to 必须大于或等于 from" },
  );

export const discussionGroupSchema = discussionGroupRefSchema.extend({
  title: titleSchema,
  createdAt: createdAtSchema,
});
export const discussionMessageSchema = z.strictObject({
  seq: seqSchema,
  authorName: authorNameSchema,
  content: contentSchema,
  createdAt: createdAtSchema,
});
const messagesSchema = z.array(discussionMessageSchema);
export const discussionHistorySchema = discussionGroupRefSchema.extend({
  messages: messagesSchema,
});
export const discussionDetailSchema = discussionGroupSchema.extend({
  messages: messagesSchema,
});
export const discussionListSchema = z.array(discussionGroupSchema);

export type DiscussionGroup = z.infer<typeof discussionGroupSchema>;
export type DiscussionDetail = z.infer<typeof discussionDetailSchema>;
export type CreateDiscussionInput = z.infer<typeof createDiscussionInputSchema>;
export type PostDiscussionInput = z.infer<typeof postDiscussionInputSchema>;
export type DiscussionHistoryInput = z.infer<
  typeof discussionHistoryInputSchema
>;
