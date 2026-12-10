# The kernel: registry and entity reference

Part of [the ontology proposal](overview.md). This file defines what is
declared, where, and what is derived from it. Shapes are sketches: field names
are proposals, the obligations are the point.

## Where it lives

| Package | Holds | May import |
| --- | --- | --- |
| `packages/schemas` | `EntityRef`, kind ids, wire shapes for cards and packs | nothing of Nessie's |
| `packages/ontology` (new) | `defineObjectType`, `defineLinkType`, `defineAction`, `defineEvent`, `defineInterface`, the registry, the rules | `@nessie/schemas` only |
| `packages/ontology-read` (new) | `resolveEntities`, `relatedEntities`, `searchEntities`, `contextPack`, `describeKind` | `@nessie/ontology`, `@nessie/db`, `@nessie/retrieval`, and each kind's reader from the package that already owns it |
| Owning packages (`team-admin`, `knowledge`, `team-data`, `comms-*`…) | One registration file per kind binding the declaration to that package's existing predicate and reader | as today |

The split keeps the registry free of database code so the admin can import it
(labels, icons, link names, path templates) without server dependencies, the
way `@nessie/schemas` exports `TOOL_CATEGORIES` today.

One declaration per file, as `packages/schemas/src/internal-events/` does, so
no file approaches the 500-line cap and a new kind is a new file plus one line
in the index.

## The eight primitives

