# Step 3 — Related sweep: implementation record

Part of [the ontology proposal](overview.md). Scope comes from
[phases.md → "3 — Related sweep (M)"](phases.md) and is not widened here.
Written 2026-12-11 on branch `ontology/step3-related-sonnet`, which finishes the
work a first agent started on `ontology/step3-related-glm`. The plan's other
files (phases, kernel, evals) are on `t3/ontology-flexibility-proposal`; the
relative links resolve once both land.

## 1. What it replaces

| Before | After |
| --- | --- |
| `BacklinksPanel` (a collapsed "Linked tickets" header with a count, and its own paging) | `RelatedPanel` with the group `document.tickets`; the page-to-page "Linked from" list is `LinkedFromPages` |
| `GET /api/knowledge-base/pages/:pageId/tickets`, `useDocumentLinkedTickets`, `DocumentLinkedTicketsSchema` and the `knowledgeKeys.linkedTickets` key | `GET /api/related`, `useRelatedGroup`, `EntityRelatedResponseSchema`, `relatedKeys` |
| No customer → tickets read; no ticket → messages read | `crm_record.tickets` and `ticket.presented_in` |
| A ticket card built by search alone | One card, `ticketCardOf` (`packages/team-admin/src/ticket-card.ts`), used by search and by every Related group |

Deleted in the same change, with a check that fails if any returns:
`BacklinksPanel.tsx`, the document-tickets route and hook, the linked-ticket
wire schemas, and the "Linked tickets (N)" count.

## 2. The contract

`packages/schemas/src/entity-related.ts` holds the wire and the three link
declarations; `packages/retrieval/src/entity-related.ts` holds the service.

```ts
GET /api/related?kind=&id=&links=a.b,c.d&limit=&cursor=
// -> { seed, groups: [{ group, state: 'found' | 'empty' | 'unavailable' | 'not_offered', … }] }
```

- A **link** is declared once with `defineLinkType` (`from`, `to`, a `source`
  from the closed set `fk | join | content | identity | external`, and a label
  for each end). A **group** is a link read from one end: `document.tickets` is
  `ticket.documents` read from the document.
- `relatedEntities` owns no rule about any kind or link. It asks the **seed's
  owner** whether the viewer may open the seed (a missing, unreadable and
  other-team seed answer alike and no group is read), then makes **one call per
  requested group** to that group's owner, with `take = limit + 1`.
- The reader returns **admitted rows, best first, and never more than `take`**:
  the admission is inside its own query, before the ordering and the limit. The
  service never filters.
- **No counts.** `more` is true only when the reader returned the extra row. A
  continuation is sealed to the viewer, the seed, the group and the page size,
  and expires in ten minutes.
- A **remote** authority (`source: external`) runs under the request's deadline;
  its slowness or failure is `unavailable` and says nothing about any row.
- `not_offered` is a section the viewer's team has off (`projects`, `comms`).

