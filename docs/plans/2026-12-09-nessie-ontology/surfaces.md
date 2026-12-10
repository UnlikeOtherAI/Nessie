# Surfaces: what people see, and the admin's data layer

Part of [the ontology proposal](overview.md). Evidence for "today" is
[research report F](research/f-extensibility-links-search-ui.md). Interface
work follows [the UI design skill](../../../skills/ui-design/SKILL.md) and
[the design system](../../standards/design-system.md); this file names the
surfaces and their data, not their pixels.

Nobody sees the word "ontology". People see **Related**, **Search**, a preview
when they point at a name, and links that open the right place.

## Rule zero, applied

Each capability below names its home and its doorways, is scoped by entitlement
inside the selected team, and is one component reused across kinds.

| Capability | Home | Doorways |
| --- | --- | --- |
| Related things | The **Related** panel on a thing's own page | Ticket dialog, document side panel, customer page, person page, file viewer, conversation details |
| Preview | The peek | Any pill, mention, search result, alert row, link in a message |
| Open by reference | The thing's own page | Every pill, every card in a message, every alert, a pasted link |
| Search across kinds | `/search` | The search field in the shell, every picker, the agent's `find` |
| A person's work | `/people/:userId` | Any `IdentityTile`, a mention, an assignee chip |
| Activity around a thing | The Activity group in Related | A "what changed" line on a document or ticket header |
| Agent work on a thing | The Agent work group in Related | The run's own activity row |

## Three primitives

They join `TabBar` and `IdentityTile` in `admin/src/components/primitives/`.

### `EntityPill`

One inline token for any reference: icon by kind, title, state where the kind
has one. It takes a reference and nothing else. Its data is the card from
`POST /api/entities/resolve`, read through the shared card cache, so a message
with twelve references makes one request.

It replaces the roughly 33 chat surface components' own link rendering and the
per-kind chips, one area at a time. A reference the viewer cannot read renders
as plain "unavailable" text with no kind and no title: an unreadable thing and
a missing one look the same.

### `EntityPeek`

Pointing at or pressing a pill opens a small preview: the card, up to three of
its most relevant related groups as counts, and Open. No shared preview exists
today: a calendar event has its own hover card and a document's note
highlights open a card; no other kind has one. On a phone it is a sheet through the one overlay framework
([navigation](../../navigation/overview.md)).

### `RelatedPanel`

One component, parameterised by a reference. It renders the groups
`relatedEntities` returns, each collapsed to a count and three rows, each with
"Show all" that pages inside the panel. Group names come from link type labels
in the registry, translated in every admin locale.

Every element names a decision: a row is something to open; a count is whether
to look. No telemetry, no scores, no empty groups.

First placements, each closing a gap F lists:

| Placement | Groups that are new to a person |
| --- | --- |
| Ticket dialog | The customer behind a linked conversation (the conversation line itself exists today); presented in (messages); mentioned in; agent work |
| Document side panel | Tickets that link it; mentioned in; table rows that reference it |
| Customer page | Tickets from their conversations; mail threads; documents; table rows |
| Person page | Open tickets across boards; conversations they handle; documents they own or last edited |
| File viewer | Where this file is used |
| Calendar event | The project, conversation or document it is about, once events can carry a reference |

## Open by reference

`useOpenRoute` takes a router destination, so all 398 call sites already know
the path. Add one function beside it in the navigation framework:

```ts
const openEntity = useOpenEntity()
openEntity({ kind: 'ticket', id })     // resolves the path, then calls the existing route opener
```

The path comes from the card (`path` is part of every card), so the client
does not rebuild addresses. This is not a second routing system: it resolves a
reference to a destination and hands it to the one framework. Over time it
replaces the 181 exported path builders where a builder only spells an
address.

It does not replace an alert's destination. An alert often opens an action,
not a thing: a Clients attention alert opens the reconnecting account or the
conversation depending on the reason, source health selects the broken source
in Settings, a workflow failure opens a filtered list, and a funding request
goes to billing under fresh authority
([S8](reviews/astra-adversarial-review.md)). `getAlertLink` keeps that
contract; an alert gains an optional reference only where opening that thing
is the right action. Native route composition, screen bars, overlays, cold
deep links and context-sensitive Back stay the native shell's
([native shell](../../navigation/native-shell.md)); a shared reference does
not implement them.

A pasted `ticket:<id>` or `nessie://ticket/<id>` opens the same way.

### The admin architecture sentence

