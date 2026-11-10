# Surfaces

Rule zero (`AGENTS.md:3-46`): every capability below names its home and the
in-context doorway on the screen where the question arises, and every element
names the decision it drives. All routes go through `admin/src/navigation/surfaces.ts`
([navigation](../../../navigation/overview.md)); no second router, stack, Back
or overlay mechanism. The drawing follows the [design system](../../../standards/design-system.md):
`DataTable`, `RowList`, `PaginationFooter`, `Dialog`, `Notice`, `TabBar`,
`IdentityTile`, no nested frames.

## 1. Contacts in the section menu

The Contacts main section from [dashboard](../dashboard.md) §3 holds its
rows in the one sidebar menu's model (`buildClientsMenuModel`,
`admin/src/layouts/admin-shell/clients-menu/`), drawn by `SidebarMenu`. The
header stays `navigation.contacts` = "Contacts", with its **+** (Add
contacts · New list). Since [one People list](../../2026-10-16-clients-people-list.md)
§1 the rows are:

```
CONTACTS                                   +  Add contacts · New list
  People                        /comms/customers?view=people
    ▸ Lead · Customer · …   12  /comms/customers?view=people&stage=<key>&team=<teamId>
  Not in your CRM yet       3   /comms/customers?view=unlinked   (only above 0)
  LISTS
    Workshop guests        26   /comms/customers?view=people&list=<id>
  Merge suggestions         4   /comms/customers?view=suggestions (only above 0)
```

- **People** is the one general list and carries no count: how many people
  there are is not news. All and Records are gone.
- The team's lifecycle stages fold under People exactly as they folded under
  Records: collapsed by default, the reader's choice kept in a cookie under
  the fold's old id (`records`, `PEOPLE_EXPANSION_ID`), labelled "Show
  lifecycle stages" / "Hide lifecycle stages". Stage counts come from
  `GET /api/comms/overview/lifecycle` ([dashboard](../dashboard.md) §5); the
  stages appear when exactly one visible team has an authority or `?team=`
  names one, because a stage count across two CRMs is not one number.
- **Not in your CRM yet** counts `GET /api/comms/contacts/counts` `unlinked`
  and stands only above zero and only where the selected team has a CRM —
  without one nobody is "not in it yet". **Merge suggestions** counts
  `suggestions` and stands only above zero. A count is right-aligned,
  `tabular-nums`, `--tx3`, as the Inbox children's are.
- A row is current when its criteria match the URL (`view`, `stage`, `team`,
  `list`; `isCommsContactsRowActive`, `layouts/admin-shell/comms-menu.ts`).
  `view=all` and `view=records` are People's older spellings and read as it
  (`commsContactsView`), so saved links and Dashboard tiles keep opening it.
  People and Merge suggestions stay current under the list's own team filter;
  a stage row also matches its team.
- The rows draw the registry's `users`, `link`, `list`, `merge` and
  `lifecycleStage` marks; stages are indented under the fold in their themed
  CRM colours. Inbox, Contacts and the nested folds independently persist
  their open/closed state across refreshes and remounts
  (`useClientsMenuExpansion`, cookie-backed).
- On a phone the same rows are on the `/comms` root page, per
  [dashboard](../dashboard.md) §3. Channels, Saved replies and Customer
  records are configuration destinations under Admin → Clients.

## 2. People, `/comms/customers`

Page `admin/src/pages/comms/CommsContactsPage.tsx`, titled **People**. It
lists the CRM's people, each joined to the contact whose active person record
link names it, read under the viewer in the provider's order and paged by the
provider's cursor (`GET /api/comms/contacts?view=people`; [plan](../../2026-10-16-clients-people-list.md)
§1, §5). A linked person is a `contact` row; a person nobody has written as
yet is a `record` row reading "Not reached yet" in Channels. Search (`?q=`)
is the CRM's own; `?stage=` (with `?team=`) narrows to a lifecycle stage. A
team with no CRM authority lists its contacts here instead, and its empty
state points at choosing one.

