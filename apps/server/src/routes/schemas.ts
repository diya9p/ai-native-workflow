import { z } from "zod";

const json: z.ZodType<unknown> = z.unknown();

export const definitionSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      type: z.string().min(1),
      name: z.string().min(1).max(100),
      position: z.object({ x: z.number(), y: z.number() }),
      params: z.record(z.string(), json).default({}),
      // Retry / error settings. Checked by findWorkflowIssues, like params.
      settings: z.record(z.string(), json).optional(),
    }),
  ),
  edges: z.array(
    z.object({
      id: z.string().min(1),
      source: z.string().min(1),
      target: z.string().min(1),
      sourceHandle: z.string().nullish(),
    }),
  ),
});

export const createWorkflowBody = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  definition: definitionSchema.optional(),
});

export const updateWorkflowBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  definition: definitionSchema.optional(),
});

export const idParams = z.object({ id: z.uuid() });
export const activateBody = z.object({ active: z.boolean() });
export const runBody = z.object({ payload: json.optional() }).default({});
export const listRunsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
export const replayBody = z
  .object({
    /** Re-run this node and everything after it. Omit to retry from where the run stopped. */
    fromNodeId: z.string().min(1).optional(),
  })
  .default({});
