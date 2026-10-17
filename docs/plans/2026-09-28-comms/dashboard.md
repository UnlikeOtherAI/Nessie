# Clients Dashboard and section menu

Status: direction approved by the user on 28 September 2026; this is the
implementation contract. When a brief and this document disagree, this
document wins; when the code and this document disagree, the code wins and
the deviation is reported. Built on branch `claude/clients-dashboard`; each
place where the build departs from the text below is marked **As built**.

The user asked for a Clients home page that follows Respond.io's Dashboard
one-to-one, with Respond.io's left-hand structure: a few main sections, each
opening into its own submenu. This supersedes two statements in
[Interface](interface.md) §1: Clients no longer opens on the Inbox, and the
dashboard no longer waits for Reports.

## 1. Decisions

- **Clients opens on the Dashboard at `/comms/dashboard`.** `/comms` remains
  the list root that [PR #945](https://github.com/UnlikeOtherAI/Nessie/pull/945)
  introduced. On a phone, the root page is the Clients menu, because the iPhone
  shell draws no web header and so has nowhere for a menu drawer
  ([stacks and layout](../../navigation/stacks-and-layout.md)). The menu lists
  Dashboard first. On wider layouts, `ContextualListRoute` forwards `/comms` to
  `/comms/dashboard` instead of `/comms/inbox`. The rail, the account menu and
  the mobile tab keep the `/comms` path.
- **The Inbox lives at `/comms/inbox`**, as #945 established.
  `/comms/conversations/:id` and `/comms/conversations/:id/client` keep their
  addresses.
- **Three main sections: Dashboard, Inbox, Contacts.** There is no AI Agents
  entry, because agents are present everywhere in Nessie. Businesses and
  Locations follow Contacts; Merge suggestions follows them. Configuration
  lives in Admin → Clients (changed 2026-09-30).
  Broadcasts, Workflows and Reports are not added.
- **Arrangement and density follow Respond.io; the drawing is Nessie's.** Use
  Nessie tokens, primitives and the house identity-tile shape. Do not copy any
  Respond.io logo, illustration, icon artwork or wording beyond plain labels.
- **Cards without Nessie data yet.** Lifecycle reads the team's CRM authority or
  shows a setup doorway. Merge suggestions arrive with the contact-identity work,
  designed separately in [contact identities](contact-identities/overview.md); the Dashboard does not render
  that card until the capability exists. Upcoming Broadcasts is omitted until
  Broadcasts ships.
- **Customer avatars are generated, deterministic and drawn by Nessie.** Team
  member avatars remain the existing UOA-backed `UserAvatar`.

## 2. Routes, registry and Back

All changes go through `admin/src/navigation/surfaces.ts` and the existing
framework ([overview](../../navigation/overview.md)). No second router, stack
or Back implementation.

| Path | Screen | Registry | Back |
| --- | --- | --- | --- |
| `/comms` | Clients menu on a phone; forwards to `/comms/dashboard` on wider layouts | list root from #945 (`contextualList: true`, depth 0) | — |
| `/comms/dashboard` | Dashboard | depth 1 detail, section `comms`; intent state `team`, `range`, `tab`, `inboxPage`, `memberTeam`, `memberStatus`, `memberPage` | Back to Clients |
| `/comms/inbox` | Inbox | #945's depth-1 row; intent state gains `team` and `assignee` | Back to Clients |
| `/comms/conversations/:id` | Inbox with reader | #945's nested `splitInline` row, depth 2 | Back to Inbox with its filters; from a Dashboard row, Back to Dashboard (see below) |
| `/comms/conversations/:id/client` | Customer context | #945's depth 3 | Back to Conversation |
| `/comms/customers` and detail | Contacts | as #945 and today | Back to Clients / Back to Contacts |
| `/comms/accounts`, `/comms/saved-replies`, `/comms/crm-settings` | Admin → Clients | depth 1 in the Admin stack; channel details/connect remain depth 2 | Back to Admin |

A conversation opened from a Dashboard row should return to the Dashboard, with
its tab and page intact. Use the framework's origin-aware parent when the
nested `splitInline` row supports one. If it does not, keep "Back to Inbox" and
report the gap; do not hand-roll Back. The desktop rail, the account menu and a
fresh desktop visit all land on the Dashboard through the `/comms` forward.

**As built:** the conversation row declares `parent: 'origin'`, which the
nested `splitInline` row supports unchanged. Back pops to whichever screen
opened the conversation — the Dashboard with its `tab` and `inboxPage`, or the
Inbox with its filters — and replaces to the Inbox on a cold link. Two
consequences of the framework's origin rule: the control reads "Back" rather
than "Back to Dashboard" when it pops somewhere other than the declared
parent, and a cold link on a phone seeds the Clients menu beneath the
conversation instead of the Inbox, as the Contacts detail row already does.

## 3. Section menu

`admin/src/layouts/admin-shell/CommsSidebarNav.tsx` builds a model for the one
shared `SidebarMenu`. The Clients tab already names the menu, so it has no
additional title. Dashboard is an ordinary destination. Inbox and Contacts
are uppercase collapsible section headers, as in Channels: pressing either
header only opens or closes its own list and never changes the route.
Contacts has a separate plus button that opens the same `CreateCustomerDialog`
as the Contacts page's Add contact action, over the current screen.
Both entry points create in the active UOA team's CRM and ask for no team
selection inside the popup.

```text
▦ Dashboard                         /comms/dashboard
⌄ INBOX
    All                       148   /comms/inbox?view=all
    Mine                        3   /comms/inbox?view=mine
    Unassigned                 44   /comms/inbox?view=unassigned
    TEAMS          (only with more than one entitled Clients team)
    CS                        101   /comms/inbox?view=all&team=<teamId>
    ACCOUNTS
    [provider] Help email           /comms/inbox?view=all&endpoint=<endpointId>
    [provider] Support WhatsApp
    LIFECYCLE      (the selected team's CRM stages, with an account, while Inbox is open)
    [stage] Customer            9   /comms/inbox?view=all&stage=<key>
⌄ CONTACTS                       +
    People                          /comms/customers?view=people
    ▸   [stage]      (one team's CRM stages, folded under People)
                                    /comms/customers?view=people&stage=<key>&team=<teamId>
    Not in your CRM yet         3   (only above zero, with a CRM) /comms/customers?view=unlinked
    LISTS
    Merge suggestions           4   (only while there is one to answer)
                                    /comms/customers?view=suggestions
  Businesses                        /comms/businesses
      Locations                     /comms/locations
⌄ MAILBOXES                      +  (only for a reader with a connected mailbox of their own)
    All                             /mail
    [service mark] Alex work        /mail/<source>/<accountId>
    [service mark] Support inbox ⚠  (one that cannot be read says why)

Admin:
⌄ CLIENTS
    Channels                        /comms/accounts
    Saved replies                   /comms/saved-replies
    Customer records                /comms/crm-settings
```

Channels, Saved replies and Customer records live in Admin's new Clients
section. Their existing URLs and page-level read/write entitlements remain;
the navigation registry owns them in the Admin stack, including channel detail
and connection flows. Cold starts, Back, the rail and native tab selection all
use that ownership. Member access is preserved: placing configuration in Admin
does not add a role gate to reading it, and existing mutation gates still apply.

**As built (inbox rows, 2026-10-11):** the Inbox lists the same stages as
queues, as Respond.io's Inbox does: a LIFECYCLE heading under the Accounts
rows and Mailboxes — last, so Mailboxes never reads as a stage — then one row
per stage of the selected team's CRM in its own order, each
opening `/comms/inbox?view=all&stage=<key>` with its open conversations as
the count (`GET /api/comms/conversations/stage-counts`, [inbox](inbox.md) §6).
They are drawn only while Inbox is open, the reader has an account a
conversation could arrive on, and the team's stage list reads `ready`; the
counts are read only then too, since each read asks the CRM about
every linked contact in an open conversation. A count the CRM could not give
is left off rather than shown as zero.

Lifecycle is a nested collapsible category inside Contacts; its stage rows are
visibly indented through the shared fold renderer. Stage icons use CRM keys
with themed semantic colours: lead/prospect blue, active amber, customer green,
partner violet, former/other grey, and unknown stages blue. Translated labels
never choose colours. Provider marks and other navigation icons retain their
existing treatment. **As built (inbox rows):** a key outside that list takes
one of the four colours by hash rather than blue, so a team's own stages read
apart; the Inbox rows' stage pills and both menus' stage icons share the one
rule (`components/features/comms/lifecycle-stage.ts`).

Merge suggestions follows Businesses and Locations and stays in Clients. A
successful zero open count greys out the row, while it remains clickable to
reach dismissed history. Loading or failed reads do not assert an empty feed.
Its count is fetched even when Contacts is closed.

**As built (first-run review, 2026-10-10):** a row is drawn only where it
opens onto something, so a first-time person meets no dead ends in the menu
(skills/ui-design/SKILL.md §2; [review](../2026-10-10-clients-first-run-review.md)).
**Mailboxes** is the menu's last section, drawn only for a reader who has a
connected mailbox of their own (`GET /api/mail/accounts`); for everyone else it
would open onto "nothing is connected". Like Contacts and Businesses it opens
on All (`/mail`, every mailbox with its state), then lists each mailbox with
its service's mark, a warning mark naming why on one that cannot be read, and a
plus that opens Connect a mailbox (as built 2026-10-11). **Merge suggestions** is news, not
furniture: it stands as the last Contacts row while there is an open
suggestion, with its count, and is not drawn at zero — dismissed history stays
reachable at `/comms/customers?view=suggestions&status=dismissed`, which the
Dashboard card's View all and a contact's notices still open. **Locations**
hangs under Businesses as its always-open child, because a location is a
business's place. **CRM records** is labelled **Records**, and the help rail
(§7) says what the word means.

On a phone this same menu is the `/comms` root page. Inbox, Contacts and
Lifecycle start open before a reader has chosen otherwise, and their independent
open/closed choices persist in cookies across routes, menu remounts and page
refreshes. Closing Contacts preserves Lifecycle's separate choice. Admin's
Clients group uses the same persistence as other Admin groups. The shared
collapse component owns all folding motion, and Contacts' plus stays available
when Contacts is closed.

- Each destination's `aria-current="page"` follows its URL criteria, decided
  by the pure functions in `layouts/admin-shell/comms-menu.ts`. Section
  headers have `aria-expanded` and are never links or current-page rows.
- Counts are open conversations under exactly the destination's criteria,
  contacts, merge suggestions, or customers in a lifecycle stage. They appear
  only above zero; the All queue already carries the Inbox total.
- A Clients team is an entitled team owning at least one Clients account;
  ambient session context never silently narrows the list.
- `test:e2e:clients-menu` walks section folding, navigation, the Contacts plus
  and the shared creation dialog on phone, tablet and desktop widths.

## 4. Dashboard layout

Page: `admin/src/pages/comms/CommsDashboardPage.tsx`, with cards under
`admin/src/components/features/comms/dashboard/`. Each file stays under the
500-line cap. Page background `--bg`. Cards are `--panel` with a 1px `--sep`
border, the design-system card radius and 16px padding. Content padding is
24px on desktop and 16px on phones, with a 16px gap between cards.

**Header bar** (the shared screen header, not a new one): title **Dashboard**
on the left. On the right, when the viewer sees more than one Clients team, a
compact **All teams** select (`?team=`) that scopes every card. Then two
stacked 12px lines: "Last updated {relative time}" and "Time zone ·
{IANA zone} (GMT{offset})", from `Intl`. Last comes a primary **Refresh**
button that refetches every card and shows its busy state while fetching.

**As built:** Refresh is a secondary action with the rotate glyph. The design
system's header rule is that re-reading a screen is never primary, and this
header has no other action to outrank. The page body uses
`.comms-dashboard-surface` — the work surface one step toward the text colour —
because no `--bg` token exists.

**As built (first-run review, 2026-10-10):** the two stacked lines are one
quiet "Updated {relative time}" beside the team select and Refresh. The time
zone line told a person their own time zone and drove no decision, so it is
gone; the day buckets still use the browser's zone. A card's pager draws
nothing on a single page, and the Team members status select is the card's
only control. The header's tab-strip row holds the help button while the
Clients help rail (§7) is closed.

**Row 1: Lifecycle** (full width). A section heading, **Lifecycle** (18px
semibold), sits outside the cards. On the right is a gear icon button to
`/comms/crm-settings`, visible only to people who may edit CRM settings. Below
it is a wrapping row of stage tiles, each at least 150px wide and sized to its
content: the stage label (13px semibold), then the count (22px semibold) with
its share of the listed total (12px, `--tx3`). Tiles appear in the CRM's own
stage order, including stages with a zero count. Tiles are not links in this
slice; the Contacts work adds lifecycle filters and then wires them.
**As built (contact identities, People since 2026-10-16):** each tile opens its
stage's people, `/comms/customers?view=people&stage=<key>&team=<teamId>`
([one People list](../2026-10-16-clients-people-list.md)). Other
states:

- `not_configured`: one compact card, "Connect a CRM to see lifecycle
  stages", with a **Set up CRM** button to `/comms/crm-settings` for editors.
  Anyone else reads "Ask an admin to connect a CRM".
- `needs_team`: shown when All teams is selected and more than one visible
  team has an authority. The card reads "Choose a team to see its lifecycle
  stages" and has an inline team select.
- `unavailable`: "Lifecycle stages are unavailable from {provider} right now",
  with **Retry**.

**Row 2, two equal columns** (stacked below 1024px): Inbox card | Team members
card. Five rows each, with a fixed row height so both cards align.
**As built:** the columns restack on the page's own width (a container query at
760px), since the admin forbids arbitrary viewport breakpoints and the pinned
Clients menu takes a third of a 1024px window.