**Not in your CRM yet.** Above the table, a `Section` titled "Not in your
CRM yet" (`UnlinkedContactsSection`) lists up to five contacts with no person
record link, newest seen first (`view=unlinked&limit=5`, answering the same
search and account filter as the table), each with **Link** (the contact's
page with `?link=1`, whose dialog pins a suggested record) and **Create
person** (`CreatePersonDialog`: the record form named after the contact, in
its team's CRM, then each of the contact's unassigned emails and numbers
assigned to the new person through the identity assignment route, landing on
the new person's page). An open link suggestion draws "May be **{record}** in
HubSpot" under the contact's name, read from the newest open suggestions.
"Show all {n}" opens `?view=unlinked` when there are more. The section is
absent when nobody is in it, without a CRM, and under a stage; when it
stands, the table below is headed "In your CRM".

**Unlinked view** (`?view=unlinked`, titled "Not in your CRM yet"): the same
table over only those contacts — offset cursor, local search over channel
names, addresses and numbers, sort Last seen · Name — with Link and Create
person on every row and no Lifecycle column, which no row in it could fill.

The table is the one `ContactsTable`, a `DataTable` with
`expandable={false}`, `layout="fixed"` and 25 rows a page:

| Column | Content | Decision it drives | Table under 48rem |
| --- | --- | --- | --- |
| Name | 30 px `CustomerIdentityTile`, the name as a link — to the person's page whenever there is a person, else to the contact's page; the team name on a second line when more than one team is visible | Which person to open | Primary cell |
| Channels | One provider mark per distinct provider, newest first, each titled with the accounts it came through; "Not reached yet" for a person nobody has written as | Where this person reaches us | Folded into the primary cell |
| Lifecycle stage | The person's stage; "—" without one; "Unavailable" when the read failed | Lead or customer | Folded |
| Email | The person's first email, else the email identity's address | Reach them by email | Folded |
| Phone | The person's first phone, else the WhatsApp identity's number | Reach them by phone | Folded |
| Open | Open conversations, linking to `/comms/inbox?view=all&state=open&contact=<id>`; blank at zero | Whether there is live work | Kept |

The **CRM** column ("Linked / Not linked / Suggested / Record only") is gone:
the grouping says it. Row actions are **Add to list** on People and
**Remove** on one of the team's lists (`?list=`, unchanged). Columns fold by
the table's own width (`hideWhenNarrow`), so a tablet beside the sidebar folds
as a phone does, and the actions take a line of their own under the folded cells.

**Suggestions view** (`?view=suggestions`, Merge suggestions, unchanged): a
`TabBar` **Open · Dismissed** (`?status=`), then a `RowList` of suggestion
rows (§4) with the shared `PaginationFooter`. A `link` row's **Link** opens
its contact's page with `?link=1`. Dismissed rows offer **Reopen**.

**As built:**

- Search, the team select, the stage select and (where it applies) the sort
  sit in the house `ListToolbar` above the table. A stage view hides search
  and sort, which the provider's cursor does not take; People with a CRM has
  no sort, because the CRM keeps its own order.
- Paging is the shared `usePagedList`. People keeps its forward-only cursor
  walk in the URL (`trail`); the unlinked view and lists page by the server's
  cursor. Filters and search replace and return to the first page.
- The header's **Add contacts** (the shared Add contacts dialog: by hand,
  pasted text, a file, Mailchimp, LinkedIn or HubSpot) writes to the
  session's active team's CRM and waits until that team has one. Its
  recoverable `?importId=` carries no spreadsheet data; see
  [the import guide](../../../client-import.md).
- The Dashboard's lifecycle tiles and HubSpot's "already in Nessie" import
  state open People (`view=people`).

## 3. The person page and the contact page

There is one page about a person ([People list](../../2026-10-16-clients-people-list.md)
§2–3). A contact linked to a person record is seen on that person's page; a
contact that is not in the CRM yet keeps a page of its own whose first job is
to put it there.

### 3a. The person page, `/comms/customers/:provider/:teamId/:recordId`

Page `admin/src/pages/comms/CommsCustomerDetailPage.tsx`, drawn by
`components/features/comms/crm-records/CrmRecordDetail.tsx` with the person's
Clients parts from `components/features/comms/person/` (`usePersonRecord`,
`PersonSections.tsx`). The same parts draw a person opened at the generic
record address `/comms/records/:provider/:teamId/:objectId/:recordId` when
its object is the mapped person.

