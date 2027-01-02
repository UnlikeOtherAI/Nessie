import { z } from 'zod'

import { ListQuerySchema, MAX_PAGE_LIMIT, PaginationMetaSchema } from '@nessie/executor-protocol/api'
import { CommsCustomerKeySchema, CommsCustomerSummarySchema } from './comms-customers.js'
import { CommsEndpointProviderSchema } from './comms-provider.js'
import { CommsContactLanguagePolicySchema } from './comms-translation.js'

/**
 * Contact identities (docs/plans/2026-09-28-comms/contact-identities/api.md).
 * A contact groups one person's channel identities inside one Clients team and
 * carries no profile: the linked CRM record, read live, is the person.
 */

/** An identity's network is its endpoint's: the one Clients provider vocabulary. */
export const CommsContactProviderSchema = CommsEndpointProviderSchema
export type CommsContactProvider = z.infer<typeof CommsContactProviderSchema>

export const CommsContactAssignmentKeySchema = z.object({
  kind: z.enum(['person', 'business', 'location']),
  provider: z.enum(['deepcrm', 'hubspot']),
  objectId: z.string().min(1).max(200),
  recordId: z.string().min(1).max(200),
}).strict()
export type CommsContactAssignmentKey = z.infer<typeof CommsContactAssignmentKeySchema>

export const CommsContactAssignmentSchema = CommsContactAssignmentKeySchema.extend({
  status: z.enum(['ready', 'restricted', 'unavailable']),
  label: z.string().nullable(),
}).strict()
export type CommsContactAssignment = z.infer<typeof CommsContactAssignmentSchema>

export const CommsContactAssignInputSchema = z.object({
  requestId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  expectedTarget: CommsContactAssignmentKeySchema.nullable(),
  target: CommsContactAssignmentKeySchema.nullable(),
}).strict()
export type CommsContactAssignInput = z.infer<typeof CommsContactAssignInputSchema>

export const CommsContactAssignResultSchema = z.object({
  contactId: z.string().uuid(),
  identityId: z.string().uuid(),
  revision: z.number().int().positive(),
  target: CommsContactAssignmentSchema.nullable(),
}).strict()
export type CommsContactAssignResult = z.infer<typeof CommsContactAssignResultSchema>

export const CommsContactAssignmentsQuerySchema = CommsContactAssignmentKeySchema.extend({
  teamId: z.string().uuid(),
}).strict()
export const CommsContactAssignmentsResponseSchema = z.object({
  identities: z.array(z.object({
    id: z.string().uuid(),
    contactId: z.string().uuid(),
    provider: CommsContactProviderSchema,
    senderKey: z.string(),
    senderLabel: z.string().nullable(),
  }).strict()),
}).strict()

export const CommsContactIdentitySchema = z.object({
  id: z.string().uuid(),
  provider: CommsContactProviderSchema,
  providerScope: z.string(),
  senderKey: z.string(),
  senderLabel: z.string().nullable(),
  handle: z.string().nullable(),
  assignment: CommsContactAssignmentSchema.nullable(),
  /** The endpoints this identity's streams arrived through. */
  endpoints: z.array(z.object({ id: z.string().uuid(), label: z.string() }).strict()),
  firstSeenAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
}).strict()
export type CommsContactIdentity = z.infer<typeof CommsContactIdentitySchema>

export const CommsRecordLinkSourceSchema = z.enum(['manual', 'suggestion', 'merge', 'migrated'])

/**
 * One identity as a list shows it: the channel, the key and the accounts it
 * came through — enough to name a contact's channels, the newest identity on
 * a suggestion side and the account a viewer would need to manage to act,
 * without the detail read (surfaces.md §2, §4).
 */
export const CommsContactChannelSchema = z.object({
  provider: CommsContactProviderSchema,
  senderKey: z.string(),
  handle: z.string().nullable(),
  endpoints: z.array(z.object({ id: z.string().uuid(), label: z.string() }).strict()),
}).strict()
export type CommsContactChannel = z.infer<typeof CommsContactChannelSchema>