*Inbox card.* Title **Inbox**, then the shared `TabBar` with
**Open {n} · Assigned {n} · Unassigned {n}** (counts in `--tx3`), where the
tab is the `tab` URL state. Each row is a link to the conversation:

- a 36px generated customer avatar;
- line 1, the customer label (14px semibold, truncated). This is the same
  label the Inbox shows today, `customerLabel`;
- line 2, the provider mark (14px), then the latest customer or staff message
  preview (13px `--tx2`, one line, plain text; the server truncates it to 120
  characters and never includes notes). A direction arrow follows: ↙ in amber
  when the customer wrote last (label "Customer wrote last"), ↗ in accent when
  staff replied last (label "Replied");
- the right column, line 1: when `oldestNeedsReplyAt` is set, the wait as
  "152d 10h 5m" (12px `--tx3`, `tabular-nums`) with a clock icon and the title
  "Waiting for a reply since {date}". Otherwise it shows the latest message's
  relative time with no clock;
- the right column, line 2: a 20px `UserAvatar` for the assignee with their
  name (13px), or a neutral person glyph and "Unassigned". **As built:** the
  avatar wears the shared presence mark, as everywhere Clients names a
  teammate.

Footer: a pager on the left (‹ › "Page 1 of 30") and a secondary **View all**
button on the right that opens the exact Inbox queue for that tab. Open is
`/comms/inbox?view=all&state=open`, Assigned is
`/comms/inbox?view=assigned&state=open`, and Unassigned is
`/comms/inbox?view=unassigned&state=open`. With no rows, the card shows "No
open conversations". Viewers who may add a channel and have no accounts also
see a **Connect a channel** link to `/comms/accounts`.

