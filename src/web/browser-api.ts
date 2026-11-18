import { z } from "zod";

const errorSchema = z.object({ error: z.string() });

export async function readApi<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, init);
  const value: unknown = await response.json();
  if (!response.ok)
    throw new Error(
      errorSchema.safeParse(value).data?.error ?? "读取失败，请重试",
    );
  return schema.parse(value);
}