| Group | Owner | Admission, inside the one query |
| --- | --- | --- |
| `document.tickets` (document → tickets) | `team-admin` `task-document-links` (`readDocumentLinkedTicketRows`) | The page's readers, every retained version, the ticket's own read predicate inside the selected team, and the ticket's board audience reading the page and its folder descendants |
| `crm_record.tickets` (customer → tickets) | Clients owner of `comms_conversation_tickets` (`api/src/services/comms/customer-tickets.ts`) | `commsConversationWhere` (the person's Clients scope, history membership) through a contact linked to this record in the selected team, and `personReadableTaskWhere`, as one relational filter |
| `ticket.presented_in` (ticket → messages) | `@nessie/retrieval` `readMessagesPresentingTicket` over `entity_links` | The message search's own `admitted` clause: organisation, selected team, the viewer's rooms, a live non-system message, no disclosure basis; and the message's live metadata must still name the ticket |

Seeds: a ticket through `findAccessibleTask`, a document through the knowledge
policy and `readablePage`, a customer through the selected team's CRM
authority. The customer read touches no CRM: the record id names the contacts
the local links point at, so a CRM outage changes nothing here.

## 3. Writing "Presented in"

`entity_links` (migration `20261210235000_entity_links`) stores one row per
(source, link type, far end). The primary key is the uniqueness key.

- **Written in the message write.** `projectCreatedMessageTicketLinks` runs in
  the transaction of `createAgentMessage` (the agent writer) and of both
  `createThreadMessage` paths (the person writer), so a reader never sees a
  message without its rows.
- **Source-version replacement.** `replaceAgentMessageContent` calls
  `replaceMessageTicketLinks` when it replaces a message's metadata: rows the new
  version no longer names are deleted, the rest are inserted with
  `ON CONFLICT DO NOTHING`. Both statements are fenced on the metadata they
  read, so a concurrent edit projects its own version.
- **Deletion is deletion.** Two triggers on `messages` remove the rows when a
  message is deleted or tombstoned, whichever door did it.
- **What counts as presenting.** `presentedTicketIdsOf`
  (`packages/schemas/src/task-list-presentation.ts`) reads
  `metadata.taskListPresentation.taskIds` and the one-ticket
  `metadata.taskPresentation.taskId`, each ticket once. It is the one place that
  says so: the projection, the backfill and the reader's live check use it.
- **A projection, never an authority.** The reader re-admits the live message,
  the live ticket and the viewer, and requires the message's current metadata to
  still name the ticket. No team column is stored: a message has no team of its
  own, and a copy would go stale on a project move.

**Backfill** (`worker/src/control/entity-link-backfill.ts`, a sweep under
`withSweepLock`). One bounded step walks the messages after a recorded cursor in
id order (2,000 per step) and projects the live ones that present a ticket and
have no row. The step and the progress it records
(`entity_link_backfill_states`) commit together: a worker that stops resumes
from what is recorded, a failed step changes nothing, and a replay writes no
duplicate. Two full passes run (the second catches what a replica that had not
yet deployed wrote), then the walk rests.

## 4. The three placements

One shared component, `admin/src/components/shared/RelatedPanel.tsx`, fed by one
facade hook (`admin/src/facades/related/hooks.ts`), drawing
`admin/src/components/primitives/EntityPill.tsx`. The pill draws the card it is
given (icon by kind, title, context, state) and fetches nothing; the card's
destination is the server's, so no placement formats one.

| Placement | Home and doorway |
| --- | --- |
| A document's tickets | The open document, under its text (`PagePreview`): **Linked tickets** |
| A customer's tickets | The customer's record page in Clients (`CrmRecordDetail`), under whichever section is open: **Tickets** |
| A ticket's "Presented in" | The ticket dialog (`TaskDialog`), under its Documents: **Presented in** |

A group draws only when it holds a card the viewer may open: no empty group, no
number. **Show more** appears only when the server said a further admitted row
exists, and says what it shows ("Show more tickets", "Show more messages").
Strings are the `related` namespace in the seven admin locales.

## 5. The check that fails if a copy returns

`pnpm lint:related-surfaces` (`scripts/lint-related-surfaces.mjs`, in the
root lint gates) fails when:

- `BacklinksPanel.tsx` exists or is named, or the retired hook or route returns;
- a placement does not import and render `RelatedPanel`, passes it anything but
  `seed` and `groups`, or draws `EntityPill` itself;
- `RelatedPanel` or `EntityPill` formats a destination (`buildEntityPath`,
  `buildNessieResourcePath`) or reaches a feature facade (a parent lookup);
- anything outside `admin/src/facades/related/` calls `/api/related`;
- the server readers build a card of their own.

`scripts/lint-related-surfaces.test.mjs` breaks each rule on purpose.

## 6. Decisions

- **`ticketReference` is not a presentation.** The first agent's projection also
  read a person's `ticketReference` shortlist. A person's message that selects
  tickets does not present them, so only `taskListPresentation` and
  `taskPresentation` project, as the plan says.
- **Wikilinks keep their own reader.** "Linked from" (page → page) is read by
  `listBacklinks`, which filters version readability after its candidate cut. A
  Related group would have to move that filter inside the query first. It is
  outside the three groups, so it stays as `LinkedFromPages`, without its count.
- **Document tickets keep the step 1 owner.** The reverse read, its admission and
  its tests are unchanged; the route and the wire union around it are gone.
- **The ticket card is shared.** `ticketCardOf` is the card search drew; Related
  draws the same one.

## 7. The fourth caller

The rule: before any further placement, one group that is neither local nor
ticket-centred must fit `relatedEntities` without a new kind switch or a new
`source` value; if it does not, keep three placements and stop.

**Customer → mail threads (CL-R4) fits, with one named extension.**
`packages/retrieval/test/entity-related-fourth-caller.test.ts` writes it against
the real service: a link declaration with `source: 'external'` between two kinds
that already exist (`crm_record`, `mail_thread`), a remote reader and a card with
a composite id. It paginates with `more`, and a provider that does not answer is
`unavailable`. Nothing in the service, the kind record or the source vocabulary
changes. What it does not yet have is a way to say that **some** of several
mailboxes answered: search has `partial` with per-source states, a Related group
has only `found | empty | unavailable | not_offered`. A reader that swallowed one
mailbox's failure would misreport a complete list. So the first non-local group
ships only with an additive `partial` state (and per-source labels) in the wire,
not with a new kind or source.

**A row in a team table (TB-R1) does not fit.** There is no table or row kind,
and an edge between a customer and a row has no `source` that describes it: the
rows live in another database, with no reference column, no ordering and no
tombstone contract (`phases.md → What is cut`). Fitting it adds a kind and a
source, the two things the rule forbids. The test pins both vocabularies, so
adding either fails it and this decision is read again.

**Result: growth is allowed for groups shaped like CL-R4, and only after
`partial` exists; TB-R1 stays out.** No placement is added by this step.

## 8. Verification

| Claim | Where |
| --- | --- |
| Admission before the limit; hidden rows change no field, order, "more" or continuation; no counts | `api/test/related-entities.test.ts`, `api/test/related-customer-tickets.test.ts`, `api/test/task-document-links-tickets.test.ts` |
| Team boundary, both directions; missing, hidden and sibling ids answer alike | the same suites, for a member and the organisation owner |
| Projection in both writers, replacement, deletion, uniqueness | `worker/test/db/entity-links.test.ts` (the real `createAgentMessage` and `replaceAgentMessageContent`) |
| Backfill resumes after a failed step and ends with a full rebuild | the same file |
| The service's own obligations | `packages/retrieval/test/entity-related.test.ts` |
| A copy returning fails the build | `scripts/lint-related-surfaces.test.mjs` |
| The three placements, desktop and phone, on a local stack | `pnpm --filter @nessie/admin test:e2e:related-sweep` (local, headless, never CI) |

The focused gates are `test:related` on `@nessie/api`, `test:entity-links` on
`@nessie/worker`, and `lint:related-surfaces` at the root.