Taken from [D's minimal kernel](research/d-literature-operational-ontologies.md#a-minimal-ontology-kernel),
cut to what Nessie needs.

| Primitive | What it is | Declared in |
| --- | --- | --- |
| Object type | A durable thing a person or agent names: ticket, document, person, customer | code; team tables through data |
| Property | A named, typed characteristic with a stable id | code for core, data for team-defined |
| Link type | A typed, directed connection between two object types, with an inverse name | code |
| Interface | A small contract several kinds implement: assignable, discussable, attachable, schedulable, has-lifecycle | code |
| Role | A time-bounded classification a thing plays in a relationship: customer, assignee, owner, approver | a link type flagged `role` |
| Action type | A verb with typed input, effect, authority, approval and one handler | code |
| Event type | A fact that happened, referencing one or more things | code |
| Object set | A bounded list of references produced by a filter, search or expansion | a value, never stored |

Two things are deliberately **not** primitives: permissions (they stay in the
existing predicates) and tool categories (they stay a picker index, see
[actions](actions-and-events.md#what-category-stops-doing)).

Relationship objects — a deal, an assignment, a membership, an employment —
are object types whose links point at their participants. A bare edge is for a
connection with no lifecycle of its own.

## The entity reference

```ts
// packages/schemas/src/entity-ref.ts
export type EntityRef = {
  kind: ObjectKind        // closed vocabulary, derived from the registry
  id: string              // the kind's own id; composite ids are encoded by the kind
  version?: string        // only where a kind is versioned (a document version id)
}
// string form: `ticket:6a1f…`, `document:9c2e…@<versionId>`, `crm_record:<object>.<record>`
// MCP resource form: `nessie://ticket/6a1f…`
```

Rules:

1. **No team in the reference.** The selected team is the session's claim or
   the run's channel team. "A team id named in a request body or query never
   replaces the selected team"
   ([team model](../../standards/team-model.md#how-it-is-enforced)). A
   reference to a sibling team's thing resolves exactly as a missing one does.
2. **No parents in the reference.** A ticket's route needs its project and a
   document's needs its space ([E §5](research/e-actions-tools-events.md)).
   The server resolves them; the caller never supplies them. This removes the
   `nessie_link` patch and the "take the boardId from ticket_board_read"
   prose in tool descriptions.
3. **Composite identity is the kind's business.** A CRM record is addressed by
   provider, object and record under the team's selected authority; a
   connected-mail message by source, account and message. The kind declares
   `encodeId` and `decodeId`; nothing else parses an id.
4. **A reference is a name, not a grant.** Holding one proves nothing; every
   use resolves it under the caller's authority.
5. **One spelling per kind.** `ticket` (storage stays `Task`), `document`
   (storage stays `KnowledgePage`), `person` (storage stays `User`), `computer`
   (storage stays `Executor`). The six document names and the
   `ticketId`/`taskId`/`id` split collapse to one.

### What each existing scheme becomes

| Today | Count | Becomes |
| --- | --- | --- |
| `buildNessieResourcePath({ kind, id, …parents })` | 16 kinds, 7 need parents | Stays as the path formatter; callers get the destination from the kind's reader, which resolves parents for this viewer |
| Global search result kinds | 9 | `EntityCard[]` from `searchEntities` |
| Mention entities | 2 (`user`, `agent`) | Any kind declared `mentionable` |
| `Favorite.targetType/targetId` | 3 | Any kind declared `starrable`; column stores the kind id |
| `UserAlert` subject columns | 28 nullable subject ids (plus 2 actor ids), 29 kinds | Columns and the alert destination contract stay; an alert gains an optional reference only where opening that thing is the right action. See [phases](phases.md#phase-7--additive-references-for-alerts-favourites-and-files-m) |
| Consumed-version receipts | 8 kinds | `EntityRef` with `version` plus hash; the receipt keeps its extra fields |
| Message reference lists | 3 (`documents`, `email`, `crm`) | `EntityRef[]` |
| Message metadata keys per presentation | 28 | One `refs: EntityRef[]` beside the presentation payload |
| Attachment owner columns | 7 outgoing | Columns stay; owner arm handling is generated from the registry |
| Dashboard embed targets, grant resources, grant subjects | 2, 3, 6 | `EntityRef` |
| Outcome artifacts | 4 kinds | `EntityRef` |
| Audit `resourceType`/`resourceId` | about 109 literal strings | Kind ids from the registry; a lint ratchet stops new literals |
| Realtime scopes | 8 | Unchanged as fan-out addresses; payloads carry `refs` |
| Tool id parameters | 126 names | `ref` fields typed by kind |

Counts are from [A §3](research/a-domain-model.md),
[E §5](research/e-actions-tools-events.md) and
[F §0](research/f-extensibility-links-search-ui.md).

## Object type

```ts
// packages/ontology/src/objects/ticket.ts
export const ticket = defineObjectType({
  kind: 'ticket',
  labelKey: 'ontology.kinds.ticket',          // seven admin locales, gated
  storage: { model: 'Task' },                 // or { external: 'deepcrm' } / { teamData: true }
  interfaces: ['assignable', 'discussable', 'attachable', 'hasLifecycle'],
  properties: {
    title:  { type: 'text',   search: 'lexical+vector' },
    status: { type: 'select', filter: true },
    assignee: { type: 'reference', to: ['person', 'agent'] },
  },
  extensions: 'ticket_fields',                // where team-defined properties attach
  mentionable: true, starrable: true,
  home: 'project board',                      // Rule zero check 1, as data
  doorways: ['related panel', 'search', 'chat ticket list', 'alert'],
})
```

The declaration carries no database code. The owning package binds one
function per **operation**, and that function returns what this viewer may
receive — not a list of ids for someone else to load:

```ts
// packages/team-admin/src/ontology/ticket-reader.ts
// `readTicketCards` is a new, thin name over the ticket's existing reads
// (`packages/team-admin/src/task-access.ts`); `scopeForVisibility` exists.
registerObjectReader(ticket, {
  // Admission and projection in one call, by the owner. Each item carries
  // only the admitted fields, the destination this viewer may open, and its
  // source proof (basis scope, private lineage, version and hash).
  cards: (viewer, ids, operation) => readTicketCards(viewer, ids, operation),
  body:  (viewer, id, range, sink) => readTicketBody(viewer, id, range, sink),
  candidates: ticketCandidates,     // admission inside the candidate query
})
```

The first draft of this proposal split this into `readable(ids)` followed by a
viewer-independent `card(row)`. The adversarial review showed why that is
wrong ([B1](reviews/astra-adversarial-review.md)): a readable id does not say
which fields, version or destination the viewer may receive. A reader of a
published document and a reader of its draft get different titles. A board
shared into another team opens at the recipient's doorway, not its project
path. A CRM record is a remote, person-attributed projection with no local
row. And two queries leave a revocation window between them.

Obligations, each enforced by the rules test:

| Obligation | Why |
| --- | --- |
| `cards` takes a viewer whose selected team is required, and returns only items of that team | The team is checked before every other arm ([team model](../../standards/team-model.md#how-it-is-enforced)) |
| `cards` is the kind's existing read for that operation, or wraps it with inputs and result intact | One enforcement, not two. The test compares rendered fields, destination, errors and provenance against the kind's HTTP route for a matrix of viewers, including published-only and share-only readers — not a boolean |
| Each item carries its scope from the shared `scopeForVisibility` (`packages/memory/src/scopes.ts`) | "resolve a source's scope with the shared `scopeForVisibility` rather than a second mapping beside your reader" ([disclosure](../../standards/disclosure-boundaries.md)) |
| A card is metadata only, at most about 40 tokens rendered | Descriptors first, bodies on request |
| The destination is resolved for this viewer, parents included | A reference alone must open the thing, at the doorway this viewer has |
| `home` and at least one `doorway` are named | Rule zero check 1 becomes a compile-time field |
| A missing and an unreadable id are indistinguishable, in content and in what work is done | "A refused sibling-team id answers exactly as a missing one does" |
| Exceptional entry points stay where they are | Shared-board recipients, supervision, mail-trigger confinement and other narrow readers keep their own isolated code paths; the registry covers the ordinary read first and adds an operation only with its owner |

### The first kinds

A kind joins the registry when a shipped slice needs it and its owner provides
the reader. The likely order:

| Wave | Kinds |
| --- | --- |
| first slices | ticket, document, message, customer_conversation, crm_record |
| 1 | project, board, space, channel, conversation, person, agent, file, contact, mail_thread, mail_message, ticket_comment, calendar_event, run |
| 2 | table, table_row, dashboard, trigger, computer, coding_session, memory, skill, app, connection |
| later | newsletter campaign, outbox item, form, finance documents, payroll — each with its area's owner |

[A](research/a-domain-model.md#1-object-type-inventory) counts 232 first-class
kinds in 37 clusters. Most never need registering: the bar is "a person or an
agent refers to it from somewhere else".

## Link type

```ts
export const ticketDocuments = defineLinkType({
  id: 'ticket.documents',
  from: 'ticket', to: 'document',
  inverse: { id: 'document.tickets', labelKey: 'ontology.links.document.tickets' },
  source: { join: 'TaskDocumentLink', from: 'taskId', to: 'pageId' },
  weight: 0.8,          // expansion prior, 0–1
  fanout: 20,           // per-node cap when expanding
})
```

| `source` | Meaning | Stored where | Examples |
| --- | --- | --- | --- |
| `fk` | A column on the `from` row | The existing column | `ticket.project`, `ticket.assignee`, `message.conversation`, `document.space` |
| `join` | An existing link table | The existing table | `ticket.documents`, `ticket.customer_conversations`, `document.links_to` (`knowledge_page_links`), `ticket.labels` |
| `content` | A structured reference inside content: a mention, a ticket list in a message, a reference field on a ticket | `entity_links`, projected in the content's own write | `message.mentions`, `message.presents`, `ticket.field_references` |
| `asserted` | A link a person or an agent made deliberately | Deferred. It needs one owning writer, an audience, a retraction and review lifecycle and a surface before anything is stored | "related to", "blocks", "duplicate of" |
| `identity` | Two representations denote one real thing | Nothing new. The existing assignment tables and their canonical writer, read live as a `join` | `contact ↔ crm_record` through `CommsContactRecordLink`, sender identities through `CommsContactIdentity` |
| `external` | The owning service answers | Nowhere in Nessie | DeepCRM relations |

`fk`, `join` and `external` edges are **virtual**: the registry knows how to
ask for them in both directions, and nothing is copied. This is the
ontology-based-data-access shape, and what Fabric IQ and the semantic-layer
products do ([D §1](research/d-literature-operational-ontologies.md)). The
reverse direction needs an index on the far column;
[A §2](research/a-domain-model.md#explicit-links-and-backlinks) lists the
three that are missing today (`TaskBoardPlacement` by board,
`BoardSharedResource` by page, `User.avatarAttachmentId`).

### `entity_links`: the one new table

For content references only: a structured reference inside a message, a
comment or a ticket field has no reverse index today, so "where is this
presented or mentioned" has no answer. The table holds references and
metadata, never content. Identity links are not stored here (they have an
owner already), and asserted and cross-database links are deferred
([S1, S5](reviews/astra-adversarial-review.md)).

| Column | Notes |
| --- | --- |
| `id`, `organization_id`, `team_id` | Team is required and indexed first |
| `link_type` | Registry id; no CHECK (a registry change must not need a migration, as with tool categories) |
| `from_kind`, `from_id`, `to_kind`, `to_id` | No foreign keys: the pair is polymorphic, as `agent_triggers.scope_ref` is |
| `source_kind`, `source_id`, `source_version`, `source_hash` | The message, comment or field value the edge was read from. Unique on `(source_kind, source_id, link_type, to_kind, to_id)` so a replay cannot duplicate, and a new source version replaces the old one's rows |
| `recorded_at` | When Nessie wrote it |
| `created_by_kind`, `created_by_id` | Provenance |

Indexes: `(team_id, from_kind, from_id, link_type)` and
`(team_id, to_kind, to_id, link_type)`.

Rules:

- **A projection, never an authority.** It follows the `message_embeddings`
  contract: written in the transaction that writes its source, fenced by the
  source version and hash, and removed with its source
  ([embeddings](../../standards/embeddings.md)). A sweep under `withSweepLock`
  ([work durability](../../standards/horizontal-scaling/work-durability.md))
  claims its work and records progress; the lock alone does neither.
- **An edge is admitted only when both ends and its source, at the applicable
  version, are readable** to the viewer, and that admission happens before
  ordering, limiting or counting ([retrieval](retrieval.md#related)).
- **Deletion is deletion.** When a message, comment, ticket or person's
  content is deleted, forgotten or erased, its edges are removed in the same
  lifecycle write. Nothing here is kept as history; history is the source's
  own journal.
- **Access loss is immediate and separate from deletion.** A removed member
  stops seeing edges because every read is admitted live, not because rows
  were purged.
- **No model-suggested links.** Every row comes from a structured reference a
  person or an agent put in content. Meaning is still the model's to judge;
  the reference is a structural fact.

## Interfaces and roles

An interface lets one tool, one panel or one query work over several kinds
without a shared table.

| Interface | Implemented by | Gives |
| --- | --- | --- |
| `assignable` | ticket, checklist step, customer conversation, follow-up | "open work of person P" across kinds |
| `discussable` | ticket, document, customer conversation, mail thread | comments or a conversation, uniformly listed |
| `attachable` | message, ticket, comment, document, mail message | files in, "where is this file used" out |
| `schedulable` | calendar event, reminder, trigger, ticket with a due date | one "what is coming" read |
| `hasLifecycle` | ticket, run, campaign, approval | state, and state-change events |

Keep the list short: add an interface only when a surface or a tool uses it
across at least three kinds.

A role is a link type flagged `role: true` with optional validity: `customer
of`, `assignee of`, `owner of`, `approver of`, `member of`. "Customer" is never
a kind: a person or a company plays it in a relationship
([D §4](research/d-literature-operational-ontologies.md)).

## Code versus data

| Declared in code | Stored as data |
| --- | --- |
| Core object types and their readers | A team's tables (each table is a team object type) |
| Link types | A team's ticket fields, table columns, CRM fields (definitions with stable ids and versions) |
| Action and event types, authority, approval, idempotency | Labels, descriptions, synonyms a team gives its own types |
| Interfaces | Content-reference edges |

The boundary is behaviour: anything that changes authorization, a transaction,
indexing or a migration is code. A team may add a field and say how it
displays and filters; it may not supply a predicate or SQL
([D](research/d-literature-operational-ontologies.md#registry-in-code-versus-registry-in-data)).

`ontologyFor(team)` returns the core registry plus that team's definitions,
read through adapters over the stores that already hold them
([surfaces](surfaces.md#team-defined-structure)). A run pins the registry
version it started with, as it pins its context policy today.

Two builds overlap on one database during a blue-green swap, so **a new kind
or link type ships its readers one release before anything writes it**
([horizontal scaling](../../standards/horizontal-scaling/overview.md)). An
older replica that meets an unknown kind id treats the reference as missing.

## The rules test

Modelled on `internalEventRuleViolations`. `pnpm lint` fails when any entry:

- has no bound reader, or a reader whose `cards` omits destination or source
  proof;
- declares no `home` or no `doorway`;
- lacks a label in any admin locale;
- names a storage model another entry already names;
- is `mentionable` or `starrable` without a `search` generator;
- (link type) has no inverse name, no fan-out cap, or names an unknown kind;
- (action) has no effect, no authority, or an input that names a thing by a
  bare string id instead of a typed reference;
- (event) carries a free-text field in its stored summary.

And one ratchet in the root `eslint.config.js`, beside the egress and
horizontal-scaling blocks: a new `switch` or `if` chain over kind literals
outside the registry is an error, with today's offenders on an allowlist that
only shrinks (`getAlertLink`'s roughly 170 lines, the search result marker, the
favourite target mapping, `buildNessieResourcePath`).

## What `describeKind` returns

One read answers "what is a ticket here, and what can I do with it" for a
person's screen, an agent and an MCP client alike:

```json
{
  "kind": "ticket",
  "properties": [{ "id": "status", "type": "select", "options": ["…"] },
                 { "id": "fld_7c1", "label": "Renewal date", "type": "date", "source": "team" }],
  "links": [{ "id": "ticket.documents", "to": "document" },
            { "id": "ticket.customer_conversations", "to": "customer_conversation" }],
  "actions": [{ "id": "ticket.assign", "effect": "write", "approval": "none" }]
}
```

It replaces the per-surface asymmetry in which the Personal Assistant can set
a custom field and an MCP client cannot read its definition
([F §1.3](research/f-extensibility-links-search-ui.md)).

A field label, a private table's name and an action on a hidden thing are
themselves data ([S3](reviews/astra-adversarial-review.md)). So `describeKind`
with no target returns static, public syntax only: core properties, link
names, action ids. Team-defined properties and available actions are returned
only for one admitted thing or destination — `describe(ticket:<id>)` asks the
project that owns that ticket, under the caller's current grant — and whether
an option is actionable is decided by the real operation, not by search
visibility.