export const CommsContactRecordLinkSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    id: z.string().uuid(),
    key: CommsCustomerKeySchema,
    record: CommsCustomerSummarySchema,
    source: CommsRecordLinkSourceSchema,
    linkedAt: z.string().datetime(),
    linkedBy: z.object({ userId: z.string().uuid(), label: z.string().nullable() }).strict().nullable(),
  }).strict(),
  z.object({ status: z.literal('restricted'), id: z.string().uuid(), key: CommsCustomerKeySchema }).strict(),
  z.object({
    status: z.literal('unavailable'),
    id: z.string().uuid(),
    key: CommsCustomerKeySchema,
    reason: z.enum(['UNAVAILABLE', 'UPSTREAM_ERROR', 'INVALID_RESPONSE']),
  }).strict(),
])
export type CommsContactRecordLink = z.infer<typeof CommsContactRecordLinkSchema>

export const CommsContactSummarySchema = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  /** identity-model.md §3: the record's name, else the newest sender name, else its key. */
  label: z.string(),
  /** The generated avatar's seed: the contact id. */
  seed: z.string(),
  /** The newest identity's network picture, as an authenticated thumbnail path; null for the face. */
  pictureUrl: z.string().nullable().default(null),
  /** Distinct providers, newest first. */
  providers: z.array(CommsContactProviderSchema),
  /** Every identity, newest first, as the list and a suggestion side show it. */
  channels: z.array(CommsContactChannelSchema),
  identityCount: z.number().int().positive(),
  recordLink: CommsContactRecordLinkSchema.nullable(),
  lifecycle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  openConversations: z.number().int().nonnegative(),
  hasOpenSuggestion: z.boolean(),
  lastSeenAt: z.string().datetime(),
}).strict()
export type CommsContactSummary = z.infer<typeof CommsContactSummarySchema>

/** A list view only: the names of the forms this person came through, oldest first. Absent for everybody else. */
const CameThroughSchema = z.array(z.string()).optional()

export const CommsContactListRowSchema = z.discriminatedUnion('kind', [
  CommsContactSummarySchema.extend({ forms: CameThroughSchema, kind: z.literal('contact') }).strict(),
  // People, lifecycle and list views: a CRM record no contact is linked to.
  z.object({
    forms: CameThroughSchema, kind: z.literal('record'), record: CommsCustomerSummarySchema, seed: z.string(),
  }).strict(),
  // A list view only: a member whose record this reader cannot be shown —
  // the CRM hides it from them, or does not answer. The key stays, so the
  // row can still be taken out of the list.
  z.object({
    kind: z.literal('missing'), key: CommsCustomerKeySchema,
    status: z.enum(['restricted', 'unavailable']), seed: z.string(),
  }).strict(),
])
export type CommsContactListRow = z.infer<typeof CommsContactListRowSchema>

export const CommsContactListQuerySchema = ListQuerySchema.extend({
  /**
   * `people`: the CRM's people joined to their contacts, the one general
   * list (docs/plans/2026-10-16-clients-people-list.md §1); `unlinked`: the
   * contacts with no person record yet; `suggestions`: merge suggestions.
   * `all` is an older spelling of `people` that saved links still carry.
   */
  view: z.enum(['people', 'unlinked', 'all', 'suggestions']).default('people'),
  teamId: z.string().uuid().optional(),
  endpointId: z.string().uuid().optional(),
  /** A lifecycle stage key; requires teamId. */
  stage: z.string().min(1).max(100).optional(),
  /** One of the team's contact lists: its members, newest first. */
  listId: z.string().uuid().optional(),
  sort: z.enum(['lastSeen', 'name']).default('lastSeen'),
}).strict()
export type CommsContactListQuery = z.infer<typeof CommsContactListQuerySchema>

export const CommsContactListResponseSchema = z.object({
  rows: z.array(CommsContactListRowSchema),
  /** `total` is absent from a People page read from the CRM and a stage the provider cannot count. */
  meta: PaginationMetaSchema,
}).strict()
export type CommsContactListResponse = z.infer<typeof CommsContactListResponseSchema>

export const CommsContactCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  /** Contacts with no person record link yet; the menu row shows only above zero. */
  unlinked: z.number().int().nonnegative(),
  suggestions: z.number().int().nonnegative(),
}).strict()
export type CommsContactCounts = z.infer<typeof CommsContactCountsSchema>

export const CommsContactCountsQuerySchema = z.object({
  teamId: z.string().uuid().optional(),
}).strict()

export const CommsContactSearchQuerySchema = z.object({
  teamId: z.string().uuid(),
  q: z.string().trim().min(1).max(200),
}).strict()

export const CommsContactSearchResponseSchema = z.object({
  contacts: z.array(CommsContactSummarySchema).max(10),
}).strict()

