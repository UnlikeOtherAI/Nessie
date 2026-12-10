# Surfaces: what people see, and the admin's data layer

Part of [the ontology proposal](overview.md). Evidence for "today" is
[research report F](research/f-extensibility-links-search-ui.md). Interface
work follows [the UI design skill](../../../skills/ui-design/SKILL.md) and
[the design system](../../standards/design-system.md); this file names the
surfaces and their data, not their pixels.

Nobody sees the word "ontology". People see **Related**, **Search**, a preview
when they point at a name, and links that open the right place.

## Rule zero, applied

| Capability | Home | Doorway |
| --- | --- | --- |
| A document's tickets | The document's page | The Related panel beside the document |
| A customer's tickets | The customer's page | The Related panel on `CrmRecordDetail` |
| Where a ticket is presented | The ticket dialog | The Related panel in the dialog |
| Search across kinds | `/search` | The search field in the shell; the agent's search tools |
| What changed on a ticket or a document | That thing's page | An Activity group |

## Two components

**`EntityPill`** is a primitive in `admin/src/components/primitives/`. It
draws a card it is given: icon by kind, title, state. It fetches nothing —
the admin layer rule keeps product data out of primitives. A thing the viewer
cannot read is simply not in the data it is given.

**`RelatedPanel`** is a shared component in `admin/src/components/shared/`.
Its data comes from a facade hook over `relatedEntities`. It renders the
groups it is asked for, each as a page of pills with "Show more" when a
further admitted row exists. **No counts**: an exact count costs a second
query per group and is the easiest place for a hidden row to show
([retrieval](retrieval.md#related)). No empty groups, no scores.

It replaces `BacklinksPanel` and the per-kind chips at the three placements in
the same change. A fourth placement waits on the rule in
[phases](phases.md#3--related-sweep-m).

Not built: a hover peek, a person's page, open-by-reference in place of the
navigation framework's path builders. The admin architecture standard's
sentence against "an entity context, generic base page, new service locator or
second routing system" (`docs/standards/admin/architecture.md:17`) needs no
amendment, because none of those is proposed.

## One search

`/search` and the shell's field call `GET /api/search` once per submitted
query. The server ranks across kinds ([retrieval](retrieval.md#search)).

- People and agents are searched on the server, not filtered client-side from
  whole lists.
- Result rows are cards, with one matched passage.
- Kind filters are chips built from the exhaustive kind record.
- Coverage per kind is published on the docs page, and each response names
  the kinds it searched and left out, so "not found" can be told from "not
  searched".

## The admin data layer

Today: 92 key modules and 111 key families; 852 invalidations against 169
patches; a comment on one ticket refetches the project's task list; a ticket
dialog opens with at least 12 reads
([F §4](research/f-extensibility-links-search-ui.md)).

The first draft proposed a card cache keyed by reference and one realtime
subscriber. Both are cut: a subject-only event cannot say which open lists
should gain a row, so correctness would need the same list refreshes as today
plus a re-resolve on top. What ships is two targeted fixes, each measured:

- The ticket dialog loads its option lists when a picker opens.
- A comment refreshes that ticket's activity; the project list refreshes only
  on events that change membership or counts.

## Team-defined structure

Unchanged, with one addition: ticket custom field values join the ticket
search document, so a value a team entered can be found. The six mechanisms
by which a team adds a field
([F §1](research/f-extensibility-links-search-ui.md)) keep their own
vocabularies; an adapter over them would be a seventh.

## Translations and documentation

Every kind label, link label, group name and action title is a translation key
in all admin locales; `pnpm lint:translations` gates it. Each phase that ships
a visible surface ships its nessie.works/docs section in the same PR
([product docs skill](../../../skills/product-docs/SKILL.md)): Related, Search
and Activity.
