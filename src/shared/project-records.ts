import { z } from "zod";

export const projectDirectoryChoiceSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cancelled") }),
  z.object({
    status: z.literal("selected"),
    projectRoot: z.string().min(1),
    projectName: z.string().min(1),
  }),
]);