**As built:** with a team chosen, View all and each team member's count link
also carry `&team=`, so the queue they open is the one they counted. The tab
counts render through the shared `TabBar`'s `count` as "Open (22)". The pager
is the card's own compact ‹ › control: the card is a fixed five-row preview
whose full, paged list is the queue View all opens, so it offers no page-size
choice. On a phone the assignee column keeps the picture and leaves its name
to assistive technology.

*Team members card.* Title **Team members**, then two compact selects: **All
teams** (hidden when there is only one team) and **All statuses** (Online,
Away, Offline). Each row has:

- a 36px `UserAvatar` with the shared `PresenceBadge` at its bottom-right;
- the name (14px semibold);
- line 2, "{n} open conversations" or "No open conversations" (13px `--tx3`),
  which links to `/comms/inbox?view=all&state=open&assignee=<userId>`;
- on the right, the presence label (Online / Away / Offline, or the person's
  status emoji and label when they set one), and under it since when that
  state holds — "Since 1:25", "Since yesterday", "Since 27 Sept", with the
  full date as its title — as Respond.io's team list has it. Beside a custom
  status the line names the state it dates ("Online since 1:25").
  **As built:** `GET /api/presence` carries `since` per person, read from
  `user_presence.state_since`. The write that changes a state stamps it —
  coming back after a lapse, activity after idling, a status the person
  sets — in the same statement as the heartbeat when nothing changed and one
  more only when something did (`services/presence.ts`). Idling into away
  and dropping offline are written by nobody, so their times are derived:
  away from when the last activity aged out, offline from when the person
  was last seen. A row no change has stamped yet answers no "since" rather
  than a guess, and the signed-in person's own line shows only while the
  server's state matches the one the browser shows.

