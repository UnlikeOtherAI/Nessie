# The kernel: kind vocabulary, reference and owner readers

Part of [the ontology proposal](overview.md). This file defines the contracts
the steps in [phases.md](phases.md) rely on. Shapes are sketches: field names
are proposals, the obligations are the point.

## Where it lives

| Place | Holds |
| --- | --- |
| `packages/schemas/src/entity-ref.ts` | `ObjectKind` (a closed union), `EntityRef`, `EntityCard`, and one exhaustive `Record<ObjectKind, KindEntry>`: label key, icon, path formatter |
| The package that already owns each kind (`team-admin`, `knowledge`, `comms-*`…) | That kind's reader: admitted cards, body, search candidates, related groups |
| `packages/retrieval` | `searchEntities` and `relatedEntities`, which call the owners' readers |

There is no registry package. The first draft proposed `packages/ontology`
with eight primitives, a rules test and a lint ratchet; three reviews pointed
out that an opt-in registry is satisfied by not registering
([second round](review-response.md#second-round-what-stays-broken)). An
exhaustive record over a closed union cannot be skipped by its consumers: a
kind added to a search hit, a message presentation or the link formatter does
not compile until the record has it.

What the record does **not** do: it does not make a kind's routes, tools,
worker lifecycle or feature flags appear. Those cost what they cost today.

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

### What shares the vocabulary, and what does not

| Scheme today | Afterwards |
| --- | --- |
| Global search result kinds (9) | Replaced by `ObjectKind` and `EntityCard` in the search sweep |
| `buildNessieResourcePath` kinds (16, 7 needing parents) | The kind switch is replaced by the record; a card carries its destination, so a caller no longer supplies parents |
| Message presentations (`taskListPresentation.taskIds` and its siblings) | A reference beside the presentation payload, projected to `entity_links` for the reverse read |
| Tool id parameters (a ticket is `ticketId`, `taskId` or `id`) | One name per verb as that verb goes through the verb sweep; old names keep parsing |
| Consumed-version receipts (8 kinds) | **Stay.** A receipt binds a hash and a source kind; it is not a pointer |
| Realtime scopes (8) | **Stay.** A scope selects recipients |
| Attachment owner columns (7) | **Stay.** An owner arm enforces access |
| `UserAlert` subject columns and `getAlertLink` | **Stay.** An alert opens an action, not always a thing |
| Mentions (2 kinds), favourites (3 kinds), dashboard targets, outcome artifacts, audit resource types | **Not addressed** by this plan |

Counts are from [A §3](research/a-domain-model.md),
[E §5](research/e-actions-tools-events.md) and
[F §0](research/f-extensibility-links-search-ui.md).

## Object type

A kind is an entry in the exhaustive record plus a reader in the package that
owns it:

```ts
// packages/schemas/src/entity-ref.ts
export const KINDS = {
  ticket: { labelKey: 'kinds.ticket', icon: 'ticket', path: ticketPath },
  document: { labelKey: 'kinds.document', icon: 'document', path: documentPath },
  // … every ObjectKind, or this does not compile
} satisfies Record<ObjectKind, KindEntry>
```

The declaration carries no database code. The owning package binds one
function per **operation**, and that function returns what this viewer may
receive — not a list of ids for someone else to load:

```ts
// packages/team-admin/src/ticket-reader.ts
// `readTicketCards` is a new, thin name over the ticket's existing reads
// (`packages/team-admin/src/task-access.ts`); `scopeForVisibility` exists.
export const ticketReader: KindReader<'ticket'> = {
  // Admission and projection in one call, by the owner. Each item carries
  // only the admitted fields, the destination this viewer may open, and its
  // source proof (basis scope, private lineage, version and hash).
  cards: (viewer, ids, operation) => readTicketCards(viewer, ids, operation),
  body:  (viewer, id, range, sink) => readTicketBody(viewer, id, range, sink),
  candidates: ticketCandidates,     // admission inside the candidate query
}
```

The first draft of this proposal split this into `readable(ids)` followed by a
viewer-independent `card(row)`. The adversarial review showed why that is
wrong ([B1](reviews/astra-adversarial-review.md)): a readable id does not say
which fields, version or destination the viewer may receive. A reader of a
published document and a reader of its draft get different titles. A board
shared into another team opens at the recipient's doorway, not its project
path. A CRM record is a remote, person-attributed projection with no local
row. And two queries leave a revocation window between them.

Obligations, each covered by that kind's own tests:

| Obligation | Why |
| --- | --- |
| `cards` takes a viewer whose selected team is required, and returns only items of that team | The team is checked before every other arm ([team model](../../standards/team-model.md#how-it-is-enforced)) |
| `cards` is the kind's existing read for that operation, or wraps it with inputs and result intact | One enforcement, not two. The test compares rendered fields, destination, errors and provenance against the kind's HTTP route for a matrix of viewers, including published-only and share-only readers — not a boolean |
| Each item carries its scope from the shared `scopeForVisibility` (`packages/memory/src/scopes.ts`) | "resolve a source's scope with the shared `scopeForVisibility` rather than a second mapping beside your reader" ([disclosure](../../standards/disclosure-boundaries.md)) |
| A card is metadata only, at most about 40 tokens rendered | Descriptors first, bodies on request |
| The destination is resolved for this viewer, parents included | A reference alone must open the thing, at the doorway this viewer has |
| A missing and an unreadable id are indistinguishable, in content and in what work is done | "A refused sibling-team id answers exactly as a missing one does" |
| Exceptional entry points stay where they are | Shared-board recipients, supervision, mail-trigger confinement and other narrow readers keep their own isolated code paths; a reader covers the ordinary read first |

### Kinds, in the order the steps need them

| Step | Kinds |
| --- | --- |
| Search sweep | the nine search already returns: agent, app, person, project, channel, message, document, memory, ticket; plus mail thread and CRM record |
| Related sweep | customer conversation |
| Later, only with a step that uses it | everything else |

[A](research/a-domain-model.md#1-object-type-inventory) counts 232 first-class
kinds in 37 clusters. Most never need an entry.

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

## What is not in the kernel

Each of these was in an earlier draft and is cut; the reasons and what would
reopen each are in [phases.md](phases.md#what-is-cut-and-what-would-bring-it-back).

- Interfaces and roles. `assignable` would have had two local kinds, not
  three: a checklist step has no assignee column and a follow-up is a remote
  record.
- Action and event types as registry primitives.
- A property vocabulary over team-defined fields, and `describe`.
- A rules test and a lint ratchet over kind literals.
- Asserted links, identity edges and cross-database edges.

Code versus data is therefore simple: the kind vocabulary is code. A team's
own fields and tables stay in the stores that hold them today and are not
presented through this layer.

Two builds overlap on one database during a blue-green swap, so a new kind
ships its readers one release before anything writes a reference to it
([horizontal scaling](../../standards/horizontal-scaling/overview.md)).