// The closed evidence list (suggestions.md §1), in ranking order.
export const COMMS_CONTACT_EVIDENCE_KINDS = [
  'crm_phone', 'crm_email', 'instagram_handle', 'provider_link',
  'exact_name', 'model_judgement', 'agent',
] as const
export type CommsContactEvidenceKind = typeof COMMS_CONTACT_EVIDENCE_KINDS[number]

const IdentityPairSchema = z.tuple([z.string().uuid(), z.string().uuid()])

export const CommsContactEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('crm_phone'), identityId: z.string().uuid(),
    authorityId: z.string().uuid(), providerRecordId: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('crm_email'), identityId: z.string().uuid(),
    authorityId: z.string().uuid(), providerRecordId: z.string(),
  }).strict(),
  z.object({ kind: z.literal('instagram_handle'), identityIds: IdentityPairSchema }).strict(),
  z.object({ kind: z.literal('exact_name'), identityIds: IdentityPairSchema }).strict(),
  z.object({
    kind: z.literal('provider_link'), identityIds: IdentityPairSchema, providerRef: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('model_judgement'), judgementId: z.string().uuid(),
    model: z.string(), reason: z.string().max(200),
  }).strict(),
  z.object({
    kind: z.literal('agent'), agentId: z.string().uuid(),
    runId: z.string().uuid(), reason: z.string().max(500),
  }).strict(),
])
export type CommsContactEvidence = z.infer<typeof CommsContactEvidenceSchema>

// Bounds and pins for the model-judged path (suggestions.md §6); the one place
// their values live. The distance is calibrated against
// worker/test/fixtures/contact-judge-names.json and recorded, with how it was
// chosen, in docs/standards/comms-contacts.md.
export const NAME_SHORTLIST_LIMIT = 5
export const NAME_SHORTLIST_MAX_DISTANCE = 0.6
export const CONTACT_JUDGE_PROMPT_VERSION = 'nessie.contact_identity_judge.v1'

export const ContactJudgeVerdictSchema = z.object({
  verdict: z.enum(['same', 'not_same', 'unsure']),
  reason: z.string().trim().min(1).max(200),
}).strict()
export type ContactJudgeVerdict = z.infer<typeof ContactJudgeVerdictSchema>

export const CommsContactCrmStateSchema = z.enum([
  'not_requested', 'pending', 'done', 'failed', 'approval_required', 'denied',
])
export type CommsContactCrmState = z.infer<typeof CommsContactCrmStateSchema>

export const CommsContactMergeCrmSchema = z.object({
  state: CommsContactCrmStateSchema,
  error: z.string().nullable(),
  conflicts: z.array(z.object({ kind: z.string(), attribute: z.string().optional() }).strict()).nullable(),
}).strict()
export type CommsContactMergeCrm = z.infer<typeof CommsContactMergeCrmSchema>

export const CommsContactMergeSchema = z.object({
  id: z.string().uuid(),
  survivorId: z.string().uuid(),
  mergedId: z.string().uuid(),
  mergedLabel: z.string(),
  actor: z.object({ userId: z.string().uuid(), label: z.string() }).strict(),
  mergedAt: z.string().datetime(),
  unmergedAt: z.string().datetime().nullable(),
  crm: CommsContactMergeCrmSchema,
}).strict()
export type CommsContactMerge = z.infer<typeof CommsContactMergeSchema>

export const CommsContactSuggestionStatusSchema = z.enum(['open', 'dismissed', 'applied', 'stale'])
export type CommsContactSuggestionStatus = z.infer<typeof CommsContactSuggestionStatusSchema>

export const CommsContactSuggestionSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['merge', 'link']),
  status: CommsContactSuggestionStatusSchema,
  teamId: z.string().uuid(),
  contact: CommsContactSummarySchema,
  other: CommsContactSummarySchema.nullable(),
  record: CommsCustomerSummarySchema.nullable(),
  evidence: z.array(CommsContactEvidenceSchema).min(1),
  canAct: z.boolean(),
  firstSeenAt: z.string().datetime(),
  lastEvaluatedAt: z.string().datetime(),
  resolution: z.string().nullable(),
  resolvedAt: z.string().datetime().nullable(),
}).strict()
export type CommsContactSuggestion = z.infer<typeof CommsContactSuggestionSchema>

