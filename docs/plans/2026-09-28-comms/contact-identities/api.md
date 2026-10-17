# API

Schemas are strict zod in `packages/schemas/src/comms-contacts.ts`, parsed at
both boundaries as `comms-customers.ts` is today. Routes live in
`api/src/routes/comms/contacts.ts`, `contact-suggestions.ts` and
`contact-merges.ts`; services in `api/src/services/comms/contacts/`
(`identity.ts` re-exports the capture function from `@nessie/team-admin`,
`suggestions.ts`, `merge.ts`, `access.ts`). Each file stays under the
500-line cap (`AGENTS.md`, Code Quality).

## 1. Shapes

```ts
export const CommsContactIdentitySchema = z.object({
  id: z.string().uuid(),
  provider: z.enum(['email', 'whatsapp', 'instagram']),
  providerScope: z.string(),
  senderKey: z.string(),
  senderLabel: z.string().nullable(),
  handle: z.string().nullable(),
  endpoints: z.array(z.object({ id: z.string().uuid(), label: z.string() })), // from its streams
  firstSeenAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
}).strict()

export const CommsContactRecordLinkSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), id: z.string().uuid(), key: CommsCustomerKeySchema,
    record: CommsCustomerSummarySchema, source: z.enum(['manual', 'suggestion', 'merge', 'migrated']),
    linkedAt: z.string().datetime(), linkedBy: z.object({ userId: z.string().uuid(), label: z.string().nullable() }).nullable() }),
  z.object({ status: z.literal('restricted'), id: z.string().uuid(), key: CommsCustomerKeySchema }),
  z.object({ status: z.literal('unavailable'), id: z.string().uuid(), key: CommsCustomerKeySchema,
    reason: z.enum(['UNAVAILABLE', 'UPSTREAM_ERROR', 'INVALID_RESPONSE']) }),
])

`linkedBy.label` is hydrated from the linked contact's exact team on each
response: the live UOA roster for a bound team and its local member profile
only in a no-IdP install. An unavailable or refused UOA read propagates through
the route; a stored profile never fills in for a bound person.

// CommsCustomerSummarySchema (comms-customers.ts:12-20) gains
//   emails: z.array(z.string()).default([]), phones: z.array(z.string()).default([])  // normalised

export const CommsContactSummarySchema = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  label: z.string(),           // identity-model.md §3 order
  seed: z.string(),            // the contact id
  providers: z.array(CommsContactIdentitySchema.shape.provider), // distinct, newest first
  identityCount: z.number().int().positive(),
  recordLink: CommsContactRecordLinkSchema.nullable(),
  lifecycle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  openConversations: z.number().int().nonnegative(),
  hasOpenSuggestion: z.boolean(),
  lastSeenAt: z.string().datetime(),
}).strict()

export const CommsContactListRowSchema = z.discriminatedUnion('kind', [
  CommsContactSummarySchema.extend({ kind: z.literal('contact') }),
  z.object({ kind: z.literal('record'), record: CommsCustomerSummarySchema, seed: z.string() }), // stage view only
])

export const CommsContactListQuerySchema = ListQuerySchema.extend({   // api.ts:65-72
  view: z.enum(['people', 'unlinked', 'all', 'suggestions']).default('people'),  // §2; `all` reads as `people`
  teamId: z.string().uuid().optional(),
  endpointId: z.string().uuid().optional(),
  stage: z.string().max(100).optional(),   // requires teamId
  sort: z.enum(['lastSeen', 'name']).default('lastSeen'),
}).strict()

export const CommsContactListResponseSchema = z.object({
  rows: z.array(CommsContactListRowSchema),
  meta: PaginationMetaSchema,   // total required except when the provider cannot count
}).strict()

export const CommsContactDetailSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), contact: CommsContactSummarySchema.extend({
    revision: z.number().int().positive(),
    canAct: z.boolean(),                           // §5
    identities: z.array(CommsContactIdentitySchema),
    suggestions: z.array(CommsContactSuggestionSchema),   // open, involving this contact
    merges: z.array(CommsContactMergeSchema),             // newest first, ten
  }) }),
  z.object({ status: z.literal('merged'), survivorId: z.string().uuid() }),
])

export const CommsContactEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['crm_phone', 'crm_email']), identityId: z.string().uuid(),
    authorityId: z.string().uuid(), providerRecordId: z.string() }),
  z.object({ kind: z.enum(['instagram_handle', 'exact_name']), identityIds: z.tuple([z.string().uuid(), z.string().uuid()]) }),
  z.object({ kind: z.literal('provider_link'), identityIds: z.tuple([z.string().uuid(), z.string().uuid()]), providerRef: z.string() }),
  z.object({ kind: z.literal('model_judgement'), judgementId: z.string().uuid(), model: z.string(), reason: z.string().max(200) }),
  z.object({ kind: z.literal('agent'), agentId: z.string().uuid(), runId: z.string().uuid(), reason: z.string().max(500) }),
])

// Bounds and pins for the model-judged path (suggestions.md §6); the one place their values live.
export const NAME_SHORTLIST_LIMIT = 5
export const NAME_SHORTLIST_MAX_DISTANCE = <calibrated once by wave 1, suggestions.md §6.2>
export const NAME_JUDGE_TEAM_HOURLY_LIMIT = 200
export const CONTACT_JUDGE_PROMPT_VERSION = 'nessie.contact_identity_judge.v1'
export const ContactJudgeVerdictSchema = z.object({
  verdict: z.enum(['same', 'not_same', 'unsure']),
  reason: z.string().trim().min(1).max(200),
}).strict()

export const CommsContactSuggestionSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['merge', 'link']),
  status: z.enum(['open', 'dismissed', 'applied', 'stale']),
  teamId: z.string().uuid(),
  contact: CommsContactSummarySchema,
  other: CommsContactSummarySchema.nullable(),            // merge
  record: CommsCustomerSummarySchema.nullable(),          // link; withheld rows never reach the client
  evidence: z.array(CommsContactEvidenceSchema).min(1),
  canAct: z.boolean(),
  firstSeenAt: z.string().datetime(),
  lastEvaluatedAt: z.string().datetime(),
  resolution: z.string().nullable(),
  resolvedAt: z.string().datetime().nullable(),
}).strict()

export const CommsContactSuggestionListQuerySchema = z.object({
  teamId: z.string().uuid().optional(),
  status: z.enum(['open', 'dismissed']).default('open'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(25).default(25),   // the Dashboard card asks for 5
}).strict()

export const CommsContactMergeInputSchema = z.object({
  mergedContactId: z.string().uuid(),
  survivorRevision: z.number().int().positive(),
  mergedRevision: z.number().int().positive(),
  suggestionId: z.string().uuid().optional(),
  crm: z.object({
    keepRecordOf: z.enum(['survivor', 'merged']),
    mergeRecords: z.boolean(),
  }).strict().optional(),   // required by the server when both contacts hold different records
}).strict()

export const CommsContactMergeSchema = z.object({
  id: z.string().uuid(),
  survivorId: z.string().uuid(),
  mergedId: z.string().uuid(),
  mergedLabel: z.string(),
  actor: z.object({ userId: z.string().uuid(), label: z.string() }),
  mergedAt: z.string().datetime(),
  unmergedAt: z.string().datetime().nullable(),
  crm: z.object({
    state: z.enum(['not_requested', 'pending', 'done', 'failed', 'approval_required', 'denied']),
    error: z.string().nullable(),
    conflicts: z.array(z.object({ kind: z.string(), attribute: z.string().optional() })).nullable(),
  }).strict(),
}).strict()

export const CommsContactLinkInputSchema = z.object({
  key: CommsCustomerKeySchema,
  suggestionId: z.string().uuid().optional(),
}).strict()
```