Rows sort online first, then away, then offline; within each group by open
count descending, then by name. The footer is the pager only.

**As built:** the card's own team select appears only while the page is on All
teams; a chosen page team scopes the card instead.

**Row 3: Conversations** (full width). Title **Conversations**; on the right a
range select: Last 7 days, **Last 14 days** (the default) or Last 30 days,
held in `range` URL state. It shows two stats, each with an info tooltip:

- **Opened** ("Conversations started in this period");
- **Closed** ("Conversations resolved or closed for inactivity in this
  period").

Each stat shows a 28px value and a delta badge against the preceding period of
equal length: green when it rose, red when it fell, and "—" when the previous
period was zero. Below them is a grouped bar chart built with Recharts, using
the dashboards feature's conventions (`components/features/dashboards/`):

- SVG fills are `var(--token)`, so a theme switch repaints the chart;
- the tooltip is Nessie's own and renders its values as text nodes. Reuse
  `WidgetTooltip` rather than writing another;
- Opened is `--accent` and Closed is a lighter accent tone. Add a token if none
  exists, defined for both themes. **As built:** `--comms-trend-closed` on
  `.comms-trend-chart`, the accent mixed toward each theme's `--surface-inverse`,
  so it is paler than Opened on dark themes too;
- the legend sits top-left, the x axis reads "15 Sep", the gridlines are
  dashed `--sep`, and the chart is 240px tall.

There is no "View all reports" button, because Reports does not exist.

**Phone (390px)**: one column. Lifecycle tiles form a two-column grid. The
header wraps: the title and Refresh share the first line, and the time-zone
lines move to the second.

## 5. Definitions and API

**Open** means state ∈ {`needs_reply`, `waiting_on_customer`, `snoozed`,
`needs_routing`}. **Assigned** means open with `assignedUserId` set, and
**Unassigned** means open without one. Rows use the Inbox order
(`oldestNeedsReplyAt` ascending, nulls last, then `id`).

One where-builder serves the Inbox list, every count and the Dashboard rows. It
is extracted from `api/src/routes/customer-comms-conversations.ts` into
`api/src/services/comms/`. A count can then never disagree with the list it
opens. The list API gains:

- `view=assigned`;
- `state=open`, the pseudo-state above;
- `teamId`, matching the endpoint's team, which must be one of the viewer's
  visible teams or the request answers 404;
- `assignee=<userId>`.

The Inbox reads these values from the URL. It shows every non-default criterion
as a removable chip above the list, for example "Open", "Assigned to Jakub" or
"Team CS", and names the `assigned` view in its header.

New endpoints, with strict zod schemas in `packages/schemas`
(`comms-overview.ts`) and admin facades in `admin/src/facades/comms` that
follow `query-keys.ts`:

```ts
// GET /api/comms/conversations/counts?teamId=
{ all: number; mine: number; assigned: number; unassigned: number } // open only

// GET /api/comms/overview/queue?tab=open|assigned|unassigned&page=1&teamId=
{ counts: { open: number; assigned: number; unassigned: number }
  page: number; pageCount: number                        // 5 rows per page
  rows: Array<{
    id: string; customerLabel: string; customerSeed: string
    provider: 'email' | 'whatsapp' | 'instagram'
    latestMessage: { kind: 'inbound' | 'outbound'; preview: string; occurredAt: string } | null
    oldestNeedsReplyAt: string | null; latestMessageAt: string | null
    assignee: { userId: string; label: string } | null }> }

// GET /api/comms/overview/team?teamId=
{ members: Array<{ userId: string | null; uoaSub: string | null; label: string; openAssigned: number }> }

// GET /api/comms/overview/trend?days=7|14|30&tz=<IANA>&teamId=
{ days: Array<{ date: string /* YYYY-MM-DD in tz */; opened: number; closed: number }>
  totals: { opened: number; closed: number }; previous: { opened: number; closed: number } }

// GET /api/comms/overview/lifecycle?teamId=
| { state: 'ready'; teamId: string; provider: 'hubspot' | 'deepcrm'
    stages: Array<{ key: string; label: string; count: number }>; total: number }
| { state: 'not_configured' } | { state: 'needs_team' }
| { state: 'unavailable'; provider: 'hubspot' | 'deepcrm' }
```

- **Scope.** Every endpoint resolves `visibleCommsEndpointIds` /
  `visibleCommsTeamIds` for the caller. Scope comes from entitlement, never
  from the session's active team.
- **Team roster.** The Team members card shows the union of each visible
  Clients team's current active roster. Bound tenants read the full selected
  team directory from UOA under the roster subject assertion, including
  people without a materialized local principal; those rows have `userId: null`
  and no product-assignment count. Open counts are grouped by stable local user
  id. Unbound tenants read `TeamMember`. Assignee and responder choices remain
  limited to existing local principals with the relevant product grants. The
  client filters by status using `usePresenceLookup` and pages five rows at a
  time.
- **Trend.** Opened counts conversations by `createdAt`. Closed counts distinct
  conversations per day with a `state_changed` activity whose `detail.to` is
  `resolved` or `closed_inactivity`. Conversations whose `resolutionOutcome` is
  `no_action_required` are excluded. Days are bucketed in SQL with
  `AT TIME ZONE`, using a tz validated with `Intl` (otherwise 400).
- **Lifecycle.** Add `lifecycleSummary()` to the `CustomerProvider` facade
  (`api/src/services/comms/customer-provider.ts`). HubSpot reads the
  `lifecyclestage` property's options (label, display order) and one search
  per stage for its `total`. DeepCRM uses its record query/count tool when that
  tool can filter by lifecycle, and otherwise answers `unavailable`. Reads run
  under the caller's identity, exactly as the Contacts directory's do. Cache
  them for 60 seconds per authority in a bounded in-memory map.

  **As built:** DeepCRM can count by lifecycle. `crm_schema_get` names the
  object type's `lifecycle_stage` select (the standard CRM template's
  attribute) and its options, and `crm_records_count` counts each non-archived
  option under the caller's own record visibility; an object type without that
  select answers `unavailable`. HubSpot reads
  `crm/properties/2026-09/contacts/lifecyclestage` beside the adapter's
  date-versioned object path; neither provider was exercised live. The cache is
  keyed per authority **and per caller**, because DeepCRM's counts follow each
  person's visibility, and it lives in the route factory's closure, bounded to
  200 entries — a read-through cache that is never an authority. At most 30
  stages are counted.

