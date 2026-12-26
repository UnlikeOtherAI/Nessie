import { z } from 'zod'
import { GoalOwnerSchema, GoalSourceSchema } from './goals.js'

const scope = z.object({ scopeType: z.string().min(1).max(80), scopeId: z.string().min(1).max(256) }).strict()
const privateSource = z.object({ sourceAuthorUserId: z.string().min(1).max(256).nullable(),
  sourceChannelId: z.string().min(1).max(256) }).strict()
const sourceVersion = z.object({
  kind: z.enum(['message', 'knowledge_version', 'platform_skill_version', 'platform_skill_release']),
  id: z.string().uuid(), version: z.string().min(1).max(80), hash: z.string().regex(/^[a-f0-9]{64}$/u),
  draftRevision: z.number().int().nonnegative().optional(),
  disclosureGrantId: z.string().uuid().optional(),
  sharedIntoChannelId: z.string().uuid().optional(), sharedByUserId: z.string().uuid().optional(),
}).strict()

/** Content-free lineage captured by a trusted source adapter; never a model-authored grant. */
export const PersonalInputSourceReceiptSchema = z.object({
  source: z.object({ id: z.string().min(1).max(512), version: z.literal('1'),
    hash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict(),
  basis: scope.array().max(4096), privateSources: privateSource.array().max(4096),
  versions: sourceVersion.array().max(4096), sharedScopes: scope.array().max(4096),
  goalRevision: z.object({ owner: GoalOwnerSchema, revision: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u), sourceLineage: GoalSourceSchema }).strict().optional(),
}).strict()

export const PersonalProviderInputAdapterSchema = z.enum([
  'admitted_checkpoint', 'assistant_output', 'compaction', 'completion_review', 'conversation',
  'conversation_update', 'direct_prompt', 'generated_utility', 'global_catalogue', 'catalogue_skill', 'loop_instruction',
  'memory', 'managed_view', 'prepared_action', 'prompt_system', 'secret_redaction', 'steering_message',
  'tool_images', 'tool_result', 'wind_down',
])

/** Immutable per-attempt authority metadata, kept separately from the encrypted request bytes. */
export const ProviderInputSourceAuthoritySchema = z.object({
  requestDigest: z.string().regex(/^[a-f0-9]{64}$/u),
  components: z.object({ adapter: PersonalProviderInputAdapterSchema,
    digest: z.string().regex(/^[a-f0-9]{64}$/u),
    sourceReceipts: PersonalInputSourceReceiptSchema.array().max(4096),
  }).strict().array().min(1).max(4096),
  consumedReceipt: PersonalInputSourceReceiptSchema,
  contextReceipts: PersonalInputSourceReceiptSchema.array().max(4096),
}).strict()
export const PersonalInferenceInputAuthoritySchema = ProviderInputSourceAuthoritySchema.extend({
  version: z.literal(1), recipient: z.literal('openai_cloud'),
}).strict()
export type PersonalInferenceInputAuthority = z.infer<typeof PersonalInferenceInputAuthoritySchema>
export type PersonalInputSourceReceipt = z.infer<typeof PersonalInputSourceReceiptSchema>