The contact wire shape also carries `identities[].senderLabel`, so the review
dialog can show what each channel called the person.

**As built (wave 2):** `CommsContactSummarySchema` carries `channels`, every
identity newest first as `{ provider, senderKey, handle, endpoints }`. The
list's Channels titles, a suggestion side's newest identity and account, and
the account a disabled Merge names all read it, so none of them needs a
detail read per row. `CommsContactSuggestionListQuerySchema` accepts `limit`
up to `MAX_PAGE_LIMIT`, so the Suggestions view offers the shared page sizes;
the Dashboard card still asks for five. The retired
`CommsCustomerLinkSchema` / `CommsCustomerLinksSchema` and the authorities'
`canLink` are gone with their last admin reader.

`CustomerProvider` (`api/src/services/comms/customer-provider.ts:4-8`) gains
`findByIdentity` and `listByLifecycle({ stage, cursor, limit })`, and its
`get` returns `emails`/`phones`; `lifecycleSummary` arrives with the Dashboard
slice. Both adapters implement all of them; an adapter that cannot (DeepCRM
without `phoneAttribute`) returns an empty result, never throws for the
missing mapping.

**As built:** every cookie-authenticated write here refuses an empty body, so
the body-less actions carry a literal confirmation: `{ unlink: true }`,
`{ split: true }`, `{ dismiss: true }`, `{ reopen: true }`, `{ unmerge: true }`,
`{ retry: true }` (`CommsContact*InputSchema`). `CommsCustomerSummarySchema`'s
`emails` / `phones` and the authority's `phoneAttribute` default to empty and
null, so a response built before them still parses. `CommsContactUnmergeResultSchema`
answers `{ restoredContactId, crm, recordLink }` (merge.md §7 As built). The
retired `CommsCustomerLinkSchema` / `CommsCustomerLinksSchema` and the
authorities' optional `canLink` stay in `comms-customers.ts` until the admin
wave removes their last reader: deleting them here would break the admin's
typecheck from a path this wave does not own. The API serves neither.