## 6. Customer avatars

`components/features/comms/CustomerIdentityTile.tsx` is the only customer
avatar. It takes a `seed` and, where one exists, a `pictureUrl`.

**A network picture first.** A Facebook or Instagram customer's profile
picture is fetched by the stream's one profile lookup and stored through the
FileService ([the Meta channels standard](../../standards/clients-meta-channels.md),
"Receiving"). The wire carries it as `pictureUrl` — the stored file's
thumbnail path — on the conversation summary (its first stream's picture), the
Dashboard queue row and the contact summary (its newest identity whose stream
has one). The tile loads it with the session's bearer through
`useAuthedObjectUrlFromPath`, the path every stored image takes, and draws it
over the generated face, which is also what shows while it loads and if it
fails. Email and SMS customers have no network picture, nor does a CRM record
no contact holds, so they wear the generated face.

**The generated face.** The seed is the contact id, else the customer's
normalised address, else a CRM record's scoped key, and it is hashed (FNV-1a,
`customer-avatar.ts`) to pick two things, so one person wears one face
everywhere and for good:

- one of twelve vivid tones — teal, orange, blue, violet, green, pink, yellow,
  coral, sky, lime, periwinkle and orchid;
- one of eight dark line-drawn faces (`CustomerAvatarFace.tsx`): smile, grin,
  glasses, fringe, freckles, wink, surprised and calm — two eyes, a mouth and
  at most one detail.

