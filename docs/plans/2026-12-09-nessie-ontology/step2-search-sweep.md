# Step 2 — Search sweep: implementation plan

Part of [the ontology proposal](overview.md). Scope comes from
[phases.md → "2 — Search sweep (L)"](phases.md) and is not widened here.
Traced from the code at `56575d8cee` (the tested head of `mcp/task-search`,
with PRs #70, #71, #73 and #74). Every "today" claim cites that revision.
Written 2026-12-10 on branch `ontology/step2-search-sweep`. The plan's other
files (phases, kernel, evals, step 0 results) are on
`t3/ontology-flexibility-proposal`; the relative links here resolve once both
land.

**Status.** The shared contract is built and compiles: the kind vocabulary,
the card, the wire contract, the service in `packages/retrieval`, and one kind
(tickets) wired end to end through `GET /api/search` with tests. Nothing else
changes behaviour in that commit. Tranches T1–T6 below finish the sweep; the
step ships as one PR only when every old path in §7's deletion table is gone.

## 1. Today's inventory

### 1.1 The browser's merge

`useGlobalSearch` (`admin/src/facades/search/hooks.ts:145-295`) fires up to
nine reads per settled query and concatenates nine lists. Both surfaces call
it: the top bar (`admin/src/layouts/admin-shell/TopBarSearch.tsx:89`, built at
`:95` with four per section) and the results page
(`admin/src/pages/SearchPage.tsx:93`, built at `:96`). The native overlay
mounts the same top bar (`admin/src/layouts/admin-shell/NativeSearchOverlay.tsx`).

| Family | Read | Line |
| --- | --- | --- |
| People | `useUsers()` → `GET /api/users`, the whole selected-team directory | `hooks.ts:163` |
| Agents | `useAgents({ scope: 'all' })` → `GET /api/agents?scope=all`, the whole entitled list | `:164` |
| Apps | `useApps({ query })` → `GET /api/apps`, only when the `admin` section is allowed (client-side gate) | `:165` |
| Channels | `GET /api/channels/search?limit=20` | `:187-194` |
| Projects | `GET /api/projects/search?limit=20` | `:196-203` |
| Messages | `GET /api/messages/search?mode=fulltext\|semantic&limit=20` | `:205-213` |
| Tickets | `usePagedList` over `GET /api/tasks/search` | `:215-224` |
| Documents | `POST /api/knowledge-base/search` with `keyword\|hybrid` | `:228-237` |
| Memory | `POST /api/thoughts/search` with `lexical\|hybrid` | `:239-248` |

One client mode is spelled three ways on the wire (`:233`, `:244`, `:210`).
Cache keys are per family (`admin/src/facades/search/keys.ts:6-19`).

### 1.2 Client-side filtering of whole lists

- People: a substring match on display label and email over the full directory
  (`hooks.ts:167-176`, helper `:94-95`). No diacritic folding.
- Agents: a substring match on name and role over the full list (`:178-185`).

### 1.3 Agent and other searches that drifted

| Path | What it does | Where |
| --- | --- | --- |
| `message_search` | Its own SQL: `to_tsvector('english', …) @@ plainto_tsquery('english', …)`, newest first, no vector arm | `worker/src/run/pa-tools/agent-messages.ts:65-104` |
| `team_search`, `authored_message_search` | A third message query, English, over the ASCII tokenizer | `worker/src/run/pa-tools/conversation-search.ts:37-80` (English at `:71`), callers `:82`, `:282` |
| People's message search | English `tsvector` and its own `1/(60+rank)` fusion | `api/src/services/message-search.ts:158-228` |
| Unused message generator | English, no production caller | `packages/retrieval/src/messages.ts:43-158` |
| `ticket_search` | `searchProjectTasks` with `text`: case-insensitive `contains` on title, purpose, detail and external key | `worker/src/run/pa-tools/ticket-search.ts:88-104` → `packages/team-admin/src/project-task-search.ts:87-96` |
| The ASCII tokenizer | `buildPrefixTsQuery` replaces every character outside `[a-z0-9\s]`; "přihlášení" becomes `p:* & ihl:* & en:*`, Cyrillic becomes nothing | `packages/runtime/src/fts.ts:16-25`; pinned by `packages/runtime/test/fts.test.ts:40-41` |

`ticket_search` is Personal Assistant–only (`packages/runtime/src/builtin-ticket-tools.ts:35`),
which is step 0's finding B1 and stays step 4's.

### 1.4 Duplicate rank formulas

| Formula | Where |
| --- | --- |
| The shared helper: RRF k=60, recency 0.01, use prior | `packages/retrieval/src/fusion.ts:1-14`, `:66-70`, `:99-162` |
| People's messages: `1/(60+rank)` in SQL | `api/src/services/message-search.ts:222-226` |
| Tickets: `1/(60+rank)` in SQL | `packages/team-admin/src/project-task-hybrid-search.ts:131-133` |
| Agent mail: `greatest(cosine, ts_rank_cd)`, not RRF | `packages/runtime/src/agent-mail-search.ts:38-42` |
| Memory: RRF k=60 × recency × outcome in SQL functions | baseline migration `:8857-8895`, `:9081-9119` (measured by the recall benchmark; see §9 Q7) |

Documents already use the helper (`packages/knowledge/src/native-search-hybrid.ts:266-270`).

### 1.5 Kind unions and kind switches

| Union or switch | Where |
| --- | --- |
| `SearchMarkerSubject` (9 kinds) and `TYPE_GLYPH` | `admin/src/components/features/search/SearchResultMarker.tsx:12-28` |
| `SEARCH_SECTION_ORDER`, `SearchSectionTitle`, `SearchResultItem` | `admin/src/components/features/search/search-result-items.ts:26-49` |
| `GlobalSearchResults` (nine arrays) | `admin/src/facades/search/hooks.ts:76-92` |
| `search.json` `sections` (9 keys × 7 locales); the English title doubles as the key | `admin/src/i18n/locales/*/search.json`, read at `TopBarSearchResults.tsx:69`, `SearchPage.tsx:77` |
| The link formatter's switch (16 kinds, untyped input) | `packages/schemas/src/resource-links.ts:6-37` |
| The same 16 kinds again as `nessie_link`'s enum | `packages/runtime/src/builtin-navigation-tools.ts:24-27` |

Hand-built search destinations disagree with the formatter for messages
(`search-result-items.ts:182-183`, `?messageId=`) and documents (`:196`,
`/knowledge-base?spaceId=…`).

### 1.6 MCP search tools

- `nessie_task_search` (`api/src/mcp/tools/task-search.ts:136-176`) calls
  `searchTasksForUser` (`api/src/services/tasks.ts:257-315`): substring text
  plus structural filters and keyset paging.
- `nessie_doc_search` (`api/src/mcp/tools/document-search.ts:65-97`) calls
  `searchKnowledgePages` (`api/src/services/knowledge-page-search.ts:26-70`).
- Per [MCP M11](../2026-12-10-mcp-sections-and-skills/overview.md#decisions),
  message search reaches MCP only after this step.

### 1.7 Admission that happens after a limit today

The plan's central rule is admission inside every candidate query. These
readers break it; each is fixed by the tranche that owns the kind.

| Reader | What a hidden row can do | Where |
| --- | --- | --- |
| Ticket hybrid | Run-derived disclosure was a JS callback after `LIMIT candidateLimit`; hidden tickets pushed readable ones out of the window. Fixed: `admittedTicket` carries `searchSafeRunSql` inside every arm | `ticket-search-match.ts`, `ticket-search-generator.ts` |
| Ticket keyset | Run-derived disclosure was a JS callback inside a 200-row scan budget; hidden rows spent it. Fixed: `searchProjectTaskPage` composes `searchSafeRunSql` into the keyset `WHERE` before `ORDER BY`/`take` | `project-task-search.ts`, `project-task-search-query.ts` |
| Vector arms (HNSW) | Ordering by `embedding <=> query` with `LIMIT` in the admission statement let an HNSW index return hidden nearest rows before filtering. Fixed: a `MATERIALIZED` CTE computes admitted rows and distances before `ORDER BY`/`LIMIT` | `messages.ts`, `ticket-search-generator.ts`, `native-search-hybrid.ts`, `agent-mail-search.ts` |
| Channels | `readChannelForViewer` per candidate after `take` | `api/src/services/channel-directory.ts:370-379` |
| Documents | Version readability and `filterReadablePages` after the candidate cut | `native-search-hybrid.ts:285-309`, `knowledge-page-search.ts:51-55` |
| Memory | The team filter is a JS filter after the SQL limit, and access is bumped for other-team rows before it | `api/src/routes/thoughts.ts:174-179`; bump `packages/memory/src/search.ts:108-124` |
| `people_search` (UOA) | The roster is read at 100 and filtered in JS: a larger team is silently truncated | `worker/src/run/pa-tools/people.ts:46`, `:62-67` |
| `people_search` (no IdP) | Organisation-wide, not team-scoped, deactivated people included | `people.ts:111-133` |

## 2. The contract

### 2.1 `packages/schemas/src/entity-ref.ts` (built)

```ts
export const OBJECT_KINDS = [
  'agent', 'app', 'board', 'channel', 'computer', 'connection', 'conversation', 'crm_record', 'dashboard',
  'document', 'mail_message', 'mail_thread', 'memory', 'message', 'person', 'project', 'space', 'task_set',
  'terminal', 'ticket', 'trigger',
] as const
export type ObjectKind = (typeof OBJECT_KINDS)[number]
export const OBJECT_KIND_ALIASES = { executor: 'computer' } as const   // old spellings keep parsing
export type EntityRef<K extends ObjectKind = ObjectKind> = { kind: K; id: string; version?: string }
export type CompositeEntityIdParts = {
  mail_thread: readonly [source: string, accountId: string, threadId: string]
  crm_record: readonly [provider: string, objectType: string, recordId: string]
}
export type KindPathTargets = {               // what each destination needs, resolved by the owner
  ticket: { id: string; projectId: string }; document: { id: string; spaceId: string }
  message: { id: string; channelId: string; threadId: string; rootMessageId?: string | null }
  person: { id: string; directChannelId: string | null }; memory: null
  mail_thread: { source: string; accountId: string; threadId: string }
  crm_record: { provider: string; teamId: string; recordId: string; surface: 'customers' | 'businesses' }
  /* …one line per kind */
}
export type KindEntry<K extends ObjectKind> = {
  labelKey: `kinds.${K}`                      // admin `search` namespace
  icon: KindIcon                              // a name in the admin icon registry
  path: KindPathTargets[K] extends null ? null : (target: KindPathTargets[K]) => string
}
export const KINDS: { readonly [K in ObjectKind]: KindEntry<K> } = { /* exhaustive */ }
export const buildEntityPath: <K extends ObjectKind>(kind: K, target: KindPathTargets[K]) => string | null
export const EntityCardSchema = z.object({
  ref: EntityRefSchema, title: z.string().max(300), context: z.string().max(300).nullable(),
  state: z.string().max(64).nullable(), updatedAt: z.string().datetime().nullable(),
  destination: z.string().max(2048).nullable(), visual: EntityVisualSchema.nullable(),
}).strict()
```

Rules carried from [kernel.md](kernel.md): no team and no parent in a
reference; one spelling per kind (`computer`, not `executor`, with the alias);
a composite id is encoded only by `encodeCompositeEntityId`; a reference is a
name, never a grant. `EntityVisual` is `agent | person | app | project | room |
ticket_type`, so the tile needs no full record. The record's sixteen link
destinations equal `buildNessieResourcePath`'s, pinned by
`packages/schemas/src/__tests__/entity-ref.test.ts` until T6 deletes the
switch.

### 2.2 `packages/schemas/src/entity-search.ts` (built): the wire

- `SEARCH_KINDS`: ticket, message, document, channel, project, person, agent,
  app, memory, mail_message, mail_thread, crm_record.
- `GET /api/search?query=&mode=lexical|hybrid&kinds=a,b&limit=&perKind=&cursor=`
  (`EntitySearchQuerySchema`): query 2–200 characters, limit ≤ 50, per-kind
  default 8, and a cursor continues exactly one kind.
- Response (`EntitySearchResponseSchema`): `hits` (card, passage, exact),
  `coverage` (one entry for every `ObjectKind`, in order), `next`.
- Coverage states: `searched` and `partial` (with `more`), `timed_out`,
  `unavailable`, `not_connected`, and `not_offered` with reason
  `outside_search | section_disabled | not_requested`. `partial` says why
  (`remote_admission | some_sources`). Remote kinds add per-source states
  labelled as the viewer knows the account. No counts anywhere.
- A passage names its field (`title`, `body`, `comment`, `custom_field` with
  `label`, `external_key`, `name`, `description`, `subject`, `email`, `role`)
  and is null for a meaning-only match or content that may not be quoted.

### 2.3 `packages/retrieval` (built): the service

```ts
export type SearchViewer = { organizationId: string; teamId: string; userId: string }
export type GeneratorQuery = {
  text: string; lexical: string | null; mode: EntitySearchMode
  embedding: number[] | null; embeddingModel: string | null; exactIds: readonly string[]
}
export type GeneratorRequest = { viewer: SearchViewer; query: GeneratorQuery; take: number; signal: AbortSignal }
export type SearchHit<K extends SearchKind = SearchKind> = {
  card: EntityCard<K>; passage: SearchPassage | null; exact: boolean; basis: SearchHitBasis[K]
}
export type GeneratorOutcome<K> =
  | { state: 'searched'; hits: SearchHit<K>[]; sources?: SearchSourceCoverage[] }
  | { state: 'partial'; reason: 'remote_admission' | 'some_sources'; hits: SearchHit<K>[]; sources?: … }
  | { state: 'not_connected' }
export interface EntitySearchGenerator<K extends SearchKind = SearchKind> {
  readonly kind: K; readonly authority: 'local' | 'remote'; readonly usesQueryVector: boolean
  search(request: GeneratorRequest): Promise<GeneratorOutcome<K>>
}
export type SearchGeneratorSet = { readonly [K in SearchKind]: EntitySearchGenerator<K> | NotOfferedGenerator }
export const searchEntities: (input: {
  viewer; request: { query; mode; kinds?; limit?; perKind?; cursor? }; generators: SearchGeneratorSet
  embedQuery: (text: string) => Promise<number[] | null>; embeddingModel: string | null
  continuation: SearchContinuationCodec; remoteDeadlineMs?: number
}) => Promise<{ query; mode; hits: SearchHit[]; coverage: SearchCoverageEntry[]; next: string | null }>
export const generatorSetOf: (...generators: EntitySearchGenerator[]) => SearchGeneratorSet
```

What `searchEntities` does, in order (`packages/retrieval/src/entity-search.ts`):

1. Normalises the text (NFC), parses exact references (`<kind>:<id>` and bare
   UUIDs, at most five) and builds the lexical query from the remaining words
   with a Unicode-aware tokenizer (`lexical-query.ts`): letters, marks and
   digits in any script, every word a prefix of which **any one** matches, for
   `to_tsquery('simple', …)`. Each words arm orders by the number of distinct
   query words matched, then by its own rank, then by id, so a result with
   every word leads one with some (the X4 baseline lost a recovery to an
   all-words match). **Mode rule:** agent- and program-facing text searches
   (`ticket_search`, `nessie_task_search`, the people/agent/project name
   matcher, and the App Store and Agent Store searches) use `'any'` with
   distinct-word coverage leading; a picker the person types into to narrow a
   list (`GET /api/tasks/search`, `GET /api/projects/search`) passes `'all'`
   explicitly and keeps every word required. `ticket_search` and
   `nessie_task_search` lead their keyset page with coverage and bind the
   coverage anchor and mode into the sealed cursor. The caller-by-caller table
   lives in [search.md](../../../standards/search.md). A one-word query is
   unchanged. A hit has no place to say it matched only some words.
2. Fetches **one** query vector, outside any transaction, only in `hybrid`
   mode and only when an offered generator uses one. The caller's `embedQuery`
   is the shared coalescing cache, which never throws.
3. Runs every offered, requested generator in parallel with `take = offset +
   perKind + 1`. A remote generator gets an abort signal and a deadline
   (4 s); past it the kind is `timed_out`, a thrown provider error is
   `unavailable`, and local results never wait longer. A local generator that
   throws fails the request: a fault, not a fallback.
4. Cuts each kind to its page, interleaves kinds by their own rank with the
   shared `1/(60 + rank)` (`entity-search-merge.ts`), exact matches first,
   ties by `SEARCH_KINDS` order, so a replay is byte-identical. Scores from
   different kinds are never compared.
5. Writes coverage for every kind and seals a continuation for a one-kind
   request with more. The continuation binds kind, offset, page size, mode,
   text, organisation, team, user and a ten-minute expiry; anything else is
   `EntitySearchCursorError` → `400 SEARCH_CURSOR_INVALID`.

`SearchHit.basis` is what a run-facing caller stamps into its consumed-source
sink for exactly the rows it returns. It never reaches a client (the route
strips it). Each kind's owner owns its own line of `SearchHitBasis`.

### 2.4 The admission contract every generator keeps

Written on the interface (`entity-search-types.ts`) and proved per kind:

1. Every candidate query has the viewer's admission in its `WHERE` — the
   selected team first, then the owner's existing read rule — before any
   ordering, limit or rank. A hidden row cannot change which admitted rows
   return, their order, or `more`.
2. Exact ids go through the same admitted query: hidden, other-team and
   missing ids give the same answer and do the same work.
3. Hits are admitted, best first, ties by id, at most `take`. No counts.
4. A card carries only what the viewer may receive; a passage never quotes
   content the viewer could not open (restricted content gets none).
5. Authorise again at materialisation: the card read repeats the admission.
6. Remote generators report source states instead of throwing on a provider
   failure, and never let a hidden match change coverage. If any generator
   (local or remote) throws, `searchEntities` reports that kind `unavailable`
   (a local fault carries `reason: 'search_failed'`), logs the error through
   `onError` without sending its details to the client, and still returns every
   other kind's hits.

For run-derived tickets, one SQL fragment (`searchSafeRunSql` in
`packages/runtime/src/run-disclosure.ts`) backs both `admittedTicket` and
`runIsSearchSafe`: the producing run's room must be a live, standard,
non-system public room of the selected team (DMs, system rooms, soft-deleted
rooms and sibling teams' rooms never qualify, whatever their stored
visibility), with no agent mailbox and no basis on the run or its trigger.
The structural keyset list composes the same fragment before `ORDER BY`/`take`;
`ticketEpicLines` passes its own entitled-reader rule (`ticketRunAdmissionSql`)
so a private room's child tickets remain visible to a member who may read them.

### 2.5 The proof: tickets end to end (built)

- Generator: `packages/team-admin/src/ticket-search-generator.ts`. Admission
  is one SQL fragment repeated in the exact-id query, the words arm, the
  meaning arm and the card read: the viewer's projects in the selected team
  (`listAccessibleProjectIds`, the predicate behind every ticket read), a live
  non-channel-root project, not archived, and for a run-derived ticket the
  search-safe rule of `runIsSearchSafe` (`packages/runtime/src/run-disclosure.ts:180-197`)
  and `canUserReadRunDerivedRecord` (`:61-143`) written in SQL. Words use
  `simple`; meaning uses `task_embeddings`; both fuse through `fuseHybridCandidates`.
- Route: `GET /api/search` in `api/src/routes/search.ts`, gated by the
  `search` section (`api/src/lib/team-section-hook.ts`). The kinds it offers
  are decided once per kind in `api/src/services/entity-search-generators.ts`,
  exhaustive over `SearchKind`; kinds not yet swept say `outside_search`.
- Tests: §6.

## 3. Each generator's adapter

Each generator lives with the package that owns the kind and is built per
request with that owner's authority. Owner-specific narrowing (a channel, a
space, structural ticket filters, a time window) is a constructor argument,
never a service parameter.

### Tickets (T1)

- **Admission:** as built (§2.5). The SQL form excludes a run-derived ticket
  whose room has an agent mailbox, a strict superset of today's mailbox check.
- **Comments in the document:** a stored generated column
  `task_comments.search_vector = to_tsvector('simple', body)` with a partial
  GIN index `WHERE deleted_at IS NULL`. A generated column needs no change at
  the eight comment write sites (`packages/team-admin/src/task-comments.ts:326`,
  `:332`, `:452`, `:488`; `board-source-apply-activity.ts:230`, `:240`, `:301`;
  `ticket-publication-reconcile.ts:62`). A comment arm joins admitted tickets;
  the passage is the comment (`field: 'comment'`). A comment's audience is its
  ticket's: there is no comment audience column (`api/prisma/schema.prisma:3022-3037`),
  and a narrower-audience Jira comment is never imported
  (`docs/standards/ticket-activity.md:334-343`). Update
  `ticket-activity.md:437-439` ("not searched in v1") in the same change.
- **Custom field values:** values live in `Task.fieldValues` JSON
  (`schema.prisma:7940-7945`). Text and number values match through
  `jsonb_to_tsvector('simple', field_values, '["string","numeric"]')`, an
  expression index on `tasks`. Select and multi-select values are option ids;
  a label arm matches the query against `task_field_definitions.options`
  labels of the viewer's projects, then finds tickets by containment on the
  existing `tasks_field_values_gin` index. The passage names the field
  (`field: 'custom_field'`, `label`). User fields are not searched: names are
  UOA's and Nessie keeps no copy.
- **Migration:** the comment column and index, and expression GIN indexes on
  tasks for the `simple` document and the field vector. Created
  `CONCURRENTLY` in its own migration; readers ship in the same release
  because the generated column is filled by Postgres.
- **Deleted:** `textWhere` (`project-task-search.ts:87-96`);
  `searchProjectTasksHybrid` and its file; `/api/tasks/search`'s `mode` and
  `SEARCH_FILTERS_FULLTEXT_ONLY` (`api/src/routes/tasks.ts:201-207`).
  `searchProjectTasks` stays as the structural list and pager; given `text`
  it first asks the generator for up to 200 admitted ids and narrows to them.
  So `ticket_search`, `nessie_task_search` and the pickers keep their filters
  and keyset paging, and there is one text matcher.

### Messages (T2)

- **Owner:** `packages/retrieval/src/messages.ts` becomes the message
  generator (the worker cannot import `api/src/services`). Reach is a
  constructor argument: the person's rooms from today's rule
  (`api/src/services/message-search.ts:78-109`) or the run's
  (`resolveAccessibleChannelIds`). Basis admission keeps its two shapes:
  people fail closed on any basis (`message-search.ts:125-134`); a run uses
  its scope set and `UNRESTRICTED_MESSAGES_ONLY`
  (`worker/src/run/pa-tools/message-search-basis.ts:26`).
- **Words:** `simple`, with a new expression index
  `to_tsvector('simple', content)` beside `messages_content_fts_idx` (baseline
  migration `:39404`), which T2 drops once no reader uses `english`.
- **Card:** author and room as context, the destination from `KINDS.message`.
- **Channels** (same tranche, `api/src/services/channel-directory.ts:342-380`):
  the visibility and membership rule moves into the `WHERE`, replacing the
  per-row `readChannelForViewer` after `take`; the limited card for a
  protected room keeps today's shape.
- **Deleted:** `searchMessages`'s SQL (`message-search.ts:56-245`) and
  `GET /api/messages/search`; the agent's SQL (`agent-messages.ts:65-104`);
  `searchMessageIdsByContent` (`conversation-search.ts:37-80`);
  `buildPrefixTsQuery` (`packages/runtime/src/fts.ts`) and its test. The
  in-channel search (`GET /api/channels/:channelId/messages/search`, used by
  `admin/src/facades/messages/hooks.ts:239` and mobile) stays as a route and
  calls the generator with that channel.

### Documents (T3)

- **Owner:** `packages/knowledge/src/native-search-hybrid.ts`.
- **Admission:** spaces, team and readable versions are already in the SQL
  before the 40-row arms (`native-search-hybrid.ts:77-100`, `:120`, `:141`).
  The version pick that runs after the cut (`:285-309`) moves into the
  selected-version join, so `filterReadablePages` after search
  (`knowledge-page-search.ts:51-55`) is removed rather than relied on.
  Restricted chunks keep no passage (`:58-67`).
- **Words:** chunks carry a generated `english` column
  (`knowledge_page_chunks.search_vector`, baseline `:20639`). Default: keep
  it for step 2 and fix only the query tokenizer (§9 Q1).
- **Known dependency (permissions track, Minis):** a private Documents space
  with explicit members and no `userId` passes the HTTP and tool reads, but
  the retained inference disclosure basis cannot yet trace that exact space.
  Minis owns the fix and its tests. T3's private-space controls use a member's
  own private space (`userId` set) and a protected project's space; any case
  using the explicit-members, no-`userId` shape is labelled as depending on
  Minis's fix.
- **Deleted:** the keyword-mode branch of the shared search for the global
  surface (keyword stays for wikilinks and saved replies), the post-search
  readable-page filter, and the `take: undefined` hydration (§5).

### Memory (T3)

The memory session owns memory's generator and gate (evals D9). The adapter
wraps `searchAndLogThoughts` with the team predicate moved inside its SQL
(today a JS filter after the limit, `api/src/routes/thoughts.ts:174-179`) and
the access bump moved after it. The SQL fusion stays (§9 Q7).

### Agent mail (T4)

- **Owner:** `packages/runtime/src/agent-mail-search.ts:7-47` (runtime takes a
  dependency on `@nessie/retrieval`). One generator over every agent mailbox
  the viewer may read in the team: today's per-mailbox gate
  (`canReadAgentMailbox`, `packages/runtime/src/agent-mailbox-access.ts:68-82`)
  becomes a mailbox-id list resolved before the query, as message reach is.
- **Words** already `simple` (`agent-mail-search.ts:27`, `:38`). `greatest()`
  becomes `fuseHybridCandidates`.

### Connected mail (T4)

- **Owner:** `packages/team-admin/src/connected-mail-unified.ts:108-192` (per-account
  timeout `:22`, `degraded[]` `:24-29`). `authority: 'remote'`.
- **Admission:** the account list is the viewer's own and shared mailboxes
  (`packages/team-admin/src/connected-mail-accounts.ts:31-109`); the provider searches only that
  account, so admission is inside the provider's query by construction.
- **Coverage:** each account becomes a source (`searched`, `timed_out`,
  `unavailable`), labelled with the viewer's own account label; no account
  connected is `not_connected`. The 6 s per-account timeout drops under the
  service's 4 s deadline.
- **Order:** providers return newest first with no score; rank is provider
  order per account, interleaved by the merge.
- **Card:** sender, subject, time, a provider snippet; id
  `encodeCompositeEntityId('mail_thread', [source, accountId, threadId])`.

### CRM through DeepCRM (T4, behind decision D6)

- The only search call is `crm_records_query` with a name filter
  (`api/src/services/comms/crm-records/deepcrm.ts:332-350`), signed as the
  reader (`packages/mcp-manage/src/deepcrm-human-call.ts:63-96`, 10 s timeout).
  Its comment says the filter takes part in DeepCRM's policy admission
  (`deepcrm.ts:337-338`); this repository cannot verify that.
- Default: not offered in step 2 (`outside_search`), per evals D6. T4 records
  CL-B3. If DeepCRM confirms admission inside its query, the generator is one
  file and one line in the route's set, `authority: 'remote'`, `searched`.

### People, agents, apps and projects (T5)

- **People:** a server generator over `listSelectedTeamPeople`
  (`api/src/routes/users.ts:94`), the same UOA directory `GET /api/users` reads,
  matched by NFD-folded name and email in memory (a bounded in-memory read of
  the live roster; no profile copy). `people_search`'s 100-row truncation and
  its unscoped local arm (§1.7) are fixed in the same function.
- **Agents:** `listAgentsForUser` (`packages/team-admin/src/agent-list.ts:157-178`)
  gains a name/role predicate inside its `WHERE`.
- **Apps:** `searchStoreApps` is admitted in SQL already; the `admin` section
  gate moves to the server set (`section_disabled`).
- **Projects:** `listProjectDirectory` is admitted in SQL already
  (`packages/team-admin/src/project-directory.ts:14-46`).

## 4. The consumers

- **Route.** `GET /api/search` (built). T2 removes `/api/messages/search`
  from `search.ts`, the section hook and the public API page
  (`web/src/pages/api.tsx:49`).
- **Admin search UI (T6).** One facade hook, `useEntitySearch(query, mode)`,
  with one key and **one network read per submitted query**. The top bar asks
  local kinds only; the results page asks every offered kind and pages one
  kind with `next`. Cards render through `KINDS`: label, icon, destination,
  and the visual tile through `IdentityTile` and the existing avatars.
  Coverage is shown as one line per unsearched or partial kind.
- **Agent tools.** `message_search` (T2) and `ticket_search` (T1) call
  `searchEntities` through `generatorSetOf`, keep their inputs, presentation,
  confinement (`context.agentKind === 'shared'` project binding,
  `ticket-search.ts:44-50`) and stamp exactly the returned hits from `basis`.
  `people_search` and `agent_list` (T5) call their generators the same way.
- **MCP tools.** `nessie_task_search` (T1) and `nessie_doc_search` (T3) are
  re-pointed in place: names, schemas and output shapes unchanged.
- **Link formatter (T6).** `buildNessieResourcePath` and its switch are
  deleted; its eight callers use `buildEntityPath`. `nessie_link`'s enum is
  generated from the record (with `executor` kept as an accepted alias), and
  `executorId` parses as `computerId`.

## 5. Fixes found on the way

| Fix | Today | Tranche |
| --- | --- | --- |
| Embed outside the transaction in recall | `searchAndLogThoughtsInScopes` opens `BEGIN` (`packages/memory/src/search.ts:476-479`) and embeds inside it (`rankThoughtsInScopes` `:350-356`); `searchAndLogThoughts` likewise (`:515-520` around `:235`). Embed first, then connect | T3 |
| Bound version hydration | `versions: { ...pageInclude.versions, take: undefined }` loads every version with its basis rows for up to 60 pages (`packages/knowledge/src/native-search-hybrid.ts:283`; again `native-search.ts:92`). Load only the candidate and published version ids already known | T3 |
| One `getSpace` per space | `kb_search` reads a space per hit (`worker/src/run/pa-tools/knowledge.ts:161-165`) and again per distinct space (`:191-194`). One map, as `kb_list_task_documents` does (`:353-361`) | T3 |
| Stamp after selecting: attachments | Up to 200 candidate messages are stamped (`worker/src/run/pa-tools/attachments.ts:111-121`) before at most 20 files are chosen (`:134-138`) | T2 |
| Stamp after selecting: recall | Lineage and versions are stamped in `recallMemories` (`worker/src/run/execute/memory.ts:434-454`) before packing drops some (`:487-515`); standing facts already stamp after packing (`:503-510`) | T3 |

## 6. Checks that fail if a copy returns

Built in the contract commit:

| Check | File |
| --- | --- |
| Record exhaustive; label keys; link-destination parity; ref round-trips; request parsing | `packages/schemas/src/__tests__/entity-ref.test.ts` |
| Coverage for every kind, interleave and caps, exact first, one vector, remote deadline and failure, partial and not connected, continuation binding, one-kind sets | `packages/retrieval/test/entity-search.test.ts` |
| Unicode tokenizer, operators stripped, exact references | `packages/retrieval/test/lexical-query.test.ts` |
| Hidden twins (other project, other team, private run, archived) that outscore on words and meaning change nothing; a boundary page shows no `more`; removing every twin leaves the response byte-identical; exact hidden/other-team/missing ids answer alike with a matched allow; the team boundary both ways for an admin; Czech and German queries; a misspelling carried by the meaning arm | `api/test/entity-search-route-db.test.ts` |
| `/api/search` sits behind the `search` section | `api/test/team-section-access.test.ts` |

Added by the tranches, all ordinary tests in the step's PR:

| Check | Tranche |
| --- | --- |
| **One network read per submitted query**: mount the top bar and the results page with a counting fetch; one `/api/search` per settled query and none of the nine old routes | T6 |
| **Sweep guard**: a test that reads the repository and fails on `useUsers(` or `useAgents(` in `facades/search`, `to_tsvector('english'` or `buildPrefixTsQuery` in any search path, `textWhere`, `searchProjectTasksHybrid`, `SearchMarkerSubject`, `SEARCH_SECTION_ORDER` or a `switch (input.kind)` in `resource-links.ts` | T6 (each tranche adds its own patterns as it deletes) |
| **Per-kind coverage publication**: an exhaustive `Record<SearchKind, { fields; arms; authority }>` in `entity-search.ts`, rendered as a table in `docs/standards/search.md` and the agent tools' descriptions; a test holds each generator's passages to its declared fields and the table to the record | T6, each tranche fills its line |
| Hidden-row invariance (O-H) and exact-id parity per kind, with a matched allow | each tranche |
| Stamp-only-returned-rows regressions for `attachments.ts` and `memory.ts` (DC-H5) | T2, T3 |

Eval cases each tranche must pass ([evals/](evals/README.md); request-only,
run on the frozen banks):

| Tranche | Cases |
| --- | --- |
| T1 tickets | TK-F1–F10, TK-U1, TK-H1, TK-H5, TK-J8 (route), O-H, O-U |
| T2 messages, channels | CH-F1–F10, CH-H1–H4, CH-U1–U2, DC-H5 (attachments) |
| T3 documents, memory | DC-F1–F10, DC-H1, DC-H5 (memory), DC-U1, DC-U3, D9 memory card and O-H |
| T4 mail, CRM | ML-F1–F7, ML-H1–H3, ML-U1–U4; CL-B3; CL-F2, CL-U1–U3 only if D6 is in |
| T5 people, agents, apps, projects | PT-F1, PT-F2, PT-F4, PT-H1, PT-H2, AG-F1–F6, AG-H1, AG-U1 |
| T6 UI, links | TK-O2, TK-J2, CH-J1, CH-J3, DC-J2, DC-J3, ML-J1, ML-J2; the one-read test; Playwright before and after |

## 7. Tranches

T0 is this commit. T1–T5 run in parallel from it; T6 starts from the
integration branch once T1–T5 have landed. Each tranche owns its files; the
two shared files below are edited one line per kind.

| Tranche | Owns | Depends on | Focused checks |
| --- | --- | --- | --- |
| T1 Tickets | `packages/team-admin/src/{ticket-search-generator,project-task-search,project-task-hybrid-search}.ts`, `api/src/services/tasks.ts` (search only), `api/src/routes/tasks.ts` (search route), `api/src/mcp/tools/task-search.ts`, `worker/src/run/pa-tools/ticket-search.ts`, a new migration, `docs/standards/ticket-activity.md` | T0 | `@nessie/team-admin` typecheck and tests; `test:api:component` for tasks and MCP task search with `DATABASE_URL`; worker ticket tool tests; `pnpm lint:migrations` |
| T2 Messages, channels, attachments fix | `packages/retrieval/src/messages.ts`, `api/src/services/message-search.ts`, `api/src/routes/search.ts`, `api/src/services/channel-directory.ts` (search), `worker/src/run/pa-tools/{agent-messages,conversation-search,attachments}.ts`, `packages/runtime/src/fts.ts`, a new migration, `web/src/pages/api.tsx` | T0 | retrieval, API messages and channel directory, worker `unit-*`/`db-*` for those tools |
| T3 Documents, memory, three fixes | `packages/knowledge/src/{native-search-hybrid,native-search}.ts`, `api/src/services/knowledge-page-search.ts`, `api/src/mcp/tools/document-search.ts`, `worker/src/run/pa-tools/knowledge.ts`, `packages/memory/src/search.ts`, `api/src/routes/thoughts.ts`, `worker/src/run/execute/memory.ts` | T0; the memory session reviews | knowledge, memory, `mcp-doc-search-versions-postgres`, worker recall DB tests |
| T4 Agent mail, connected mail, CRM | `packages/runtime/src/agent-mail-search.ts`, `packages/team-admin/src/connected-mail-unified.ts`, a DeepCRM generator file | T0 | runtime, team-admin connected mail, an injected slow provider for ML-F2 |
| T5 People, agents, apps, projects | `api/src/routes/users.ts` (search arm), `packages/team-admin/src/{agent-list,project-directory}.ts`, `packages/mcp-manage/src/apps/app-search.ts`, `worker/src/run/pa-tools/{people,agent-placement}.ts` | T0 | team-admin, mcp-manage, worker people tests; a >100-member roster fixture |
| T6 UI, links, publication | `admin/src/facades/search/*`, `admin/src/components/features/search/*`, `admin/src/pages/SearchPage.tsx`, `admin/src/layouts/admin-shell/TopBarSearch.tsx`, `admin/src/i18n/locales/*/search.json`, `packages/schemas/src/{resource-links,entity-search}.ts`, `packages/runtime/src/builtin-navigation-tools.ts`, `worker/src/run/nessie-resource-link.ts` and the eight formatter callers, `docs/standards/search.md`, nessie.works/docs, release note | T1–T5 | `pnpm test:admin:component` for search, the one-read test, `pnpm lint:translations`, `pnpm lint:navigation-surfaces`, Playwright journeys (local only) |

Shared, one line per kind: `api/src/services/entity-search-generators.ts`
(the route's set) and `SearchHitBasis` in `packages/retrieval/src/entity-search-types.ts`.

Which tranche deletes which old path:

| Old path | Deleted by |
| --- | --- |
| `useGlobalSearch`'s nine reads, the people and agent filters, `searchKeys`' per-family keys | T6 |
| `SearchMarkerSubject`, `TYPE_GLYPH`, `SEARCH_SECTION_ORDER`, `GlobalSearchResults`, `search.json` `sections` | T6 |
| `buildNessieResourcePath`'s switch and `nessie_link`'s hand-written enum | T6 |
| `GET /api/messages/search`, `searchMessages`'s SQL, the agent's message SQL, `searchMessageIdsByContent`, `buildPrefixTsQuery`, the English message index | T2 |
| `textWhere`, `searchProjectTasksHybrid`, `/api/tasks/search` semantic mode | T1 |
| SQL `1/(60+rank)` copies (messages T2, tickets T1), agent mail's `greatest()` (T4) | T1, T2, T4 |
| Channel search's per-row read after `take` | T2 |
| Documents' post-search readable filter; memory's post-limit team filter | T3 |
| `CandidateGenerator` (`packages/retrieval/src/candidates.ts`), unused | T0 (done) |

## 8. The stop condition

[phases.md](phases.md): if tail latency, remote work or coverage regresses
against step 0, ship the server merge of today's families and the agent fix
without new generators.

Measured with the step 0 harness (`search-reads.mjs`, a fresh fixture,
production admin build) at the T6 head:

| Measure | Step 0 (`a8aa75e0ba`) | Pass |
| --- | --- | --- |
| Reads per top-bar query | 11 | 1 |
| Reads on the results page | 27 | 1 plus one per "more" pressed |
| Server time, p95 over the bank | the slowest of the parallel reads, from Server-Timing | `/api/search` p95 ≤ that, local kinds only |
| Remote work | none (mail and CRM were not in search) | only on the results page; at most one provider call per connected account, under the 4 s deadline; local results never wait for it |
| Coverage | the nine families | all nine still searched, plus comments, field values and mail |

What ships if it trips: `GET /api/search` composing today's nine readers as
generators unchanged apart from their admission-after-limit fixes (§1.7), the
admin's one read, and `message_search`/`ticket_search` re-pointed. Comments,
field values, mail and the `simple` migrations wait.

Where it is most likely to trip, found while tracing:

1. **Document words.** Moving documents to `simple` needs a second generated
   column over `knowledge_page_chunks`, the largest text table. Hence §9 Q1.
2. **Unindexed `simple` expressions.** The proof's ticket words arm computes
   `to_tsvector('simple', …)` per admitted row; at most one team's tickets,
   but unindexed until T1's migration. The message arm would scan far more:
   T2's index is a precondition, not an optimisation.
3. **People over 100.** The UOA roster read is capped at 100
   (`people.ts:46`); a server search over a larger team needs UOA paging or a
   query parameter, which is UOA's change.
4. **Memory's team filter** is in SQL functions owned by the memory session;
   moving it inside the query is a migration of those functions.
5. **Connected mail adds remote work** that step 0 never had, which is why the
   top bar asks local kinds only.

## 9. Open questions, each with a default

1. **Lexical configuration.** Default: `simple` for tickets, messages, comments
   and field values (new indexes in T1 and T2); documents keep their stored
   `english` column in step 2 with the Unicode tokenizer fixing the query side;
   agent mail is already `simple`. Measured on CH-B2, TK-B3 and DC-B2.
2. **The mode toggle.** Default: keep `lexical`/`hybrid` (today's
   `fulltext`/`semantic`), default `lexical`, and decide removal only on the
   measurement in Q1.
3. **Comments searchable by every ticket reader.** Default: yes; a comment's
   audience is its ticket's, and opening the ticket already shows it.
4. **DeepCRM.** Default: out (evals D6) until CL-B3 confirms admission inside
   its query; then `searched`, never "partial pending". This differs from
   [overview.md](overview.md) decision 4's "partial and labelled"; the evals
   default is the later one.
5. **Message destination.** Default: the canonical
   `buildChannelMessagePath` (what agents already emit). A search hit for a
   top-level message then opens its reply view rather than the feed position;
   T6 verifies CH-J1 and, if the message is not in view, fixes the route, not
   the formatter.
6. **Remote kinds in the top bar.** Default: local kinds only per keystroke;
   remote kinds on the results page.
7. **Memory's SQL fusion.** Default: stays. The recall benchmark measured it,
   and `fusion.ts` records that message and document fusion have not been.
8. **Ticket text with structural filters.** Default: up to 200 admitted text
   matches, then the filters and keyset order (§3 tickets).
9. **Run-derived tickets in agent-mailbox rooms** are excluded from search
   (fail closed). Default: accept.
10. **Remote trackers** (TK-U2, TK-U3) are `ticket_search_remote`'s, not a
    search kind. Default: recorded at baseline only.
11. **Pasted Nessie links as exact references.** Default: T6 adds the
    inverse of each record path (`parseEntityPath`) and the service treats a
    parsed link like `<kind>:<id>`.
12. **Timing equivalence (D7).** Default: reported for ranked search, gated
    only for exact-id reads.