## 2. Routes

| Method and path | Standing | Answers |
| --- | --- | --- |
| `GET /api/comms/contacts` | team visible | `CommsContactListResponse`. `view=people` (the default; `all` is read as it) is the selected team's CRM people, joined to their contacts; `view=unlinked` is the contacts with no active record link (below). `view=suggestions` is served by the suggestions route below; the list route refuses it with 400. `stage` without `teamId` → 400; `stage` or `listId` with `view=unlinked` → 400. A `teamId` outside the visible set → 404. |
| `GET /api/comms/contacts/counts?teamId=` | team visible | `{ all: number; unlinked: number; suggestions: number }`: contacts without `mergedIntoId`; of those, the ones with no active record link (0 in a team without a CRM); open suggestions |
| `GET /api/comms/contacts/:id` | team visible | `CommsContactDetail`; runs `evaluateSuggestionsForContact` under the caller ([suggestions](suggestions.md) §2) before answering, which also enqueues the judge job with the caller's origin for identities whose `judgedAt` is null |
| `GET /api/comms/contacts/search?teamId=&q=` | team visible | up to 10 `CommsContactSummary` for the Merge into… picker |
| `PUT /api/comms/contacts/:id/record-link` | act | links (replacing an active link to the same authority); body `CommsContactLinkInput`; the record is read live first; 201 with `CommsContactRecordLink` |
| `DELETE /api/comms/contacts/:id/record-link` | act | revokes with `revokedReason: 'manual'`; 204 |
| `POST /api/comms/contacts/:id/merge` | act, on both | body `CommsContactMergeInput`; 200 `{ mergeId, survivorId, crm }` |
| `POST /api/comms/contacts/:id/identities/:identityId/split` | act | 201 `{ contactId }` |
| `POST /api/comms/contact-merges/:id/unmerge` | act, on both | 200 `{ restoredContactId, crm }` |
| `POST /api/comms/contact-merges/:id/retry-crm` | act | 200 `{ crm }` |
| `GET /api/comms/contact-suggestions` | team visible | `{ rows: CommsContactSuggestion[]; page; pageCount; total }`, ranked per [suggestions](suggestions.md) §1; `link` rows whose record the caller cannot read are withheld and not counted |
| `POST /api/comms/contact-suggestions/:id/dismiss` | act | 200 the row |
| `POST /api/comms/contact-suggestions/:id/reopen` | act | 200 the row |
| `GET /api/comms/conversations?contact=<id>` | as today | the Inbox list filtered by contact; the where-builder from [dashboard](../dashboard.md) §5 gains the criterion |

Conversation contracts change in place:

- `CommsConversationSummarySchema` (`packages/schemas/src/customer-comms.ts:55-68`)
  gains `contactId: uuid | null` and `customerSeed: string`; `customerLabel`
  becomes the contact label when a contact exists;