The tones are tokens in `styles.css` (`--customer-avatar-tone-0`…`11`), each a
light-theme value and a slightly deeper dark-theme one chosen by
`light-dark()` from the element's own colour scheme, which every theme
declares; a browser without `light-dark()` keeps the light values. The face is
drawn in `--customer-avatar-ink`, a near-black that keeps at least 4.5:1
against both values of every tone — a unit test reads the tokens and checks
each pair with the WCAG formula. The face is inline SVG rendered through
`IdentityTile`'s `{ kind: 'icon' }` fallback, so size and shape stay the house
tile: the rounded square, not Respond.io's circle
([design system](../../standards/design-system.md)).

**As built:** every call site passes what it has — the Inbox row, the reader
header and its message tiles, the customer panel, the Dashboard's Inbox card,
the Contacts table, the contact page, the contact picker, and the merge and
suggestion rows pass `pictureUrl`; the CRM records directory and a record side
of a link or suggestion have none. A Facebook or Instagram customer has no
contact until Meta intake creates their identity
([the Meta channels standard](../../standards/clients-meta-channels.md)), so
their picture shows in the Inbox, the reader and the Dashboard, and reaches
the customer panel and Contacts through the contact once one exists. The
Contacts page title reads **Contacts** to match the menu. The accessible label
stays the customer's name.

