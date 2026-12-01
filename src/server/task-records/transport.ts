import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { inputs, outputs, errorSchema } from "../../shared/task-records.js";
import { RecordError, type TaskRecordsService } from "./service.js";

/** 工具描述是 agent 理解语义的唯一来源，规则改动时同步更新。 */
const descriptions: Record<keyof typeof inputs, string> = {
  resolve_project:
    "按仓库全部远程地址识别项目，返回 project 和字段上限 limits。git_remotes 传 `git config --get-regexp '^remote\\..*\\.url$'` 读到的原始地址；任一地址已登记就是同一项目，新地址并入该项目；地址分属不同项目时返回 conflict。没有 remote 的仓库不能登记。",
  record_item:
    "登记事项（一份 spec）。同一项目同一 doc 已登记时返回已有事项，changed 为 false。doc 是项目内相对路径，features 是 spec 中的功能编号。",
  update_item:
    "更新事项的标题、摘要、doc、features 或归档开关。值没有变化时 changed 为 false。",
  record_task:
    "登记任务（一份任务文档）。同一项目同一 doc 已登记时返回已有任务。带 assignee 直接为进行中，否则为待开始。修复已验收任务时 type 填「修复」、fixes 填原任务 ID。挂到已归档事项会取消归档。",
  update_task_record:
    "推进任务状态，或更新摘要、metrics、doc、branch。状态顺序：待开始→已接单→进行中→待验收→已验收；未完成可改为搁置，已接单或进行中可退回待开始，待验收可回到进行中。推进到已接单、进行中或待验收时，执行者改为 actor；改为已验收必须带 accepted_by 和 acceptance_note。metrics 按键合并。已验收和搁置的任务只能改 doc、branch；快记只能改 summary、refs。",
  list_task_records:
    "列出项目任务摘要（编号、标题、状态、执行者、更新时间），按最近更新排序。默认只含未完成任务，传 status 查指定状态。返回 next_cursor 时用 cursor 翻页。",
  get_task_record:
    "按任务 ID 读取完整记录、所属事项（含推导出的状态）、事件时间线，以及修复它的任务。",
  quick_record:
    "快记：零散动作直接记为已完成，不需要文档。不传 project_id 时记入杂项。request_id 由调用方生成，重试沿用同一个。创建后只能改 summary 和 refs。",
  import_records:
    "历史导入专用，由 x-mingting-tools 的导入脚本调用。按 doc 只补缺，已有记录不改，新建的任务带导入标记。",
};

/** 保留工具发现协议，让无效入参进入统一错误处理。 */
export function registerTaskRecordTools(
  mcp: McpServer,
  service: TaskRecordsService,
) {
  for (const name of Object.keys(inputs) as (keyof typeof inputs)[]) {
    const shape = inputs[name].shape as Record<string, z.ZodType>;
    const schema = z
      .looseObject(
        Object.fromEntries(
          Object.entries(shape).map(([key, value]) => [
            key,
            value.catch(() => Symbol("invalid")),
          ]),
        ),
      )
      .meta({ additionalProperties: false });
    const asJson = (value: z.ZodType) => {
      const { $schema, ...json } = z.toJSONSchema(value);
      return json;
    };
    const output = z
      .looseObject({})
      .meta({ oneOf: [asJson(outputs[name]), asJson(errorSchema)] });
    mcp.registerTool(
      name,
      {
        description: descriptions[name],
        inputSchema: schema,
        outputSchema: output,
        annotations: {
          readOnlyHint:
            name === "get_task_record" || name === "list_task_records",
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (input) => {
        try {
          const result = service.call(name, input) as Record<string, unknown>;
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (error) {
          const e =
            error instanceof RecordError
              ? { code: error.code, message: error.message, ...error.extra }
              : { code: "invalid_input", message: "记录操作失败，请检查输入" };
          return {
            isError: true,
            content: [{ type: "text" as const, text: e.message }],
            structuredContent: e,
          };
        }
      },
    );
  }
}
