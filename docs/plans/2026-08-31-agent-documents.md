# Agent documents — the docs an agent keeps for itself

**Status:** implemented — access, disclosure, provisioning, the structural
prompt block, document streaming restriction, and the agent Documents tab now
ship as one KB extension.
**Date:** 2026-08-31
**Related:**
[2026-08-31-agent-tables.md](2026-08-31-agent-tables.md) (agent-owned typed
rows; this design reuses its ownership/visibility verdicts),
agent to-dos
([2026-08-31-agent-todos.md](2026-08-31-agent-todos.md) — the Designer-tab and
audience-superset patterns),
[2026-08-30-agent-scopes-personal-team-global.md](2026-08-30-agent-scopes-personal-team-global.md)
(`Agent.visibility` — landed; private visibility is part of the shared
agent-audience predicate),
[2026-08-29-people-and-their-agents.md](2026-08-29-people-and-their-agents.md)
(ownership = stewardship, landed),
[2026-08-13-live-document-streaming/overview.md](../done/2026-08-13-live-document-streaming/overview.md)
(the compose/edit primitive this design rides),
[2026-08-11-viewer-scoped-agent-knowledge.md](2026-08-11-viewer-scoped-agent-knowledge.md)
+ [2026-08-11-disclosure-boundaries-build.md](2026-08-11-disclosure-boundaries-build.md)
(the provenance rules every read/write here obeys).

## The idea