`docs/standards/admin/architecture.md:17` says not to add "an entity context,
generic base page, new service locator or second routing system merely to make
folders look uniform". None of those is proposed: there is no context
provider, no base page that kinds inherit from, no locator and no second
router. There are three shared primitives and one resolver. Phase 1 amends
that paragraph to say what is allowed — shared primitives keyed by a
reference — so the next reader does not have to infer it.

## A person has a page

Today a coworker has no general page by id and `IdentityTile` opens nothing.
(Two narrower pages exist and stay separate: a supervised member's
conversations page, and a CRM person's page.) `/people/:userId` becomes the home for what a
person is working on **in the selected team**, built from the `assignable`
interface and the Related panel. It shows what the viewer may already read,
nothing more: a ticket on a board the viewer cannot see is not listed and not
counted. Profile data stays UOA's, read through the existing directory
readers; reading it live everywhere is the standard's target and local
mirrors are still migration debt
([team model](../../standards/team-model.md)). Supervision rules are
unchanged ([member supervision](../../standards/member-supervision.md)).

## One search

`/search` and the shell's field call `GET /api/search` once. The server ranks
across kinds ([retrieval](retrieval.md#search)).

- People and agents are searched on the server, not filtered client-side from
  whole lists.
- One mode parameter, spelled one way.
- Result rows are `EntityPill`-shaped cards with one matched passage.
- Kind filters are chips built from the registry; a team's tables appear as
  kinds.
- Pickers (mention, link, assignee, record) call the same endpoint with a kind
  filter for candidates, and ask the real operation which candidates are
  eligible here: something a person can find is not thereby assignable or
  mentionable at this destination.

## Mention and link anything

The mention picker offers two kinds today. With the registry, any kind
declared `mentionable` can be referenced from a message, a comment, a document
or a ticket description, stored as a structured reference beside the text.

- A structured reference is a structural fact, so code may act on it; the
  meaning of the surrounding sentence stays the model's to judge
  ([AGENTS.md](../../../AGENTS.md)).
- The write projects the reference into `entity_links`, in the same
  transaction, which is what makes "Mentioned in" and "Presented in" exist.
- Mentioning a person or an agent keeps its alert and wake behaviour.
  Mentioning a thing alerts nobody.
- Starred accepts any `starrable` kind, not three.

## The admin data layer

### Today

- 92 key modules, 111 key families; keys name reads, not things.
- One ticket occupies six cache entries, one agent five.
- 852 invalidations against 169 patches; a comment on one ticket refetches the
  project's task list.
- About two dozen files each decide what a realtime event means; the central
  handler lives in the agents facade and is installed twice per tab.
- A ticket dialog opens with at least 12 reads; a channel with at least 10.
  These are floors counted from the code.

### Proposed

**One card cache, inside the existing scoped query client.** A card read is
keyed by kind, id, version and operation — `entityKeys.card(kind, id, version,
operation)` — because a published version, a draft and a purpose-limited read
are different projections of one thing, even in one team and one session
([S2](reviews/astra-adversarial-review.md)). It lives in the query client that
`TeamQueryProvider` already scopes and retires, and follows the read-cache
policy's existing scope inputs.

- A response primes only the cards it was itself admitted to return, for the
  operation it ran.
- Sensitive and purpose-limited projections (a supervision read, a share-only
  read) are not put in the shared card cache.
- Loss of standing invalidates; a response that arrives after a team switch,
  an account change or a logout is discarded.
- Lists keep their own filter, sort and cursor semantics, owned by their
  facade.

**Detail reads keyed by reference.** `entityKeys.detail(kind, id)` becomes the
one root per kind for full reads. Existing facades keep their hooks and move
their keys under it one area at a time, so a ticket has one detail entry
instead of six.

**Realtime refreshes by reference.** Events carry references and nothing
else. Realtime stays content-free, and "the client's refetch is the
entitlement check"
([ticket activity](../../standards/ticket-activity.md#realtime-is-content-free),
[events](actions-and-events.md#one-event-declaration)). One subscriber in the
shell:

1. collects the references of the cards it holds and re-resolves them in one
   batched `resolve` request, which is where entitlement is checked;
2. invalidates `detail` only for the referenced things, not their container's
   list;
3. marks a loaded list stale only when the event names that list's container.

The gain is narrower refetching, not content in the payload. The per-file
event branches migrate to the subscriber and are deleted.

**Fewer requests to open a screen.** A detail read may return the cards of the
things it references (assignee, project, board, type), which removes the
directory reads a dialog makes only to draw names. Target for a ticket dialog:
at most five reads — the ticket with its embedded cards, its Related groups,
its comments, its field definitions, its files.

**Native shells.** The phone's saved-read cache (`useSavedProductRead`) keys
card reads by the same reference. The native admin cache holds the app bundle
only — "API responses are never saved there"
([native admin cache](../../standards/native-admin-cache.md)) — and is
unaffected. Client-side snapshots stay non-authoritative.

**First load.** The registry's client half is labels, icons and link names:
small and static. It loads with the shell. Feature code still loads on demand
([admin first load](../../standards/admin/first-load.md)), and
`pnpm lint:admin-first-load` gates it.

## Team-defined structure

### Today

"A team adds a field" is built six ways with five type vocabularies; only
DeepCRM's can point at a record; ticket field values are not searchable;
Tables live in a per-team database nothing else can join; the Personal
Assistant can set a field that an MCP client cannot read
([F §1](research/f-extensibility-links-search-ui.md)).

### One property vocabulary

```ts
// packages/ontology/src/property-types.ts
type PropertyType =
  | 'text' | 'long_text' | 'number' | 'boolean' | 'date' | 'datetime'
  | 'select' | 'multi_select' | 'url' | 'email' | 'phone'
  | { reference: ObjectKind[] }          // the missing type
```

Each existing mechanism keeps its storage and gains an adapter that presents
its definitions in this vocabulary:

| Mechanism | Storage stays | Adapter presents |
| --- | --- | --- |
| Ticket custom fields | `TaskFieldDefinition`, values in `Task.fieldValues` JSONB | Extension properties on `ticket`, scoped to their project |
| Table columns | The team's own database | Properties of a team object type, one per table |
| CRM fields | DeepCRM | Properties of `crm_record` per object, read from DeepCRM's own metadata |
| Form fields | The form row | Properties of a form's submission |
| Dashboard columns | `outputColumns` on the source | Properties of a dataset row |

No storage is merged, no EAV is introduced, and no field moves without a
measured reason ([D §7](research/d-literature-operational-ontologies.md)).
Definitions carry a stable id and a version; a rename changes a label, never
an id.

### References in fields

Add the `reference` type to ticket custom fields and Table columns. A value is
an entity reference; the cell renders an `EntityPill`.

- **Ticket fields**: the value is written into `fieldValues` as today, and the
  same transaction projects it into `entity_links` with `source: 'field'`.
- **Table columns**: deferred. Tables live in the team's own database, are
  placed lazily, can be restored independently and carry a format version, so
  an edge in the main database cannot share a transaction with the row. An
  outbox with an idempotency key is not enough: it does not stop an older edit
  arriving after a newer one or after a deletion
  ([S5](reviews/astra-adversarial-review.md)). Before a cross-database
  reference is stored, the Tables owner specifies the source generation and
  version, a unique projection key, deletion tombstones, ordered conditional
  apply, durable progress, and replay after a restore on either side. Until
  then a table's reference column renders pills and is read through the
  Tables service; it has no reverse index.

Once that contract exists, a table row becomes traversable: a row in a
"Renewals" table that points at a customer and a ticket appears in both of
their Related panels, and an agent reaches it with `related`.

### A table is a kind

Each table registers as a team object type through the data adapter:
`table_row` cards show the table's chosen title column; rows are searchable
through the Tables service; "New … from this ticket" can create a row with the
reference filled in. Access stays `tableAccess` in `@nessie/team-data`
([team tables](../../standards/team-tables.md)).

### Agents and definitions

`open(describe: true)` on one admitted thing returns its core and team-defined
properties, links and available actions in one shape
([kernel](kernel.md#what-describekind-returns)), on every surface, asked of
the project, table or CRM authority that owns it. Defining a field stays what it is today per mechanism — a
person's act for ticket fields, an approved act for CRM fields — until the
owner of that mechanism decides otherwise.

### Search over custom values

A kind's search generator includes its team-defined text and select values.
The ticket search document grows from `title ‖ purpose ‖ detail` to include
field values; the embedding source text for tickets stays as the embeddings
standard defines it unless a measured recall gain justifies re-embedding.

## Translations and documentation

Every kind label, link label, group name and action title is a translation key
in all admin locales; `pnpm lint:translations` gates it. Each phase that ships
a visible surface ships its nessie.works/docs section in the same PR
([product docs skill](../../../skills/product-docs/SKILL.md)): Related, Search,
a person's page, references in fields.
