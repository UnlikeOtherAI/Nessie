import { z } from 'zod'

/** Resolved at admission. References are revalidated; credentials never live here. */
export const WorkerModelSnapshotSchema = z.object({
  version: z.literal(1),
  lane: z.enum(['cloud', 'subscription', 'local']),
  provider: z.string().min(1), model: z.string().min(1),
  effort: z.enum(['none', 'low', 'medium', 'high', 'xhigh']),
  temperature: z.number().nullable().default(null),
  contextStrategy: z.enum(['standard', 'agent_managed']).default('standard'),
  contextPolicyRevision: z.string().nullable().default(null),
  subscriptionId: z.string().uuid().optional(), subscriptionEpoch: z.number().int().optional(),
  fundingVersion: z.string().optional(),
  localBindingId: z.string().uuid().optional(), localBindingRevision: z.number().int().optional(),
  localHostEpoch: z.number().int().optional(), localManifestDigest: z.string().optional(),
  localHostId: z.string().uuid().optional(), localContextWindowTokens: z.number().int().positive().optional(),
}).strict()
export type WorkerModelSnapshot = z.infer<typeof WorkerModelSnapshotSchema>

export const GenericWorkerAssignmentSchema = z.object({
  version: z.literal(1), task: z.string().min(1).max(8_000),
  /** Exact catalogue ids restrict discovery only; the dispatch authorizer still decides access. */
  capabilityIds: z.array(z.string().min(1).max(128)).min(1).max(32),
  expectedOutput: z.string().min(1).max(2_000),
  model: WorkerModelSnapshotSchema,
  authorityAgentId: z.string().uuid(),
  executionIdentity: z.enum(['temporary_agent', 'same_principal']),
}).strict()
export type GenericWorkerAssignment = z.infer<typeof GenericWorkerAssignmentSchema>

export const GenericWorkerResultSchema = z.object({
  version: z.literal(1),
  state: z.enum(['complete', 'partial', 'blocked', 'waiting', 'needs_capability']),
  summary: z.string().min(1).max(8_000),
  evidence: z.array(z.object({
    kind: z.enum(['tool_call', 'artifact', 'message', 'run']), id: z.string().min(1).max(256),
  }).strict()).max(64),
  missingCapabilityIds: z.array(z.string().min(1).max(128)).max(32).default([]),
}).strict()
export type GenericWorkerResult = z.infer<typeof GenericWorkerResultSchema>