- `CommsConversationDetailSchema` (`:88-102`) gains
  `contact: CommsContactSummary | null` and each stream gains
  `identityId: uuid | null`;
- `CommsConversationListQuerySchema` (`:104-110`) gains `contact`.

Every mutation is a human actor (`requireUserActor`) over a mail-mutation
request (`requireMailMutationRequest`, as `customer-links.ts:67`), and each
writes its `CommsActivity` row in the same transaction.

**As built:** the list pages by an opaque offset cursor and searches with `q`;
its Lifecycle view passes the provider's own cursor through and reports a
`total` only when the provider counts. `GET /api/comms/contacts/search` answers
`{ contacts }`, and `retry-crm` answers `{ crm }`. The suggestions count in
`/counts` is the list's own total, so a withheld link claim is never counted
there either. A conversation's contact comes from the identity of its first
stream by stream id — the stream `commsConversationSummary`
(`api/src/services/comms/conversation-summary.ts`) names the customer and the
network by — so the Inbox row's `provider`, `latestMessage`, `contactId`,
`customerSeed` and label always describe the same stream.

**As built (People list, [2026-10-16](../../2026-10-16-clients-people-list.md) §1, §5):**
`view=people` is one read. In a team with a CRM it is that CRM's people page,
read under the viewer exactly as `GET /api/comms/customers` reads one team
(`provider.list`, `q` as the CRM's query, the provider's cursor passed
through, `prevCursor` null and no `total`), each record joined to the contact
whose active `CommsContactRecordLink` in that authority names it — the
contact must belong to the team and not be merged; when two do, the one
linked first shows it. A linked record is a `contact` row (the summary
`loadContactSummaries` builds, its record read through the minute-long reader
cache), an unlinked one a `record` row. `sort` does not apply: the rows are in
the provider's order. A lifecycle stage (`stage`) and a contact list
(`listId`) are read as before, through the same join (`loadRecordContacts`,
`services/comms/contacts/read.ts`). A team without a CRM, and a read narrowed
to one account (`endpointId`), answer the contacts read instead — the offset
cursor, the local search and `sort` — because only contacts reached anyone.
`view=unlinked` is that contacts read narrowed to contacts with no active
record link, and answers an empty page in a team without a CRM, as its count
does. A CRM that cannot be read fails the People page through
`sendCustomerProviderError`, as a lifecycle stage does.

## 3. Errors

Contact services throw typed refusals; the route-owned
`routes/comms/contact-http.ts` maps them to this status and envelope table.
The contact access service returns standing facts and leaves response wording
to the route adapter.

| Code | Status | When |
| --- | --- | --- |
| `CONTACT_NOT_FOUND` | 404 | Not in a visible team, or does not exist |
| `CONTACT_MERGED` | 409 | The contact redirects; body carries `survivorId` |
| `CONTACT_CHANGED` | 409 | A revision guard failed; reload |
| `CONTACT_FORBIDDEN` | 403 | Acting standing missing; body names the endpoint(s) |
| `CONTACT_SCOPE_MISMATCH` | 409 | The two contacts are in different teams (defence in depth; the picker never offers one) |
| `CONTACT_LAST_IDENTITY` | 409 | Split of the only identity |
| `CRM_CHOICE_REQUIRED` | 400 | Both contacts hold different records and `crm` is absent |
| `CRM_AUTHORITY_CHANGED` | 409 | As `customer-links.ts:125`: the authority changed under the lock |
| `CRM_APPROVAL_REQUIRED` | 409 | DeepCRM asked for an approval; the merge is recorded with `crmState: 'approval_required'` |
| `CRM_UNAVAILABLE` / `CRM_UNAUTHORIZED` / `CRM_UPSTREAM_ERROR` | 503 / 403 / 502 | Through `sendCustomerProviderError` (`customer-read.ts:36-42`) on link and record reads; on a merge they are recorded on the merge row instead and the merge answers 200 |
| `MERGE_NOT_FOUND` | 404 | Merge row not in a visible team |
| `MERGE_ALREADY_UNMERGED` | 409 | Second unmerge |
| `SUGGESTION_NOT_FOUND` | 404 | Not visible, withheld, or not open/dismissed as the action needs |
| `VALIDATION_ERROR` | 400 | Shape or query rule |