## 7. First visit: introduction, setup steps and help rail

Added by the first-run review of 2026-10-10
([review](../2026-10-10-clients-first-run-review.md)). The Dashboard is the
section's home, so it is where a team that has set nothing up is met.

**What "first time" means.** A structural fact, never a guess from content:
the reader can see no Clients channel at all (`useCommsEndpoints` answers an
empty list). A chosen CRM alone does not end it, because without a channel
the Inbox is still empty and the steps are still the page. The decision lives
in `components/features/comms/setup/clients-setup-state.ts`.

**The introduction** (`ClientsIntroDialog`, mounted by the shell as
`ClientsIntroGate` over every `/comms` route, so a deep link meets it as the
home does; Mail, a person's own connected mailbox, stays open to them) is the shared `Dialog` in front of a
first-time section until the trial is started in this browser: the three
things Clients does — one inbox across email, Facebook, Instagram, SMS and
WhatsApp; agents that answer from the team's documents and saved replies
within the role set per channel; the people and businesses behind the
conversations, kept in Nessie or HubSpot — a line that the first month is
free and nothing is charged until a plan is chosen, and one choice: **Try
Clients free for a month** or **Go back**. Only starting the trial opens the
section, remembered under `nessie.admin.clients.trial-started`; Go back,
Escape and the close button all return to the screen the person came from
(the shared Back resolver, else the home), and the introduction stands again
next time. The second pass changed this from a dismissable "Not now": a
person who declined was let into the section anyway, which made the choice
meaningless. The trial is still wording — no entitlement, billing or
server-side gating exists — and the review records that.

**The setup steps** (`ClientsSetupGuide`, on the shared `SetupStep` the
Computers page also uses) stand where the cards will be while the section is
first-time, each ending in the control that does it, or the sentence saying
who can:

1. **Connect a channel.** What a channel is, in a person's words; the
   connected channels listed with their marks once any exist; **Add channel**
   for an organisation administrator, opening the same `AddChannelDialog` as
   Admin › Clients › Channels in place rather than sending the person to
   Admin; "An administrator adds channels" for anyone else; and, while no
   shared mailbox is waiting, the one line that email needs a shared mailbox
   connected in Company connections first.
2. **Decide who answers.** People from the Inbox, or an agent that reads the
   team's documents and saved replies and then helps when asked, drafts for
   approval or replies on its own — the three roles the channel page already
   offers. Doorways: **Choose who answers {first channel}** (the channel's own
   page), **Write what agents should know** (Docs), **Saved replies**.
3. **Keep customer records.** **Use Nessie records** sets the active team's
   DeepCRM up on the standard template in one press (the same mutation the
   Customer records page saves, with `person`/`name`), and **Connect
   HubSpot** opens Customer records with HubSpot chosen (`?provider=hubspot`).
   A team whose UOA link or DeepCRM app key is missing gets HubSpot only; a
   reader who may not configure reads who can. Once chosen, the step is done
   and names the provider.

A step that is done keeps its place and shows a check instead of its number.
Step 2 is never marked done: nothing structural says a team has decided, and
a false tick would be worse than none.

**The help rail** (`ClientsHelpRail`, the shared `HelpRail`) is beside the
Dashboard in both states, open by default on a wide screen and a drawer
below `lg`, remembered per browser as `nessie.help.clients-home`. It says
what Clients is for, who does what, and what the words mean — Channel,
Inbox, Mine, Unassigned, Contact, Records, Business, Location, Lifecycle,
Merge suggestions, Saved replies, Mailboxes — and never repeats the page.

**Empty states elsewhere follow the same rule** — say why it is empty and
what to do, through the shared `EmptyState`, and draw no control that opens
onto a refusal: the Inbox tells no-channel, narrowed-away and nothing-waiting
apart and offers Add channel in place; Contacts hides Add contact, Import and
Fields until a CRM exists and offers Add contact once one does; Records,
Businesses and Locations explain the word and offer the next step; Mailboxes
explains a mailbox read as yourself and offers Connect a mailbox; Admin ›
Clients › Channels widens its list column into the explanation and Add
channel. Customer records (`/comms/crm-settings`) asks one question in plain
words — Nessie records or HubSpot — and keeps the DeepCRM field names under a
fold that opens only for a custom mapping or a refused field. It saves as it
changes: choosing Nessie records saves at once, a field name when it is left,
and HubSpot when its token is submitted with **Connect HubSpot**; a refusal is
said under its field or on the page's one status line, and the choice draws
back to what the team has. The set-up
pages under Admin declare `parent: 'origin'`, so Back from one of them
returns to the screen that opened it, Dashboard or Admin.

## 8. Verification

- **API tests on Postgres.** For each view, the counts equal the list's totals.
  A conversation on an endpoint the caller cannot see is never counted or
  listed. Trend bucketing is correct across a tz day boundary. Closed excludes
  `no_action_required`. `teamId` outside the visible set answers 404. Prove one
  test red without its fix.
- **Admin unit tests.** The same seed gives the same avatar, and the tones are
  distributed. Inbox and Contacts are open together on every route. Each Inbox child's
  active state matches its URL.
- **Browser.** Take screenshots at 1280 and 390 px, light and dark, of:
  - a Dashboard with data, an empty organisation, and Lifecycle
    `not_configured`;
  - each "View all" and team-member link landing on the matching Inbox rows
    and chips;
  - on a phone, Back from a conversation to the Dashboard with the tab and
    page kept.
- **Docs.** Update [Interface](interface.md) §1–3 and record the slice in
  [Implementation](implementation.md).
