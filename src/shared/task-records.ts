import { z } from "zod";

export const taskStatusSchema = z.enum([
  "待开始",
  "已接单",
  "进行中",
  "待验收",
  "已验收",
  "搁置",
  "已完成",
]);
export const actorSchema = z.string().regex(/^[\w.-]+@[\w.-]+(#[\w.-]+)?$/);
export const projectSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  createdAt: z.string(),
});
export const itemSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  summary: z.string(),
  doc: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const taskSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  itemId: z.string().nullable(),
  title: z.string(),
  type: z.string(),
  phase: z.number().int().positive().nullable(),
  feats: z.array(z.string()),
  fixes: z.string().nullable(),
  doc: z.string().nullable(),
  branch: z.string().nullable(),
  quick: z.boolean(),
  refs: z.array(z.string()),
  summary: z.string(),
  status: taskStatusSchema,
  assignee: actorSchema.nullable(),
  metrics: z.record(z.string(), z.string()),
  acceptedBy: z.string().nullable(),
  acceptanceNote: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const eventSchema = z.object({
  seq: z.number().int().positive(),
  at: z.string(),
  actor: actorSchema,
  kind: z.enum(["create", "status", "update", "takeover"]),
  from: taskStatusSchema.nullable(),
  to: taskStatusSchema.nullable(),
  summary: z.string().optional(),
  metrics: z.record(z.string(), z.string()).optional(),
  assignee: actorSchema.nullable().optional(),
  acceptedBy: z.string().nullable().optional(),
  acceptanceNote: z.string().nullable().optional(),
  refs: z.array(z.string()).optional(),
});
export type Project = z.infer<typeof projectSchema>;
export type Item = z.infer<typeof itemSchema>;
export type RecordTask = z.infer<typeof taskSchema>;
export type RecordEvent = z.infer<typeof eventSchema>;
const str = z.string().min(1);
const doc = str.refine(
  (v) => !v.startsWith("/") && !v.split(/[\\/]/).includes(".."),
  "需要项目内相对路径",
);
export const inputs = {
  resolve_project: z
    .object({
      git_remote: str.optional(),
      local_root: str.optional(),
      name: str.optional(),
    })
    .strict(),
  record_item: z
    .object({ project_id: str, title: str, summary: z.string(), doc })
    .strict(),
  update_item: z
    .object({
      item_id: str,
      title: str.optional(),
      summary: z.string().optional(),
      doc: doc.optional(),
    })
    .strict(),
  record_task: z
    .object({
      project_id: str,
      item_id: str.optional(),
      title: str,
      type: str,
      phase: z.number().int().positive().optional(),
      feats: z.array(str).optional(),
      fixes: str.optional(),
      doc,
      branch: str.optional(),
      summary: z.string(),
      assignee: actorSchema.optional(),
      actor: actorSchema,
    })
    .strict(),
  update_task_record: z
    .object({
      task_id: str,
      actor: actorSchema,
      to: taskStatusSchema.optional(),
      takeover: z.boolean().optional(),
      summary: z.string().optional(),
      metrics: z
        .record(z.string(), z.union([z.string(), z.number().finite()]))
        .optional(),
      accepted_by: str.optional(),
      acceptance_note: str.optional(),
      doc: doc.optional(),
      branch: str.optional(),
    })
    .strict(),
  list_task_records: z
    .object({
      project_id: str,
      item_id: str.optional(),
      status: taskStatusSchema.optional(),
      cursor: str.optional(),
    })
    .strict(),
  get_task_record: z.object({ task_id: str }).strict(),
  quick_record: z
    .object({
      project_id: str.optional(),
      title: str,
      summary: z.string(),
      type: str.optional(),
      refs: z.array(str).optional(),
      request_id: str,
      actor: actorSchema,
    })
    .strict(),
};
export const errorSchema = z.object({
  code: z.enum([
    "invalid_input",
    "limit_exceeded",
    "not_found",
    "conflict",
    "immutable",
  ]),
  message: z.string(),
  field: z.string().optional(),
  max: z.number().optional(),
  current: z.unknown().optional(),
});
export const outputs = {
  resolve_project: z.object({
    project: projectSchema,
    limits: z.record(z.string(), z.number()),
    created: z.boolean(),
  }),
  record_item: z.object({ item: itemSchema, changed: z.boolean() }),
  update_item: z.object({ item: itemSchema, changed: z.boolean() }),
  record_task: z.object({ task: taskSchema, changed: z.boolean() }),
  update_task_record: z.object({ task: taskSchema, changed: z.boolean() }),
  quick_record: z.object({ task: taskSchema, changed: z.boolean() }),
  list_task_records: z.object({
    tasks: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: taskStatusSchema,
        assignee: actorSchema.nullable(),
        updatedAt: z.string(),
      }),
    ),
    next_cursor: z.string().optional(),
  }),
  get_task_record: z.object({
    task: taskSchema,
    item: itemSchema
      .extend({ status: z.enum(["待开始", "进行中", "已完成"]) })
      .nullable(),
    events: z.array(eventSchema),
    fixed_by: z.array(taskSchema),
  }),
};