- **Title row:** Back (to People, or wherever the reader came from), the
  person's tile — `CustomerIdentityTile` seeded by the first linked contact,
  so it is the face the Inbox shows, or by the record key
  (`provider:teamId:recordId`, the CRM's team id) when no contact is linked;
  drawn on wider layouts only, as on a contact's page — the record's name, and
  the record's own actions (Fields, Client profile setup).
- **Under the rule:** one line, "Reached through {n} channels · last active
  {time}" over the addresses linked to the record (`n` counts the distinct
  accounts they wrote through), or "Not reached yet". When a second contact
  holds an address linked to the same record, an info `Notice` names it —
  "{name} is linked to this person too, and may be the same contact." — with
  **Review**, which opens the merge review for the pair
  (`?review=with:<id>`).
- **Tabs** (`?section=`): **Details · Conversations · Affiliations ·
  Relationships · History**. Conversations and History appear once a contact
  is linked: a person nobody has reached has nothing in them.
- **Details:** the record's fields (`CrmRecordForm`), then **Emails and
  numbers** — every address `GET /api/comms/contact-assignments` names for
  the record, drawn by `IdentityRow` with Change and Unlink as on a contact's
  page, without the "Linked to …" line (every row is this person's) and
  without Move to a new contact; empty, "No emails or numbers are linked to
  this person yet." with a doorway to the contacts not in the CRM yet — then
  **Languages** (the first contact's `ContactLanguagePolicySection`), then
  the newsletter block.
- **Conversations / History:** the first contact's `ContactConversations`
  and `ContactHistory`, unchanged.
- The link and merge dialogs (§5) open over the page through its address,
  hosted by `ContactDialogs` for the contact that holds the address being
  changed.

The data is what already exists: the record (`useCrmRecordDetail`), the
reverse assignment list, and each listed contact's detail read
(`useRecordPerson`, which shares `contactDetailQuery` with `useContact`).

### 3b. The contact page, `/comms/customers/:contactId`

Page `admin/src/pages/comms/CommsContactDetailPage.tsx`, for a contact with no
person record link. The moment the contact has one (`recordLink.status ===
'ready'`) the address forwards to the person page through `useRedirect`,
keeping only `?section=`, the way a merged contact forwards to its survivor.
Header: 36 px avatar (wider layouts) and the name; under the rule
"Reached through {n} channels · {team}".

Body, top to bottom, no nesting:

1. **Not in your CRM yet.** An info `Notice` — "Not in your CRM yet." with
   **Link to a person** (the link dialog, `?link=1`) and **Create a person**
   (`?create=person`, §5) — when the contact's team has a CRM. A link whose
   person the reader may not see says "A linked record is unavailable to
   you"; a CRM that does not answer says "{provider} is unavailable right
   now" with **Retry**. Neither forwards.
2. **Notices**, only when they apply, each `Notice`:
   - an open merge suggestion: info, "This may be the same person as
     **{B}** — Same Instagram username. **Review** · **Not the same**";
   - an open link suggestion: info, "This may be **{record}** in HubSpot —
     Same phone. **Link** · **Not them**";
   - a merge whose CRM step did not finish: warning, the state copy in
     [merge](merge.md) §4 with **Retry**;
   - the most recent merge into this contact while it can still be undone:
     neutral, "{M} was merged into this contact by {actor}, {relative time}.
     **Unmerge**".
3. **Emails and numbers** (the identities), with **Merge into…** beside the
   heading: a `RowList`. Row: provider mark; `senderLabel` bold with
   `senderKey` beside it in `--tx2` (the key alone when there is no label);
   the record this one address is linked to — "Linked to Harbour Workshop"
   as a link to that record, or "Not linked" — then "via {endpoint label}"
   and "first seen {date} · last {relative}"; **Link** or **Change** opening
   the link dialog (§5) with `?assign=<identity>`; overflow menu with
   **Unlink** (acts at once, no confirmation: linking again undoes it) and
   **Move to a new contact** (a `ConfirmDialog`, `blocking`, refused inline
   with "This is the contact's only email or number" when it is). There is
   no **Add identity**: identities come from traffic.
4. **Languages** (`ContactLanguagePolicySection`).
5. `TabBar` **Conversations · History** (`?section=`).
   - Conversations: the Inbox queue rows, reused with `contactId`, opening
     `/comms/conversations/:id`.
   - History: what the detail carries — the ten latest merges into the
     contact, their undoing, and the live record link.

There is no **CRM record** section: the person page is where a record is
seen.

**As built (wave 2), still true on both pages:**

- History is built from what the detail carries, because no read of a
  contact's `CommsActivity` rows exists on the wire. "Moved … to a new
  contact" is not shown.
- **Unmerge** acts at once, since it is itself the undo, and reports what
  happened to the record link (merge.md §7 As built).
- The CRM-step notice covers `failed`, `denied` (with the stored error) and
  `approval_required`.
- Conversations lists every state, newest first, and opens each with the
  queue `?view=all&state=all&contact=<id>`, so the conversation's own queue is
  this contact's; Back pops to the page it was opened from (the conversation
  row's `parent: 'origin'`).
- A merged contact's redirect goes through `useRedirect` with the survivor's
  address and keeps only `?section=`; the notice "Opened from a contact that
  was merged into this one" reads `location.state`.

## 4. A suggestion row

One component, `components/features/comms/contacts/SuggestionRow.tsx`, used
by the Dashboard card, the Suggestions view and, in its single-line form, the
detail and context-panel notices. `role="group"` with
`aria-label="Merge suggestion: {A} and {B}"`.

```
[        A name ◉]  ⇄  [◉ B name          ]   [Same phone] [Same email]   [ Merge ]  ×
   +420… WhatsApp      Instagram @handle
via Support WhatsApp  via KiloMayo Instagram
```

- Both sides share one row around the central arrows, including on phones.
  The left side is right-aligned and mirrored: each avatar and provider mark
  is nearest the arrows, with the text extending outwards. Equal-width sides
  keep the arrows centred within the comparison, with 16 px gaps increasing
  to 20 px when the row's container reaches 480 px.
- Each side: 36 px avatar, the name as a link to its detail, one line naming
  the newest identity and its endpoint. For a `link` row the right side is
  the record: name, "HubSpot record" or "DeepCRM record", and the email or
  phone that matched.
- Evidence chips (`Pill`), in the ranking order of [suggestions](suggestions.md)
  §1: "Same phone", "Same email", "Same Instagram username", "Provider link",
  "Same name", "Looks like the same person", "Suggested by {agent}". The
  model chip carries the judge's reason as its `title`; the agent chip the
  agent's reason.
- **Merge** (or **Link**) opens the review dialog (§5). × is an icon button,
  `aria-label="Dismiss suggestion: {A} and {B}"`; it dismisses at once, the
  row leaves, and the Dismissed tab is the way back (no undo toast: a second
  transient control is not worth the two mechanisms).
- When the viewer lacks the acting standing ([api](api.md) §4) both controls
  stay on screen, disabled, `title="Only a manager of {endpoint} can merge
  contacts"`, the way the channel agent controls behave.

**As built (wave 2):** `{endpoint}` is the first account either contact's
`channels` came through that the reader does not manage, read from the
reader's own endpoint list (`canManage`); "Only a manager of this contact's
channels can merge contacts" stands in when none is known. A side names its
newest identity by key — an Instagram identity by its `@username` — and
account. Below 720 px of its own width the row puts the evidence and the answer
on a line under the sides. Long names and contact details truncate within
their own side without moving the arrows or pushing the actions off-screen.

## 5. Dialogs

All are the shared `Dialog` shell; a modal owns Back on both layouts
([overlays](../../../navigation/overlays.md) §7). Their open state is URL
state written with `replace`, so a reload lands on the same dialog and a
phone's Back closes it before leaving the page.

**Merge review**, `MergeReviewDialog`, `?review=<suggestionId>` or
`?review=with:<contactId>` for a manual pair. Title "Merge contacts";
description "Choose the contact to keep. The other's identities and
conversations move to it." Two columns (stacked at phone width), each with a
radio **Keep this contact** (default per [merge](merge.md) §2), the avatar and
name, the identities as rows, "{n} open conversations", and the CRM line
(record name or "Not linked"). When both are linked to different records in
one authority, a **CRM records** block follows: the two live summaries side by
side, a radio **Keep this record** (default the survivor's), and the
provider's checkbox from [merge](merge.md) §4 — DeepCRM on by default;
HubSpot off, in the danger tone, "This cannot be undone in HubSpot". Evidence
chips sit under the title; for a judged pair one line follows them, "Why:
{reason}" with "Judged by {model}" in `--tx3`, so the person sees what the
model saw fit to say before trusting it. Each column's identity rows show the
name that channel reported (`senderLabel`) beside the key, which is the
evidence an exact or judged name match rests on. Footer: **Cancel** · **Merge** (the danger role
when the HubSpot box is ticked). While the request runs the shell is
`dismissDisabled`. On success the dialog closes; from the list, the detail or
the context panel the app navigates to the survivor's page — its person page
once it is linked to one (§3b); on the person page the page stays and its
duplicate notice leaves; from the Dashboard the row leaves and the card
refreshes. A CRM state other than
`done`/`not_requested` shows the [merge](merge.md) §4 notice on the survivor.

**Link an email or number**, `AssignmentDialog`, `?assign=<identityId>`, or
`?link=1` for a contact with several addresses and none chosen
([identity assignment](../../2026-10-15-clients-identity-assignment.md),
[UI simplification §3](../../2026-10-15-clients-ui-simplification.md)). One
step, titled "Link casey@acme.example to…": a search field "Search people and
businesses" over the team's CRM people, businesses and locations, the
contact's suggested person first while nothing is typed, each result naming
its type on the right ("Suggested match", "Person", "Business", "Location").
Pressing a result links and closes. Once something is typed, **New person
"…"**, **New business "…"** and (when the CRM maps locations) **New location
"…"** sit under the results; each opens the existing create form prefilled
with the search text, and the created record is linked at once. Opened with
`?link=1` and several addresses, it first lists them as rows ("Link an email
or number"); choosing one goes to the search, with no button back. A refused
write shows "This contact just changed. Try again." and reloads the contact.
Linking an address to a person gives its contact that person record link, so
the contact's page forwards to the person page (§3b); on the person page a
Change that points the address elsewhere takes its row off the page.

**Create a person**, `CreatePersonDialog`, `?create=person` on the contact
page (§3b). The CRM's person form (`CreateCrmRecordBody`, the one record
form) in a dialog titled "Create a person", with "This contact's emails and
numbers are linked to the new person.", the name prefilled with the contact's
label, and its own **Cancel** · **Create a person**.
Once the record exists, each of the contact's addresses that is not linked
yet — or every address, when all of them point elsewhere — is linked to it
through the ordinary assignment write, one at a time, each judged against a
fresh read of the contact (`useLinkContactIdentities`), and the page forwards
to the new person. While that runs the dialog says "Linking emails and
numbers to {name}…" and cannot be closed; a failed link says the person is
in the CRM and the addresses were not linked, and Close leaves the contact
where it was.

**Merge into…**, a picker `Dialog`: a search over the team's contacts (local,
same fields as the list search); choosing one sets `?review=with:<id>`.

**Move to a new contact** is a `ConfirmDialog`; **Unlink** acts at once.

**As built (wave 2):**

- `?review=choose` opens the Merge into… picker; choosing a contact sets
  `?review=with:<id>`. Every dialog is written with `replace`; a phone's Back
  (and Escape) closes it before the route.
- The wire carries no contact `createdAt`, so "the older" in the default
  survivor is the earlier of the two contacts' first identity sightings,
  which is when intake created each.
- Merge is disabled, titled with the standing above, unless the reader may act
  on both contacts. A 409 `CONTACT_MERGED` naming the survivor chosen here is
  treated as done; `CONTACT_CHANGED` reloads both and says so; DeepCRM's 409
  `CRM_APPROVAL_REQUIRED` is a merge done, whose notice offers Retry.
- A link suggestion's record is pinned first in the link dialog with its
  evidence chips; linking it passes the suggestion's id.

## 6. The Dashboard card

`components/features/comms/dashboard/MergeSuggestionsCard.tsx`, in the slot
[dashboard](../dashboard.md) §1 reserved: full width directly under the
Lifecycle row. Title **Merge suggestions** with the open count; five
suggestion rows (§4) scoped by the header's team select; footer pager on the
left and **View all** on the right to `/comms/customers?view=suggestions&team=`.
The card is not rendered when the scope has no open row: an empty card drives
no decision, and the Contacts submenu already names the capability with its
count. `review` joins the Dashboard's intent state so **Merge** opens the
dialog in place.

**As built (wave 2):** the title reads "Merge suggestions (n)" and the card's
page is `?suggestionPage=`, beside `review`, in the Dashboard's URL. Nothing is
drawn while the first read is in flight. Dismiss reports its own failure in the
card.

## 7. The conversation's customer panel

`components/features/comms/CustomerContextPanel.tsx` is rewritten around the
conversation's `contact` ([api](api.md) §2): avatar and name linking to the
page about them — **Open person**, which lands on the person page (§3a) when
the contact has a person record link the reader can open, else on the
contact's page (§3b), through `contactHomePath` — "Also on Instagram, email" from the other identities,
the CRM line with **Link CRM record** (`?link=1` on the hosting route), and
the same suggestion notices as the detail (§3.1) with **Review** setting
`?review=`. A stream without an identity shows "Unknown sender" and no
actions. The panel is the doorway for "This may be the same person as …" at
the moment a person reads the conversation.

**As built (wave 2):** the panel hosts the review and link dialogs itself on
`/comms/conversations/:id/client` (`ContactDialogs`, shared with the contact's
page), and after a merge it opens the survivor. Under **Emails and numbers**
each address the conversation came through reads
`casey@acme.example → Casey Morgan · Change` or `+44… → Not linked · Link`,
and Change or Link opens the same link dialog. Its notices are the
suggestions only; merge and CRM notices stay on the contact's page. The CRM
line reads the conversation's own contact summary, and acting on it needs the
contact's read for `canAct`.

Inbox rows show the contact's display name as `customerLabel` and seed the
avatar with `customerSeed` = the contact id; the list search also matches
identity `senderKey`, `senderLabel` and `handle`
(`api/src/routes/customer-comms-conversations.ts:94-101` today matches
`customerAddress`). `?contact=<id>` is a queue criterion with the chip
"Contact: {name}".

**As built (wave 1):** the Dashboard's Inbox card rows name and seed a
conversation's contact exactly as the Inbox rows do.

## 8. Phone and Back

| Screen | 390 px | Back |
| --- | --- | --- |
| `/comms/customers` | Toolbar wraps; secondary columns fold into the primary cell; chips wrap | Back to Clients (`parent: 'origin'` pops to the real predecessor) |
| `/comms/customers/:contactId` | Pushed screen; header actions collapse into the overflow the header already owns | Back to People with its filters intact |
| `/comms/customers/:provider/:teamId/:recordId` | Pushed screen; the tile leaves the title row; the tabs become the sections menu | Back to People, or the page that opened it (`parent: 'origin'`) |
| Any dialog | Full-height modal | Closes the dialog first; a `blocking` confirm over it closes first of all |
| `/comms/conversations/:id` from a contact | As today | Origin-aware parent when supported, else Back to Inbox (reported) |
| Dashboard card | Both sides stay beside the arrows; evidence and actions wrap below | Unchanged |

## 9. Registry rows

```ts
// admin/src/navigation/surfaces.ts — Clients block, specific → generic
{ // the person page (§3a); the chooser's `conversationId` state is retired
  depth: 2, identityOf: (m) => `comms-customer:${m[1]}:${m[2]}:${m[3]}`, keyScope: () => 'comms-customer',
  intent: { state: ['section', 'review', 'assign', 'link'] },
  parent: 'origin', parentOf: () => ({ label: 'Back to People', pathname: '/comms/customers' }),
  pattern: /^\/comms\/customers\/([^/]+)\/([^/]+)\/([^/]+)$/, root: COMMS_ROOT, section: 'comms', type: 'detail' },
{ // the contact not in the CRM yet (§3b)
  depth: 2, identityOf: (m) => `comms-contact:${m[1]}`, keyScope: () => 'comms-contact',
  intent: { state: ['section', 'review', 'assign', 'link', 'create'] },
  parent: 'origin', parentOf: () => ({ label: 'Back to People', pathname: '/comms/customers' }),
  pattern: /^\/comms\/customers\/([^/]+)$/, root: COMMS_ROOT, section: 'comms', type: 'detail' },
{ // the list; replaces state ['conversationId', 'cursor', 'query', 'teamId']
  depth: 1, intent: { state: ['view', 'status', 'stage', 'team', 'endpoint', 'q', 'sort', 'cursor', 'limit', 'review'] },
  parent: 'origin', parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
  pattern: /^\/comms\/customers$/, root: COMMS_ROOT, section: 'comms', type: 'detail' },
```

Existing rows gain state: `/comms/dashboard` adds `review`;
`/comms/conversations/:id` and `/comms/conversations/:id/client` add
`review` and `link`; `/comms/inbox` adds `contact`. `admin/src/router.tsx:303-304`
gains `{ path: '/comms/customers/:contactId', element: lazyElement(CommsContactDetailPage, 'detail') }`
between the list and the record route. The totality lint fails until the row
and the route agree.

**As built (wave 2):** the list's state also carries `direction`, `page` and
`trail` (the shared pager's), the conversation rows carry `contact` beside
`review` and `link`, and the Dashboard carries `suggestionPage` beside
`review`.

## 10. Copy and aria

Strings live in the `commsCrm` namespace
(`admin/src/i18n/locales/{en-GB,cs,de,fr,it}/commsCrm.json`) under
`contacts`, `contact`, `suggestions`, `merge` and `link`; every locale ships
in the same change (the translation linter refuses a missing key). The
load-bearing en-GB strings:

| Key | String |
| --- | --- |
| `contacts.title` | Contacts |
| `contacts.columns.*` | Name · Channels · Lifecycle · Email · Phone · CRM · Open |
| `contacts.crm.linked` / `.notLinked` / `.suggested` / `.recordOnly` | Linked · Not linked · Suggested · Record only |
| `contacts.empty` | No contacts yet. Contacts appear when someone writes to a connected channel. |
| `contacts.noMatch` | No contacts match. Search matches channel names, addresses and numbers. |
| `suggestions.title` | Merge suggestions |
| `suggestions.evidence.crm_phone` / `.crm_email` / `.instagram_handle` / `.provider_link` / `.exact_name` / `.model_judgement` / `.agent` | Same phone · Same email · Same Instagram username · Provider link · Same name · Looks like the same person · Suggested by {agent} |
| `suggestions.why` / `.judgedBy` | Why: {reason} · Judged by {model} |
| `suggestions.merge` / `.link` / `.dismiss` | Merge · Link · Dismiss suggestion: {a} and {b} |
| `suggestions.samePerson` | This may be the same person as {name} |
| `suggestions.sameRecord` | This may be {name} in {provider} |
| `suggestions.notSame` / `.notThem` | Not the same · Not them |
| `merge.title` / `.description` | Merge contacts · Choose the contact to keep. The other's identities and conversations move to it. |
| `merge.keepContact` / `.keepRecord` | Keep this contact · Keep this record |
| `merge.deepCrm` | Also merge the records in DeepCRM |
| `merge.hubSpot` | Also merge the contacts in HubSpot — this cannot be undone |
| `merge.crmFailed` / `.crmApproval` / `.retry` | The CRM records were not merged: {error} · Approve the merge in DeepCRM, then retry · Retry |
| `merge.undone` / `.unmerge` | {name} was merged into this contact by {actor}, {when} · Unmerge |
| `merge.hubSpotUnmerge` | The HubSpot contacts were merged and cannot be separated; link this contact again if it needs its own record. |
| `contact.identities` / `.moveOut` / `.lastIdentity` | Emails and numbers · Move to a new contact · This is the contact's only email or number |
| `assignment.title` / `.unassigned` / `.assign` / `.change` / `.unlink` / `.linkedTo` | Link {address} to… · Not linked · Link · Change · Unlink · Linked to {name} |
| `contact.record` | CRM record (the conversation panel's heading) |
| `person.notInCrm` / `.linkToPerson` / `.createPerson` | Not in your CRM yet. · Link to a person · Create a person |
| `person.notReached` / `.lastActive` / `.duplicate` | Not reached yet · last active {time} · {name} is linked to this person too, and may be the same contact. |
| `context.open` | Open person |
| `contact.mergedFrom` | Opened from a contact that was merged into this one |
| `contact.standing` | Only a manager of {endpoint} can merge contacts |
| `contact.linkStanding` / `.linkStandingAny` | Only a manager of {endpoint} can link addresses · Only a manager of this contact's channels can link addresses |

Aria: the table carries `label="Contacts"`; each suggestion row is a `group`
named by both sides; the dismiss icon carries its full sentence; provider
marks carry the provider name as their accessible name and the endpoint
labels as `title`; a failure Notice is `role="alert"`, a success `role="status"`,
context none (`components/primitives/Notice.tsx`). The dialog's title is its
accessible name through the shared shell.

**As built (wave 2):** all seven catalogues (cs, de, en-GB, en-US, es, fr, it)
carry the strings; the families above are plural keys with a base key beside
them, as the translation lint requires, and Czech carries its `_few` forms.

Records now owns the stage rows directly with a right-hand disclosure, initially
collapsed and remembered across reloads. There is no Lifecycle subsection.
The Contacts page uses the Lifecycle stage dropdown with the in-context editor
described in [client CRM records](../../../standards/clients-crm-records.md#lifecycle-stages).