An agent should be able to **author and keep its own documents** — working
notes, reference material, drafts, research digests, its own SOP prose — and
re-read them across runs. The agent writes them, edits them, and organizes
them; the people who can see the agent can read them (and edit them, like a
colleague's shared notebook); a private agent's documents stay exactly as
private as the agent. This is the prose sibling of agent tables ("tabulate
facts you'll filter and count") and agent to-dos ("deterministic checklists"):
**document what you'll re-read, maintain, or hand to a colleague; remember
impressions; tabulate facts; check off steps.**

## 0. The verdict first: this is a Knowledge Base extension, not a new store

The task asked whether agent documents are an extension of the KB or a
sibling store. The code answers it. Verified against `main`, 2026-08-31
(three parallel sweeps: KB model + tools, ownership/visibility predicates,
streaming/memory/disclosure):

**Everything a "document" needs already exists in the KB, agent-shaped:**

- **Versioning** — `KnowledgePageVersion` is append-only with
  `versionNumber`, `changeComment`, and per-revision
  `authorType ∈ {user, agent}` + `authorId` (`schema.prisma:4160`). Agents
  and humans already interleave revisions on one page; `restoreVersion`
  exists.
- **Agent authorship** — every agent write already stamps
  `('agent', agentId)`: `resolveAuthor` in
  `worker/src/run/pa-tools/knowledge-write.ts` deliberately decouples
  authorship from the access principal.
- **Agent privacy hooks** — `privateToAgentId` on `KnowledgeSpace`,
  `KnowledgePage`, and (denormalized) `KnowledgePageChunk`;
  `KnowledgeSpaceMember.agentId` grants a space to an agent; and
  `packages/knowledge/src/access.ts` already treats
  `space.createdBy === agent.id` as an explicit agent grant — an
  agent-created space is *de facto* agent-owned today.
- **The write primitives** — `kb_document_compose` (streaming markdown →
  `kind: 'file'` page + Attachment through the one `FileService`),
  `kb_document_edit` (`{find, replace}` deltas), `kb_draft_write`,
  `kb_file`, `kb_publish_request`. All are plain builtins available to every
  agent (none is `personalAssistantOnly` or `requiresExplicitGrant`).
- **The read primitives** — `kb_search` (hybrid lexical+vector over
  `knowledge_page_chunks`, access-filtered inside the SQL via
  `readableSpaceIdsSqlForViewer` + `chunkPrivacyWhere`), `kb_page_read`,
  `kb_list` — each already feeding the disclosure sink through
  `recordKnowledgeSpaceRead` (`worker/src/run/pa-tools/knowledge-basis.ts`).
- **The per-principal home-space precedent** — `ensureMyDocsSpace`
  (`api/src/services/knowledge-provisioning.ts`): one advisory-locked,
  idempotent, metadata-tagged private space per user. The agent edition of
  this function is most of phase 1.
- **The human surface** — the knowledge workspace UI, which Rule zero itself
  cites as the reuse exemplar ("as the project Docs tab reuses the knowledge
  workspace").

A separate agent-doc store would have to re-implement every row of that list
— a second version model, a second chunk/embedding pipeline, a second
FileService wiring, a second streaming save handler, a second reader UI. The
streaming machinery sweep confirmed the recorder lanes, scanners, edit
tracker, SSE events, and the entire admin popup are destination-agnostic, but
the KB coupling points (`document-stream.ts` mode switch, `RunDocumentSession`
columns, `readMarkdownDocument`, the target bar) mean a new store still pays a
generalization tax for zero functional gain. The agent-tables plan already
drew this boundary from the other side: *"Not a second knowledge base.
Documents and files stay in KB."* Same rule, read forward: **agent documents
are KB pages in an agent-owned space.** The shipped extension adds the
ownership fact and derives its audience from the one agent-visibility predicate.

(Also for clarity: `document_read` from the task brief is unrelated — it
greps the repo's own `docs/**/*.md` from disk
(`worker/src/run/content-tools.ts`); it plays no role here.)

## 1. What exists today — the load-bearing facts

Beyond §0, the facts this design composes with, each verified:

- **Agent visibility is entitlement through channels plus ownership.**
  `listAgentsForUser` / `isAgentVisibleToUser` / `isAgentAccessibleToActor`
  (`packages/workspace-admin/src/agent-list.ts:31`, `access-checks.ts:54,88`)
  = bound into a channel the viewer can see OR stewarded
  (`buildVisibleAgentWhere`'s live-membership + `parentAgentId: null` arm); org
  owners see every non-system **workspace** agent. `Agent.visibility`
  (`workspace | private`) is live, and `buildVisibleAgentWhere` owns both the
  reach arms and the private-owner fence. This design, like to-dos, gates every
  read through that one predicate, so a private agent's documents are owner-only
  without a second document-specific audience rule.
- **KB space access** (`packages/knowledge/src/access.ts`): user arm =
  creator / org-visibility / project membership / explicit
  `KnowledgeSpaceMember`; `private` and `channel`/`team` visibilities admit
  users only by explicit membership. Agent arm = `restricted` tier denies
  outright, then explicit grant (`privateToAgentId` / `createdBy` /
  membership), then binding-derived reach. The SQL mirror is
  `native-search-access.ts`.
- **Publish discipline**: agent-authored pages land `draft`; direct publish
  by an agent is 403 at the API; `kb_publish_request` creates the
  `ApprovalRequest`. The one exception: `kb_document_compose` into a
  `visibility: 'private'` space auto-publishes, because the requesting
  person is the only reader and just watched it stream.
- **Disclosure**: every KB read records the space's scope via
  `scopeForVisibility` into `ConsumedSourceSink`; `computeReplyBasis`
  subtracts destination-implied scopes; `agent-message.ts` stamps the rest.
  An empty basis means unrestricted — the read carries the obligation.
  `privateToAgentId` is deliberately *not* a basis scope (basis vocabulary
  describes audiences of people). Containment constrains memory recall only.
- **Memory is a different substance.** `thoughts` are system-written
  (consolidation job, user-message capture), sentence-grained, implicitly
  recalled top-5 truncated to 220 chars, never agent-addressable — there is
  **no** `memory_*` tool at all. Documents are the deliberate, stable,
  whole-artifact counterpart. §7 states the boundary for tool descriptions.
- **A known gap, inherited and named**: the document stream lanes publish
  `stream.document.start/meta/delta/edit` with **no `runReplyIsRestricted`
  gate**, unlike `stream.delta` and the thinking lane, and the
  bootstrap route is gated by thread membership only. A document composed
  after the run consumed a privileged source streams in full to every thread
  viewer today. §5 makes closing this part of this work.

## 2. The model — one new fact, everything else reused

### 2.1 `KnowledgeSpace.ownerAgentId` and the per-agent home space

```prisma
// KnowledgeSpace gains:
ownerAgentId String? @map("owner_agent_id") @db.Uuid   // FK → agents, ON DELETE RESTRICT
ownerAgent   Agent?  @relation("AgentDocsSpaces", fields: [ownerAgentId], references: [id], onDelete: NoAction)
@@index([organizationId, ownerAgentId])
```

- A space with `ownerAgentId` set is an **agent-owned space**: the agent is
  its proprietor, and its human audience is derived from the agent at read
  time (§4). One agent gets one *home* space (plus folders inside it), but
  the column is a general fact, not a singleton rule — a later feature may
  let an agent own more than one.
- **The home space** is provisioned by `ensureAgentDocsSpace(agentId)` —
  the `ensureMyDocsSpace` pattern verbatim: advisory-locked on
  `(agentId, 'agent_docs')`, idempotent, `name: '<Agent name> — Documents'`,
  `metadata: { agentDocs: true }`, `createdBy: agentId`, and crucially
  **`visibility: 'private'` with no `userId`**. That visibility is the
  fail-closed floor: no *existing* user-side arm admits anyone (the creator
  arm compares against an agent id; `private` admits only explicit members),
  so if any future read path composes the old predicates and forgets the new
  arm, an agent's documents are invisible rather than public. The new arm
  (§4) is the sole widener. A CHECK keeps the shape honest:
  `owner_agent_id IS NULL OR visibility = 'private'`.
- **No data migration is needed for the removed `privateToAgentId` stamp.**
  Agent documents had not reached production before this correction, so there
  is no durable provisioned-home population to repair. Leaving that field's
  existing semantics untouched avoids widening unrelated machine-private
  spaces; every future agent home is created with `ownerAgentId` only.
- **Provisioned lazily at run setup**, not at agent creation: when a run's
  toolset includes any KB write tool, run setup does one indexed SELECT for
  the agent's home space and creates it only if absent (so agents that never
  run never mint rows). The resulting space id feeds the structural prompt
  block (§3). Sub-agent (`spawn_subtask`) children get **no home of their
  own**; they read and write the parent's (§4).
- **The PA gets no agent-docs space.** PA-authored documents already belong
  to the person: the PA writes with the owner's principal into the owner's
  **My Docs** — the same "PA artifacts belong to the person, not the
  singleton" verdict agent-tables reached. The ensure function refuses
  `systemManaged` rows; nothing else changes.
- **Steward is read through the agent, never copied.**
  `Agent.ownerUserId` is one JOIN away via the new FK, so the docs space has
  no `owner_user_id` column: transfer of the agent moves its documents'
  stewardship automatically, and there is no second copy to drift. (This
  deliberately diverges from agent-tables, which copies `owner_user_id` at
  creation; tables did so to get a composite tenancy FK on a table with no
  agent FK requirement. Here the agent FK exists anyway, so the copy would
  be a second statement of one fact. If the team prefers symmetry with
  tables, copying is workable — but then transfer must update it, which is
  new machinery. Read-through is recommended.)

### 2.2 A document is a `KnowledgePage`, unchanged

No new page-level entity, column, or kind:

- **Markdown documents** (the primary shape) are `kind: 'file'` pages with
  `.md` attachments — exactly what `kb_document_compose` produces, watchable
  live, editable by deltas, versioned per revision.
- **Rich-text pages** via `kb_draft_write` work identically; an agent that
  prefers HTML pages over markdown files loses only the live-streaming
  popup.
- **Folders** are what they already are: a `document` page with children;
  `kb_file` reorganizes. No collections table.
  *2026-09-16: superseded.* A folder is now its own `KnowledgePageKind`,
  `folder` — no version, never published, never indexed — and neither
  `metadata.folder` nor "has children" means folder any more. `kb_file` still
  reorganizes, and there is still no collections table. See
  [the Finder plan](2026-09-16-documents-finder-ui/data-and-api.md) §1.
- **Versioning, labels, wikilinks, annotations, chunks/search** — all
  inherited untouched. Humans commenting on an agent's doc use the existing
  `kb_comment_*` machinery, and the agent reads those comments back with the
  same tools.

Inside an agent-owned space the two agent-authorship guards relax
coherently: `kb_file`'s "only draft pages you authored" check and the
draft-reset-on-update behaviour keep their current semantics everywhere
else, but in the agent's own space the agent is the proprietor — see §5 for
exactly which publish rules change and which do not.

### 2.3 What is deliberately NOT built

- **No new store, no new page entity, no `agent_documents` table.** (§0.)
- **No second streaming stack** — `kb_document_compose`/`kb_document_edit`
  are already the primitive; no `docs_compose` fork of the recorder.
- **No new tool family** (§3) — the `kb_*` tools already speak this domain;
  a parallel `docs_*` vocabulary would be the TabBar defect for tools.
- **No stored audience copy** — never materialize "who can see the agent"
  into `KnowledgeSpaceMember` rows; the audience is computed at read time
  (the tables `inherit` rule; a synced copy is the drift machine both
  sibling designs reject).
- **No per-document agent ACLs** in v1 — the space is the unit of agent
  ownership; `privateToAgentId` on individual pages elsewhere keeps its
  current meaning and current non-use by tools.

## 3. How agents use their documents — tools reused, addressing added

The tool surface is the existing one. What is new is that the agent can
*address* its home without inventing a spaceId, plus the ownership-aware
behaviour of each tool inside it:

- **A structural prompt block** (facts from run setup, never message
  content — the research-routing-block precedent): *"Your documents live in
  space `<id>` ('<name>'). Use `kb_list`/`kb_search` to review them,
  `kb_document_compose` to write a new one, `kb_document_edit` to revise."*
  Rendered only when the toolset actually includes those tools. The handoff
  builders' rule applies verbatim: the id is injected; the model never
  guesses one.
- **`kb_document_compose` / `kb_draft_write`** into the home space: create as
  today (agent-authored version, FileService bytes, streaming popup). Publish
  semantics in §5.
- **`kb_document_edit`** — unchanged; the base-document read records the
  space scope exactly as it does now (`knowledge-edit.ts:71`).
- **`kb_page_read` / `kb_list` / `kb_search`** — unchanged; the home space
  simply appears among the readable set once the access arm (§4) exists.
  `kb_search` may take `spaceId: <home>` to search only its own notes.
- **`kb_file`** — inside the agent's own space, the agent may reorganize
  *any* page there (its proprietorship), not only its own drafts; elsewhere
  the existing draft-only rule stands.
- **`kb_comments_list` / `kb_comment_*`** — how the agent reads feedback
  humans left on its docs, unchanged.

`agentId` never comes from arguments anywhere in this design — the home
space resolves from the run context, and every other space is reached
through the ordinary viewer gates. An agent can no more touch another
agent's home than it can today: the other space is `private` and the agent
holds no grant (unless a human deliberately added a
`KnowledgeSpaceMember.agentId` row — which remains the sanctioned,
human-only cross-agent sharing mechanism).

## 4. Visibility and permissions — the audience is the agent's audience

### 4.1 Reads: one new arm, delegating to the one predicate

**Product rule:** whoever can see the agent can read its documents. Same
sentence as tables and to-dos, implemented the same way — by composing the
shared agent-visibility predicate consumed by `workspace-admin`, never
restating it:

- **Single visibility definition** (`packages/db/src/agent-visibility.ts`):
  `buildVisibleAgentWhere` owns channel-derived reach, live top-level
  stewardship, and the private-owner fence. `listVisibleAgentIdsForUser`
  resolves that complete fragment to ids. `listAgentsForUser`,
  `isAgentVisibleToUser`, KB access, and publication-alert revalidation all
  compose it, so the agent page and its documents cannot drift. The package is
  safe to import from knowledge because its Prisma client stays lazy and it has
  no knowledge dependency.
- **TypeScript** (`packages/knowledge/src/access.ts` `loadUserViewer` /
  `canReadSpace`): `loadUserViewer` resolves the shared fragment once into
  `SpaceViewer.visibleAgentIds`; the pure, synchronous `canReadSpace` admits
  an agent-owned space only when that set contains its `ownerAgentId` (or the
  person has an explicit space grant). This keeps database IO out of the
  predicate while making list, detail, and document access depend on one
  definition. Org owners' route-only `includeUnbound` widening remains outside
  the shared member fragment.
- **SQL and Prisma mirrors** (`native-search-access.ts`
  `readableSpaceIdsSqlFor*`, `packages/db/src/knowledge-space-visibility.ts`):
  the human search arm receives the already-resolved `visibleAgentIds` set as a
  bound UUID array, and the owning-agent/parent arm is mirrored for agent
  search. `visibleKnowledgeSpaceWhere` is composed by `visibleUserAlertWhere`
  for durable knowledge alerts and by `push-surface-presence` before a client
  records a knowledge-space push-suppression surface. This keeps `kb_search`,
  human KB search, alerts, and foreground push suppression honest without a
  post-filter.
- **Agent-side** (`loadAgentViewer`): the owning agent passes via the
  existing `createdBy === agent.id` grant already; add
  `space.ownerAgentId === agent.id || space.ownerAgentId === agent.parentAgentId`
  so subtask children read and write the parent's home (mirroring tables'
  "owning agent + its spawn_subtask children"). Other agents reach it only
  through an explicit `KnowledgeSpaceMember.agentId` row a human created.

### 4.2 Writes: humans edit like colleagues, structurally bounded

The product brief says humans can *edit* an agent's documents, following the
agent's visibility. Adopted, with the KB's own knobs:

- **Default: write follows read.** Anyone who passes the §4.1 read arm may
  edit (their revisions stamp `authorType: 'user'` — the version history is
  the shared-notebook audit trail). This matches the to-dos stance that an
  agent's working material is deliberately more open than its
  `systemPrompt`, and the same warning ships in the UI copy: these documents
  are visible to everyone who can see the agent — no secrets.
- **The steward can narrow it**: the existing `writeRestricted` flag on the
  space ("public read-only, private write") flips writes to
  explicit-grant-only — meaning the agent (proprietor), its children, and
  explicitly added members. Surfaced as one switch on the Documents tab,
  gated like other agent configuration (org owner in v1; widens to the
  steward when people-and-their-agents phase 3 lands its entitlement
  decision — not pre-empted, same as to-dos).
- **The agent's own writes** are governed by the same `canWriteSpace` it
  passes today as proprietor; nothing new.

### 4.3 Private agents, deactivation, lifecycle

- A **private agent's** docs space is readable by its owner alone — not by
  construction of a parallel rule but because the §4.1 arm delegates to the
  mirror pair, which the agent-scopes work narrows. The `visibility:
  'private'` floor means even a bug in the new arm fails closed.
- **Owner deactivation**: `buildVisibleAgentWhere`'s live-membership
  re-derivation makes a deactivated steward lose sight exactly as they lose
  the agent; the scopes plan's pause-private-agents carve-out needs nothing
  extra here.
- **Agent deletion does not exist** (the honest register in
  people-and-their-agents); the FK is `NoAction` so if deletion ever lands,
  the docs space's fate is a decision that change must take explicitly, not
  a cascade surprise.

## 5. Disclosure — a doc must not widen what the agent consumed

Two directions, both owned by this design:

### 5.1 Reading agent docs feeds the sink (the standing obligation)

`recordKnowledgeSpaceRead` maps spaces through `scopeForVisibility`, and an
agent-owned space breaks that mapping: its stored visibility is `private`
with **no `userId`**, which maps to `null` — silently unscoped, the exact
fail-open defect class AGENTS.md names. So the same change that adds the
access arm extends the basis bridge, beside the reader as always.

The original audience-superset proposal — record nothing for a workspace
agent — was **refuted in review**. There are live paths where an agent-authored
message reaches a channel that does not make that agent visible: a
`spawn_subtask` child posts as itself into its parent's thread, the PA rolling
watch writes agent-authored status into shared channels, and workflow
`message_send` accepts a target channel without requiring a binding. Empty
basis on any of those paths would publish an agent's document content to
people outside the document audience. Stamping only `{user, steward}` was also
rejected because it needlessly withholds shared-agent notes from entitled
colleagues.

What shipped is the exact audience:

- an agent-owned space records `{scopeType: 'agent', scopeId: ownerAgentId}`;
- `resolveDisclosureViewer` carries `agent:<id>` for every agent returned by
  the shared `listVisibleAgentIdsForUser` predicate, so the existing pure
  set-containment `viewerSatisfiesBasis` needs no special case;
- a reply destination implies every agent bound to that channel. The binding
  ids are loaded once into the run context, keeping `runReplyIsRestricted`
  synchronous and monotone per streamed delta; a tool post resolves the
  bindings of its own target channel rather than reusing the run's;
- `privateToAgentId` remains untranslated because it restricts a machine
  reader, while `ownerAgentId` names a human audience: whoever can see the
  agent.

This is exact in both directions: the routine bound-agent read subtracts to an
empty basis and remains streamable/searchable, while an unbound cross-channel
post retains `agent:<id>` and fails closed.

### 5.2 Writing agent docs must not launder a privileged read

An agent that consumed a scoped source mid-run and then composes a document
into its home space would otherwise copy restricted material into a wider
audience — the doc itself carries no basis stamp (documents are not
messages). An adversarial review **refuted** the original draft-as-consent-gate
design: KB reads do not gate `KnowledgePage.status`. `mapPage` exposes the
latest version, list metadata retains its attachment id, version download gates
only on space access, and `kb_page_read` falls back to `latestVersion`. A draft
would therefore disclose the restricted body and attachment to the exact wider
agent audience it was meant to withhold from.

- **Refuse before writing when the audience is too wide.** For an agent-owned
  destination, compose and edit compute consumed scopes minus what the
  document's audience implies. If the remainder is empty — the common case —
  compose auto-publishes and a published page's edit republishes as before. If
  it is non-empty, the tool refuses in actionable words *before* it writes an
  attachment, page, or version. It tells the model to write a version without
  that material or choose a destination whose audience already has access; it
  never names the restricted source contents. This is provenance, not
  redaction: without a per-page basis, there is no honest draft or review
  half-measure. Existing attachment-cleanup handling remains the failure-path
  guarantee once storage has begun.
- **The document audience implies its agent and organization scopes.** Every
  person who can see an agent is a live member of that agent's organization, so
  `agent:<ownerAgentId>` and `organization:<organizationId>` subtract. It does
  not imply a particular project or team: visibility can come through another
  binding or stewardship, neither of which grants that specific project/team.
  The destination channel remains irrelevant because the document persists
  outside that room.
- **Close the streaming gap in the same phase.** The document stream lanes
  gain the `runReplyIsRestricted(context)` gate that `stream.delta` and the
  thinking recorder already have, and the session bootstrap route checks the
  run's `runBasisScope` against the viewer — because with agent docs the
  compose volume grows and the pre-existing hole (§1) gets strictly worse.
  This fix is not agent-docs-specific; it repairs `kb_document_compose`
  everywhere, and lands here because this design is what widens the blast
  radius.
- **Edits inherit both rules**: `kb_document_edit` already records the read;
  when its proposed version would widen access, it refuses and leaves both a
  draft and a published existing version unchanged.

## 6. The human interface

**Phase-2 implementation note (2026-08-31).** The browser and API share one
`KnowledgeSpaceResponse` contract, including `ownerAgentId`, so doorway fields
cannot silently disappear at the boundary. A deep link resolves the displayed
space by its detail endpoint when that space is absent from the scoped/capped
navigation list; write affordances therefore follow the displayed space's
verdict. Comments continue to follow read access, while access-list and
`writeRestricted` administration are limited to the space creator,
organisation owners, and service actors at both the UI and route. Agent
visibility does not widen knowledge access: the per-agent route returns an
explicit unreadable state for a visible agent whose space the caller cannot
read, and the tab explains that state instead of mounting a workspace that can
only fail. `ownerAgentId` is populated end to end by the domain record and
native mapper, so the shared browser/API contract carries the live doorway fact
without a sibling dependency.

### 6.1 The owning surface: a Documents tab on agent detail

A **"Documents" tab joins `AgentDetailTabs`**
(`edit | activity | sub-agents | tools | messages | documents`, alongside
the proposed to-dos and tables tabs) — and per Rule zero check 4 it is **the
existing knowledge workspace component parameterized by space**, exactly as
the project Docs tab already reuses it. Not a new tree, not a new reader,
not a new editor. Behaviour:

- Content resolves through a thin per-agent sub-resource
  (`GET /api/agents/:agentId/docs` → the home space id), gated by the exact
  two-layer pattern the to-dos routes take: `isAgentAccessibleToActor` →
  404 `AGENT_NOT_FOUND`, then the knowledge workspace's own space gates do
  the rest (one predicate chain, §4.1, so tab and tools can never disagree).
  An agent with no home space yet renders an honest empty state, not an
  eager provision.
- Editing uses the KB's existing page editor and file viewer; human edits
  version with `authorType: 'user'`. The `writeRestricted` switch and the
  space's member list (the human-only cross-agent/cross-person sharing
  mechanism, §3) render here for those entitled to manage them.
- The live-compose popup already opens from the channel feed; a document
  being written to the home space is watchable exactly as any KB compose is.

### 6.2 In-context doorways (rule zero, second half)

- The KB workspace itself: an agent-owned space **lists among the viewer's
  spaces** (it passes the same predicate), named "<Agent> — Documents", so
  people find agent notes where they already look for documents; opening it
  deep-links back to the agent.
- The agent's own voice: the prompt block makes "I keep notes on this — see
  my documents" a natural reference, and pasted page links resolve through
  the ordinary KB link handling.
- The existing basis/source affordances name a doc a reply drew on, as they
  do for any KB read.

## 7. Documents vs memory vs to-dos vs tables — the line agents are told

Stated in tool descriptions and the Designer copy, because the four
substrates now coexist:

| Substrate | Written | Grain | Retrieval | Use it for |
|---|---|---|---|---|
| **Memory** (`thoughts`) | by the system, post-hoc | one sentence | implicit recall, top-5, truncated | impressions, preferences, outcomes |
| **Documents** (this design) | by the agent, deliberately | whole versioned artifact | explicit `kb_search`/`kb_page_read` | notes, drafts, reference prose, digests you'll re-read or hand over |
| **To-dos** | Designer or agent-proposed | ordered steps, structural status | injected verbatim | checklists and SOPs *executed* step by step |
| **Tables** | by the agent via typed tools | typed rows | deterministic queries | facts you'll filter, count, join, share |

Memory stays the ambient substrate (no agent tool exists and none is added
here); a document is what the agent writes when it *decides* something is
worth keeping in re-readable form. An SOP's *prose rationale* is a document;
its *executable steps* are a to-do template; the *dataset* behind it is a
table.

## 8. New vs reused

| Need | New | Reused |
|---|---|---|
| The owned home | `KnowledgeSpace.ownerAgentId` (+ index + CHECK), `ensureAgentDocsSpace`, lazy run-setup provision | `KnowledgeSpace`/`KnowledgePage`/`KnowledgePageVersion`/chunks — untouched; `ensureMyDocsSpace` pattern; `metadata` tagging |
| Audience = agent's audience | shared `packages/db` visibility builder + preloaded viewer ids + one read arm in `access.ts` and each SQL/alert mirror | `listAgentsForUser`/`isAgentVisibleToUser` consume the same builder; `visibility:'private'` remains the fail-closed floor |
| Agent authoring | structural prompt block naming the home space; proprietor relaxation of `kb_file` in own space | `kb_document_compose`/`kb_document_edit`/`kb_draft_write`/`kb_file`/`kb_search`/`kb_page_read`/`kb_list`/`kb_comment_*` — no new tool family; the whole streaming stack |
| Human editing | `writeRestricted` + member management surfaced on the tab | KB editor, version history with `authorType`, annotations, `KnowledgeSpaceMember` (users *and* agents) |
| Disclosure | agent-owned-space branch in the basis bridge; basis-aware refuse-before-write on compose/edit saves; `runReplyIsRestricted` gate on document stream + bootstrap | `ConsumedSourceSink`/`computeReplyBasis`/`scopeForVisibility`; existing attachment cleanup on persistence failures |
| Human surface | Documents tab entry in `AgentDetailTabs`; `GET /api/agents/:agentId/docs` | knowledge workspace component (parameterized, the project-Docs precedent); `TabBar`; two-layer route gate |

**Deliberately not built:** a second document store or streaming stack, a
`docs_*` tool family, stored audience copies, per-document agent ACLs, an
agent-initiated sharing/widening
(humans manage space membership), a Designer on/off switch (documents are a
base capability like the KB tools already are — a deployment gates via
ordinary tool policy; revisit with tables' identical open question).

## 9. Phased path

Each phase ships with its surface and doc updates in the same turn;
migrations additive only.

**Build status (updated 2026-09-23):** the implementation keeps the provisioning helpers in
`@nessie/knowledge`, leaving the API service as a thin re-export for its
unchanged callers. Creation, clone, a human opening Documents, the Knowledge
root repair and run admission all use the advisory-locked ensure, which keeps
one private agent-owned home and a complete `AGENTS.md` / `personality.md`
pair. A projectless legacy agent uses the organisation's invisible
shared-channel root as the Knowledge storage envelope rather than borrowing
the viewer's ambient project; its live agent audience remains the authority.
Spawned children use their parent's home and inherit the parent's exact
run snapshot; the Personal Assistant remains in the person's My Docs. The
prompt injects the resolved home id/title when the default read trio
(`kb_list`, `kb_search`, `kb_page_read`) is present, and advertises compose/edit
only when those write tools are actually resolved.

1. **The owned space + access + safety (implemented).** `ownerAgentId` migration + CHECK;
   `ensureAgentDocsSpace` + lazy provision; the read arm in TS and SQL
   (delegating to the shared DB builder); the basis-bridge branch (with the §5.1 send_message
   verification settled and recorded); the basis-aware refuse-before-write
   decision;
   the prompt block. Agents can now keep, re-read, and search their
   documents through the existing tools, and entitled humans already reach
   them through the KB workspace — the capability is human-reachable on day
   one.
2. **The Documents tab (implemented).** The per-agent route, the parameterized knowledge
   workspace on agent detail, doorway naming ("<Agent> — Documents"),
   `writeRestricted` + member management placement, no-secrets copy.
3. **Stream restriction gate (implemented 2026-08-31).** `runReplyIsRestricted` on the document
   lanes and the bootstrap route (repairs the pre-existing KB gap
   product-wide). Ordered after 1–2 only because it is independent and
   benefits all composes; teams may land it first. The durable lane remains
   complete for save byte-equality and authorized reconnects; list/detail apply
   the shared run-basis reader before loading target names or chunks, and the
   recorder stamps that run basis before a restricted session becomes
   bootstrap-readable rather than waiting for the final reply.
4. **Refinements with real use:** proprietor ergonomics (`kb_file`
   relaxation if not already in 1), steward-widened template of write
   permissions when people-and-their-agents phase 3 decides entitlements,
   and later cross-agent document refinements. The `agent:` basis scope itself
   shipped in phase 1c because the audience-superset premise was false.

Phase 1 is independently shippable and delivers the product sentence by
itself.

## 10. Recorded decisions

1. **Write default:** write follows read for an agent home. `writeRestricted`
   is the explicit narrowing switch; access administrators retain its settings
   doorway even after the switch removes ordinary content writes.
2. **Search inclusion:** agent documents appear in organization-wide KB search
   for entitled viewers. A future noise-control facet may narrow discovery, but
   must not alter the visibility rule.
3. **Ownership transition:** do not backfill `ownerAgentId` from `createdBy`.
   An agent-created project space is not necessarily that agent's home; only
   `ensureAgentDocsSpace` writes the typed ownership fact.
4. **Availability:** the capability is default-on with the existing KB tools;
   ordinary tool policy remains the deployment gate.
5. **Quota:** document bytes use `FileService` accounting and the organization
   `Budget.storageLimitBytes`; there is no per-agent page or space cap.
6. **PA artifacts:** the system-managed PA has no agent-documents home. Its
   authored documents belong in the effective user's My Docs, while PA presence
   policy continues to withhold owner-private capability outside that user's DM.
7. **Naming:** the shipped surface is **Documents**, and homes are named
   `<Agent> — Documents`.