export const CommsContactSuggestionListQuerySchema = z.object({
  teamId: z.string().uuid().optional(),
  status: z.enum(['open', 'dismissed']).default('open'),
  page: z.coerce.number().int().min(1).default(1),
  // The Dashboard card asks for five; the Suggestions view offers the shared page sizes.
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(25),
}).strict()

export const CommsContactSuggestionListResponseSchema = z.object({
  rows: z.array(CommsContactSuggestionSchema),
  page: z.number().int().positive(),
  pageCount: z.number().int().positive(),
  total: z.number().int().nonnegative(),
}).strict()
export type CommsContactSuggestionListResponse = z.infer<typeof CommsContactSuggestionListResponseSchema>

export const CommsContactDetailSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    contact: CommsContactSummarySchema.extend({
      revision: z.number().int().positive(),
      canAct: z.boolean(),
      identities: z.array(CommsContactIdentitySchema),
      /** Open suggestions involving this contact. */
      suggestions: z.array(CommsContactSuggestionSchema),
      /** Newest first, at most ten. */
      merges: z.array(CommsContactMergeSchema),
      languagePolicy: CommsContactLanguagePolicySchema.default({
        languages: [],
        preferredLanguage: null,
        handling: 'translation_allowed',
        revision: 1,
      }),
    }).strict(),
  }).strict(),
  z.object({ status: z.literal('merged'), survivorId: z.string().uuid() }).strict(),
])
export type CommsContactDetail = z.infer<typeof CommsContactDetailSchema>

export const CommsContactMergeInputSchema = z.object({
  mergedContactId: z.string().uuid(),
  survivorRevision: z.number().int().positive(),
  mergedRevision: z.number().int().positive(),
  suggestionId: z.string().uuid().optional(),
  // Required by the server when both contacts hold different records.
  crm: z.object({
    keepRecordOf: z.enum(['survivor', 'merged']),
    mergeRecords: z.boolean(),
  }).strict().optional(),
}).strict()
export type CommsContactMergeInput = z.infer<typeof CommsContactMergeInputSchema>

export const CommsContactMergeResultSchema = z.object({
  mergeId: z.string().uuid(),
  survivorId: z.string().uuid(),
  crm: CommsContactMergeCrmSchema,
}).strict()
export type CommsContactMergeResult = z.infer<typeof CommsContactMergeResultSchema>

export const CommsContactUnmergeResultSchema = z.object({
  restoredContactId: z.string().uuid(),
  crm: CommsContactMergeCrmSchema,
  /**
   * What happened to the restored contact's record link: `restored`, `none`
   * when it had none, or `not_restored` with the reason — the survivor's link
   * changed since, HubSpot merged the records (irreversible), DeepCRM reported
   * conflicts and kept them merged, or DeepCRM could not be asked.
   */
  recordLink: z.discriminatedUnion('status', [
    z.object({ status: z.literal('restored') }).strict(),
    z.object({ status: z.literal('none') }).strict(),
    z.object({
      status: z.literal('not_restored'),
      reason: z.enum(['survivor_link_changed', 'hubspot_merged', 'crm_conflicts', 'crm_failed']),
    }).strict(),
  ]),
}).strict()
export type CommsContactUnmergeResult = z.infer<typeof CommsContactUnmergeResultSchema>

export const CommsContactLinkInputSchema = z.object({
  key: CommsCustomerKeySchema.extend({ recordId: z.string().min(1).max(200) }).strict(),
  suggestionId: z.string().uuid().optional(),
}).strict()
export type CommsContactLinkInput = z.infer<typeof CommsContactLinkInputSchema>

export const CommsContactSplitResultSchema = z.object({ contactId: z.string().uuid() }).strict()

// A change with nothing to say still carries a body: cookie-authenticated
// writes refuse an empty one, so a simple cross-site form cannot make them.
export const CommsContactUnlinkInputSchema = z.object({ unlink: z.literal(true) }).strict()
export const CommsContactSplitInputSchema = z.object({ split: z.literal(true) }).strict()
export const CommsContactDismissInputSchema = z.object({ dismiss: z.literal(true) }).strict()
export const CommsContactReopenInputSchema = z.object({ reopen: z.literal(true) }).strict()
export const CommsContactUnmergeInputSchema = z.object({ unmerge: z.literal(true) }).strict()
export const CommsContactRetryCrmInputSchema = z.object({ retry: z.literal(true) }).strict()
