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
  /** 规整后的全部远程地址；旧记录没有时按 key 一个。 */
  remotes: z.array(z.string()).optional(),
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
  features: z.array(z.string()).optional(),
  archived: z.boolean().optional(),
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
  imported: z.boolean().optional(),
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
  // takeover 只为读取旧库里的历史事件保留，不再产生。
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
      git_remotes: z.array(str).min(1).max(10),
      name: str.optional(),
    })
    .strict(),
  record_item: z
    .object({
      project_id: str,
      title: str,
      summary: z.string(),
      doc,
      features: z.array(str).optional(),
    })
    .strict(),
  update_item: z
    .object({
      item_id: str,
      title: str.optional(),
      summary: z.string().optional(),
      doc: doc.optional(),
      features: z.array(str).optional(),
      archived: z.boolean().optional(),
    })
    .strict(),
  import_records: z
    .object({
      project_id: str,
      plan: z
        .object({
          items: z.array(
            z
              .object({
                doc,
                title: str,
                summary: z.string(),
                features: z.array(str).optional(),
              })
              .strict(),
          ),
          tasks: z.array(
            z
              .object({
                doc,
                itemDoc: doc.optional(),
                title: str,
                summary: z.string(),
                type: str,
                phase: z.number().int().positive().optional(),
                feats: z.array(str).optional(),
                status: taskStatusSchema.exclude(["已完成"]),
                createdAt: z.string().optional(),
                metrics: z
                  .record(
                    z.string(),
                    z.union([z.string(), z.number().finite()]),
                  )
                  .optional(),
              })
              .strict(),
          ),
        })
        .strict(),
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
      summary: z.string().optional(),
      metrics: z
        .record(z.string(), z.union([z.string(), z.number().finite()]))
        .optional(),
      accepted_by: str.optional(),
      acceptance_note: str.optional(),
      doc: doc.optional(),
      branch: str.optional(),
      refs: z.array(str).optional(),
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
});
export const importRecordsResultSchema = z.object({
  items: z.object({
    created: z.number(),
    existing: z.number(),
    rows: z.array(
      z.object({
        doc: z.string(),
        id: z.string(),
        result: z.enum(["created", "existing"]),
      }),
    ),
  }),
  tasks: z.object({
    created: z.number(),
    existing: z.number(),
    rows: z.array(
      z.object({
        doc: z.string(),
        id: z.string(),
        result: z.enum(["created", "existing"]),
      }),
    ),
  }),
});
export const outputs = {
  import_records: importRecordsResultSchema,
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

export const taskRecordTreeTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  status: taskStatusSchema,
  phase: z.number().nullable(),
  feats: z.array(z.string()),
  assignee: actorSchema.nullable(),
  updatedAt: z.string(),
  imported: z.boolean(),
  quick: z.boolean(),
  refs: z.array(z.string()),
});
export const taskRecordTreeResponseSchema = z.object({
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      githubRepo: z.string().optional(),
      items: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          archived: z.boolean(),
          features: z.array(z.string()),
          coveredFeatures: z.array(z.string()),
          tasks: z.array(taskRecordTreeTaskSchema),
        }),
      ),
      tasks: z.array(taskRecordTreeTaskSchema),
    }),
  ),
});
export type TaskRecordTree = z.infer<typeof taskRecordTreeResponseSchema>;
export const taskRecordImportResponseSchema = importRecordsResultSchema.extend({
  projectId: z.string(),
  warnings: z.array(z.string()),
});
