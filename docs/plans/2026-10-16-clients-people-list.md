# One People list for Clients (2026-10-16)

Clients › Contacts shows a person twice: **All** lists Nessie's channel
contacts (a grouping of the emails and numbers someone wrote from, with no
profile of its own) and **Records** lists the CRM's person records (where the
person's details live). A first-time person cannot tell why there are two
lists or which one holds "the customer". This plan makes them one: **People**.
It follows the model the contact-identities design settled — the CRM owns the
person, Nessie owns the channel identities and the link between them
([overview](2026-09-28-comms/contact-identities/overview.md)) — and changes no
store: it is one read that projects both, inside the selected team, with the
existing access predicates.

## The journey

Someone writes to a connected channel → they appear as a person → the team
links the address to the CRM record it belongs to, or creates one → from then
on there is one page about that person: their details, their emails and
numbers, their languages, their conversations. A person who was added by
hand or imported, and has not written yet, is the same kind of row with
"Not reached yet" where the channels would be.

## 1. The list, `/comms/customers` (title **People**)

One table, one search, one lifecycle filter, drawn by the existing
`ContactsTable` over the existing row kinds (`contact`, `record`, `missing`).

**Rows.** The CRM's people, in the provider's order, paged by the provider's
cursor, read under the viewer exactly as the Records view reads them today
(`GET /api/comms/customers` → `provider.list`), each joined to the contact
whose active record link names it: a linked record becomes a `contact` row
(the summary already carries the record's name, company, lifecycle, email,
phone, channels, open conversations, last seen), an unlinked record a
`record` row ("Not reached yet" in Channels). Search (`?q=`) goes to the CRM,
as the Records view's does. `?stage=` filters by lifecycle as the stage view
does today. A team with no CRM authority lists its contacts, as **All** does
today, with the "connect a CRM" doorway in its empty state.

**Not in your CRM yet.** The contacts with no person record link are the
rows that still need a decision, so they come first: above the table, a
`Section` titled "Not in your CRM yet" with up to five contact rows (newest
seen first), each with **Link** (the link dialog, `?link=1` on the contact)
and **Create person** (the create dialog prefilled with the contact's label,
then linked), and "Show all {n}" when there are more, opening
`?view=unlinked`, which is the same table over only those contacts (offset
cursor, local search, sort Last seen · Name — today's **All** narrowed to
unlinked). The section is absent when there is nothing in it, and absent
without a CRM. An open link suggestion on such a contact draws "May be
**{record}** in HubSpot" under its name with the same **Link**.

**Columns.** Name (tile, link to the person page), Channels, Lifecycle stage,
Email, Phone, Open. The **CRM** column ("Linked / Not linked / Suggested /
Record only") goes: the grouping says it. Row actions stay as they are (Add
to list; Remove on a list).

**Views.** `?view=people` is the default and the only general list;
`?view=unlinked`, `?view=suggestions` (Merge suggestions, unchanged) and
`?list=` (a contact list, unchanged) remain. `?view=all` and
`?view=records` are accepted and rewritten to `people` so saved links and
the Dashboard's doorways keep working. `CustomerRecordsView` is retired; the
table is the one implementation.

**Menu** (`buildClientsMenuModel`), under the Contacts header with its +:

```
CONTACTS                                   +  Add contacts · New list
  People                        /comms/customers?view=people
    ▸ Lead · Customer · …       /comms/customers?view=people&stage=<key>&team=<t>
  Not in your CRM yet       3   /comms/customers?view=unlinked   (only above 0)
  LISTS
    Workshop guests        26   /comms/customers?view=people&list=<id>
  Merge suggestions         4   /comms/customers?view=suggestions (only above 0)
```

The lifecycle stages fold under People exactly as they folded under Records
(collapsed by default, cookie-persisted). **All** and **Records** go. People
carries no count: a total that is not news is padding. The unlinked count
comes from `GET /api/comms/contacts/counts` (`unlinked`).

## 2. The person page, `/comms/customers/:provider/:teamId/:recordId`

The CRM record page becomes the one page about a person. Header: the
record's name, the tile seeded by the linked contact (so it is the same face
the Inbox shows), subtitle "Reached through {n} channels · last active {time}"
or "Not reached yet". Tabs: **Details · Conversations · Affiliations ·
Relationships · History**. Details holds the record's fields (the form that
saves as it changes), then **Emails and numbers** (every identity linked to
this record, with its Link/Change/Unlink as on the contact page today), then
**Languages** (the linked contact's policy, saving as it changes), then the
newsletter block where it is shown today. Conversations and History are the
linked contact's sections, reused. When more than one contact links to the
record, the page shows every identity and the first contact's languages and
conversations, with a one-line notice naming the other contact as a possible
duplicate with **Review** (the merge review).

The data is what exists: the record (`useCrmRecordDetail`), the identities
linked to it (`GET /api/comms/contact-assignments`, which names each
identity's contact), and the contact detail for the sections.

## 3. The unlinked contact page, `/comms/customers/:contactId`

Stays, for a contact with no person record link: its emails and numbers,
languages, conversations and history, with a `Notice` at the top — "Not in
your CRM yet. **Link to a person** · **Create a person**". The **CRM record**
section goes (the person page is where a record is seen). The moment the
contact has a person record link, this address redirects to the person page,
the way a merged contact redirects to its survivor, keeping `?section=`.

## 4. Doorways

Every doorway that opens "the customer" lands on the person page when a
record is linked, else on the unlinked contact page: the conversation's
customer panel (**Open person**), the suggestion rows, the link dialog's
result, the Inbox row's customer label, the Dashboard's lifecycle tiles, the
import receipts, newsletter recipients, and the `/comms/records/…` address
a newly created person lands on today, which becomes the person page. The
link dialog and the record-level **View contact** doorways keep working.

## 5. What changes on the wire

- `CommsContactListQuerySchema.view`: `people | unlinked | suggestions`,
  default `people` (`all` accepted and treated as `people`). `people` with
  `q` is a CRM search; `unlinked` with `q` is the local search.
- `CommsContactCountsSchema` gains `unlinked`.
- `GET /api/comms/contacts?view=people` is one read: the provider's page,
  joined to active record links, under the selected team's scope; no second
  store, no cache beyond the bounded read-through caches that exist.
- Nothing else: assignment, suggestions, merges, lists and imports are
  unchanged.

## 6. Verification

The API gate for contacts (`test:clients-identity` on api and team-admin,
plus the contact list tests) with the new view and count; admin unit tests
for the menu model and the active-row rule; the headless journeys
`test:e2e:clients-menu`, `test:e2e:comms` (menu and list walks),
`test:e2e:comms-import`, `test:e2e:identity-assignment`,
`test:e2e:comms-revoked`, `test:e2e:crm-records` and `client-creation.mjs`,
at 1280 and 390 px, with screenshots inspected; all seven locales lint
clean.

## Specs amended by this change

- [Contact identities surfaces](2026-09-28-comms/contact-identities/surfaces.md) §1–3.
- [CRM records](../standards/clients-crm-records.md) — the Contacts/Records
  paragraph and the lifecycle fold.
- [Contact identities](../standards/comms-contacts.md).
- [Clients UI simplification](2026-10-15-clients-ui-simplification.md) §7d.
