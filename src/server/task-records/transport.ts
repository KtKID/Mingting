import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { inputs, outputs, errorSchema } from "../../shared/task-records.js";
import { RecordError, type TaskRecordsService } from "./service.js";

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
        description: `明庭任务记录：${name}`,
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
