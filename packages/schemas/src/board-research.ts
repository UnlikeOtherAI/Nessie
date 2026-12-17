import { z } from 'zod'
import { ProviderInputSourceAuthoritySchema } from './personal-inference-input-authority.js'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

const uuid = z.string().uuid()

/** Human-authored choices. This shape contains no authority or identity proof. */
export const BoardResearchPolicySchema = z.object({
  coordinatorAgentId: uuid.describe('The separate coordinator agent that receives completed company research.'),
  readyTriggerId: uuid.describe('The coordinator’s saved ticket-change rule for the research handoff column.'),
  readyColumnId: uuid.describe('The board column where completed company research is handed to the coordinator.'),
  crmRegistryEntryIds: z.array(uuid).min(1).max(100)
    .refine(ids => new Set(ids).size === ids.length, 'Choose each CRM tool once.')
    .describe('The exact CRM tool registry entries the person permits for this research workflow; existing access still applies.'),
  crmReadRegistryEntryIds: z.array(uuid).min(1).max(100)
    .describe('Permitted CRM entries whose provider declares them read-only, available to check uncertain results without replaying writes.'),
  localOnly: z.literal(true).default(true)
    .describe('Use the researcher’s admitted local model only; no cloud fallback is authorized.'),
  dossierIndexing: z.literal('none').default('none')
    .describe('Save dossiers without automatic AI embedding enqueue; direct document reads and links remain available.'),
}).strict().refine(policy => policy.crmReadRegistryEntryIds.every(id => policy.crmRegistryEntryIds.includes(id)),
  'Readback tools must also be permitted CRM tools.')
export type BoardResearchPolicy = z.infer<typeof BoardResearchPolicySchema>

/** Server-only explicit sponsorship, independent of ordinary rule authorship. */
export const BoardResearchAuthorizationSchema = z.object({
  id: uuid,
  organizationId: uuid,
  teamId: uuid,
  projectId: uuid,
  boardId: uuid,
  researcherAgentId: uuid,
  ruleDigest: z.string().min(1),
  origin: AuthorizedActionContextSchema,
  policy: BoardResearchPolicySchema,
  fingerprints: z.record(uuid, z.string().min(1)),
}).strict()
export type BoardResearchAuthorization = z.infer<typeof BoardResearchAuthorizationSchema>

/** Readiness is an explicit persisted handoff, never an inference stop signal. */
export const BoardResearchReadyInputSchema = z.object({
  ticketId: uuid,
  dossierPageId: uuid,
  dossierVersionId: uuid,
  dossierDraftRevision: z.number().int().nonnegative().default(0),
  crmReadbackEffectIds: z.array(uuid).min(1).max(100),
  crmReferences: z.array(z.object({ readbackEffectId: uuid, recordId: z.string().min(1).max(1000),
    dossierLinkId: z.string().min(1).max(1000), recordUrl: z.string().url() }).strict()).min(1).max(100),
  sourceLinks: z.array(z.string().url()).min(1).max(100),
  disposition: z.enum(['contact', 'defer', 'reject']),
  reason: z.string().trim().min(1).max(10000),
}).strict()
export type BoardResearchReadyInput = z.infer<typeof BoardResearchReadyInputSchema>

export const BOARD_RESEARCH_DISPATCH_TOPIC = 'trigger.board-research.dispatch'
export const BoardResearchDispatchJobSchema = z.object({
  organizationId: uuid,
  triggerId: uuid,
  readyEventId: uuid.optional(),
}).strict()

/** Content-free source proof for this explicit local board lane; no personal/cloud recipient is created. */
export const BoardResearchInputAuthoritySchema = ProviderInputSourceAuthoritySchema.extend({
  version: z.literal(1), recipient: z.literal('board_research_local'), authorizationId: uuid, workId: uuid,
}).strict()
export type BoardResearchInputAuthority = z.infer<typeof BoardResearchInputAuthoritySchema>