## 4. Standing

| Action | Rule | Source |
| --- | --- | --- |
| Read a contact, its identities, suggestions, merges, counts | Its team is in `visibleCommsTeamIds` | `access.ts:8-42` |
| Read a record link's record | Live provider read under the caller; `restricted` when hidden | `customer-links.ts:46-59` pattern |
| Act: link, unlink, merge, unmerge, split, dismiss, reopen, retry | `manager` grant on every endpoint any identity of the contact(s) was reached through, computed from identities → streams → endpoints → `CommsEndpointGrant`; for a merge or unmerge both contacts | mirrors `canAssign` at `access.ts:173-174`; overview, open question 3 |
| Write through to the CRM | The provider's own check: DeepCRM's policy under the acting person's connection, HubSpot's team token | `customer-provider-resolution.ts:51-129` |

`canAct` on the detail and on each suggestion row is this rule evaluated for
the caller, so the admin can disable and title the controls (surfaces §4)
without a second rule in the client.

## 5. Refresh

- Query keys: `admin/src/facades/comms-contacts/keys.ts` exporting
  `commsContactKeys` with `all` as the family root and every list, detail,
  counts and suggestions key beneath it, per `admin/src/lib/query-keys.ts`.
- Lists, counts and suggestions poll every 15 s while mounted, as the Inbox
  does (`admin/src/facades/comms/hooks.ts:57`); a detail every 10 s (`:74`).
- Every mutation invalidates `commsContactKeys.all`, `commsCrmKeys.all`
  (`admin/src/facades/comms-crm/keys.ts`) and `customerCommsKeys.all`
  (Inbox labels and counts change on a merge).
- No realtime kind is added. A contact merge is not a live event a second
  viewer needs within a second; the next poll carries it.

## 6. Queue jobs

`packages/schemas/src/comms-contact-jobs.ts`, in the shape of
`conversation-title-jobs.ts` and `MessageEmbedJobPayloadSchema`
(`packages/schemas/src/jobs.ts:469-482`):

```ts
export const COMMS_CONTACT_NAME_EMBED_TOPIC = 'comms.contact_name_embed'
export const COMMS_CONTACT_JUDGE_TOPIC = 'comms.contact_judge'

export const CommsContactJobOriginSchema = MessageEmbedOriginSchema   // { userId, uoaIdentity }

export const CommsContactNameEmbedJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  identityId: z.string().uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  embeddingModel: NonEmptyStringSchema,
  origin: CommsContactJobOriginSchema.optional(),
}).strict()

export const CommsContactJudgeJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  identityId: z.string().uuid(),
  origin: CommsContactJobOriginSchema.optional(),
}).strict()
```

Idempotency keys: `comms-name-embed:<identityId>:<contentHash>:<model>` and
`comms-contact-judge:<identityId>:<contentHash>` (`enqueueQueueJob`,
`packages/db/src/queue.ts:12-30`). The embed job enqueues the judge job with
the same origin once its vector is written. Both subscriptions sit beside the
title and embed ones in `worker/src/worker-subscriptions-core.ts:540-575`.

**As built:** `embeddingModel` in the embed payload is optional (suggestions.md
§6.3 As built), and a job carrying an origin appends `:u:<userId>` to the keys
above.

## 7. Retired

- `GET|POST /api/comms/conversations/:id/customer-links`
  (`api/src/routes/comms/customer-links.ts`) and `CommsCustomerLinkSchema`,
  `CommsCustomerLinksSchema` (`comms-customers.ts:63-73`).
- `?conversationId=` on `GET /api/comms/customers` (`customer-read.ts:17,58-67`)
  and on `GET /api/comms/crm-authorities` with its `canLink`
  (`customer-authorities.ts:85`); `canAct` on the contact replaces it.
- Admin hooks `useCustomerLinks`, `useLinkCustomer`, key `commsCrmKeys.links`,
  and `CommsCustomersPage.tsx`.

Retired addresses are deleted, not forwarded (`surfaces.ts:99-100`).

**As built:** the routes are gone and `?conversationId=` is refused as an
unknown query field (400). Until the admin wave lands, the admin's customer
panel and chooser still call them.
