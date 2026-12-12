import { z } from 'zod'
import { AgentEffortSchema } from './lifecycle.js'
import { PersonalInferenceRunSnapshotSchema } from './personal-inference-run.js'
import { OrganisationModelResolutionRecordSchema } from './run-organisation-model.js'

/** Resolved at admission. References are revalidated; credentials never live here. */
export const WorkerModelSnapshotSchema = z.object({
  version: z.literal(1),
  lane: z.enum(['cloud', 'subscription', 'local']),
  personalInference: PersonalInferenceRunSnapshotSchema.optional(),
  provider: z.string().min(1), model: z.string().min(1),
  effort: AgentEffortSchema,
  /** A cloud run on the organisation's models: what its tier resolved to under its team's residency. */
  organisationModel: OrganisationModelResolutionRecordSchema.optional(),
  temperature: z.number().nullable().default(null),
  contextStrategy: z.enum(['standard', 'agent_managed']).default('standard'),
  contextPolicyRevision: z.string().nullable().default(null),
  subscriptionId: z.string().uuid().optional(), subscriptionEpoch: z.number().int().optional(),
  fundingVersion: z.string().optional(),
  localBindingId: z.string().uuid().optional(), localBindingRevision: z.number().int().optional(),
  localHostEpoch: z.number().int().optional(), localManifestDigest: z.string().optional(),
  localHostId: z.string().uuid().optional(), localContextWindowTokens: z.number().int().positive().optional(),
}).strict().superRefine((model, context) => {
  if (model.provider === 'executor/chatgpt' && (!model.personalInference || model.lane !== 'local')) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['personalInference'],
      message: 'Personal inference requires its exact admitted source and authority.' })
  }
  if (model.personalInference && (model.provider !== 'executor/chatgpt'
    || model.model !== model.personalInference.modelName)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['personalInference'],
      message: 'Personal inference cannot change its admitted provider or model.' })
  }
  if (model.personalInference) {
    const pin = model.personalInference
    const pairs = [
      [model.localBindingId, pin.bindingId], [model.localBindingRevision, pin.bindingRevision],
      [model.localHostId, pin.hostId], [model.localHostEpoch, pin.hostEpoch],
      [model.localManifestDigest, pin.modelDigest], [model.localContextWindowTokens, pin.contextWindowTokens],
    ]
    if (pairs.some(([actual, expected]) => actual !== expected)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['personalInference'],
        message: 'Personal inference must match every exact transport binding pin.' })
    }
  }
  const required = model.lane === 'local' ? ['localBindingId', 'localBindingRevision', 'localHostEpoch',
    'localManifestDigest', 'localHostId', 'localContextWindowTokens'] as const
    : model.lane === 'subscription' ? ['subscriptionId', 'subscriptionEpoch', 'fundingVersion'] as const : []
  for (const key of required) {
    if (model[key] === undefined) context.addIssue({ code: z.ZodIssueCode.custom,
      path: [key], message: 'The admitted model lane requires its exact binding setting.' })
  }
})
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
