# Arriving with content, and drafts

## Team content lifetime

The authenticated shell and standalone document window own a separate query
client for each admitted API origin, person, organisation and real team. A
team switch retires the previous content generation synchronously, before the
replacement session is rendered. Returning to the first team creates a fresh
generation. Its saved read cache is namespaced by that team's identity; it is
restored from the admitted session, or its exact bearer-bound startup display
snapshot while the live session check runs. A refused or changed session retires
that generation before replacement content appears.

Content requests, query and mutation callbacks, redirects, streams and fetched
image bytes retain their initiating generation. A retired generation cannot
update the replacement team's cache, render a late success or error, trigger a
toast or navigate to its old destination. The one realtime event stream
(`facades/realtime/event-stream.ts`) belongs to an admitted generation too: it
is not opened before a session is admitted or while a switch retires one, and
its subscribers re-attach when the generation is replaced, because retiring
aborts the old connection and nothing else would open the next. The shared
session coordinator stays outside the keyed product subtree so authentication
and account switches remain serialised. This browser lifetime does not grant
API or database access.

The client generation evaluation is `pnpm --filter @nessie/admin
test:e2e:team-content`; it drives the existing team picker with held HTTP
responses in headless Chromium. Its controlled boundary proves browser
retirement, not server-side team entitlement or PostgreSQL row security.

Chapter of [Navigation — how it is done](overview.md). §14–§15: prewarm,
previous data and the one skeleton that make a screen arrive with content, and
the draft rules that keep a half-written thing from being lost to a Back.

## 14. Arriving with content — **built** (step 10)

The stack slides for 300 ms; the destination has to have something to show
for it. Prewarming and retained reads share React Query; browser snapshots
restore selected reads before the authenticated app mounts.

### Saved reads and freshness

`lib/read-query-cache.ts` persists the explicit product-only allowlist in
`providers/read-cache-policy.ts`: projects, paged project directory metadata,
board definitions, favourites, agent menu records, channel navigation, scoped
people display records, computer navigation, document navigation and the first
page of each Channels conversation summary. Shared schemas in
`saved-product-reads.ts` define the narrow menu and directory contracts. Full
Agent, Channel, Personal Assistant and board-task DTOs are never hydrated from a
partial saved record. Their complete screens continue to read the live API.

A live `/me` response, or the exact bearer/account-slot/API-origin-bound startup
display snapshot, supplies restoration before authenticated children mount. The
live session check still runs immediately and replaces or withdraws that display.
The saved scope is a SHA256 digest of the API/person/team binding and its
entitlement fingerprint; the transient fingerprint input is never written.
Full human profiles, organisation/team administration, memberships and permission
fields are excluded, including nested fields. Canonical people, channel, team
and organisation query families stay live. Separate navigation projections save
channel labels, destinations, agent home-channel addresses and people's display
names/avatar references on the person's device, within the same scoped generation.
These UOA-owned display hints never become a server identity store or an access
authority. Cached channel navigation keeps posting and management disabled until
the canonical channel read answers. A canonical refusal retires these projections
with their source family. Starred rows and agent pictures use the saved display
directory rather than waiting for a second live agent lookup.
A saved project row remains a navigation doorway; the destination performs its
normal live access check. Membership chips and people on that row wait for its
live directory response. Privileged actions never derive from a snapshot.

The version-2 snapshot uses `nessie.read-cache.v2`. Startup removes every old
version-1 file, including unscoped files and files for other teams. Restore
revalidates and sanitizes every entry, immediately replacing prohibited fields
if a current-version file contains them. Unknown or incompatible data has no
legacy revival path. The existing team content generation fences late responses,
account/team switches and logout. A changed live authority digest cancels reads
and clears the previous query client before exposing the replacement session.

The snapshot remains bounded to 60 entries and 1,000,000 characters. Results
expire after 24 hours except computer navigation: known computer IDs, names,
last-known presence and update times remain until a successful inventory read
replaces them, even with an empty list. This narrow projection has priority
within the snapshot bounds and stays in memory for the team's lifetime. It
never hydrates the canonical executor list, access decisions, accounts, sessions
or monitor readings. Canonical inventory refusal retires its saved projection;
transient failures retain it. Other teams and accounts use their own snapshots.
Only changed eligible projections schedule a throttled write;
unrelated events and unchanged metadata write nothing. An unchanged successful
read renews its saved timestamp after half the maximum age so deduplication does
not prevent renewal. Pending mutations cannot pause independent successful reads
or the page-hide flush. During a mutation, persistence uses the last confirmed
projection; a new canonical fetch and its matching derived projection may advance
it, while manual optimistic changes wait for settlement.
Quota/private-mode failures remove the old file and leave memory reads working.
A 401 clears all saved data; 403/404 clears the refused query family, including
its menu projection. A polled agent availability refusal clears only that
availability read: it does not revoke the agent's independently admitted
conversation list. Only an agent's own record (`agentKeys.detail`) can say the
agent is gone for its reader: its refusal clears that agent's reads and leaves
the list and the menu alone. A refused part of an agent, such as its skills,
status, documents, triggers or to-dos, clears that part and nothing beside it,
then marks the record stale so an open agent page reads it again and the
record's own answer decides. The model options and telephone voice reads clear
only themselves. An agent page therefore never reports a missing agent because
one of its tabs failed. Transient failures retain the last successful display and
its original age; the Projects directory retains rows and offers Retry.
Derived display queries inherit that canonical success timestamp, including
after a failed refresh. Combining agent scopes gives live reads precedence over
snapshots and lets each successful list, even an empty one, replace its scope.
Task-transition rollback owns only its patched arrays and their exact query/data
update receipt. A refusal, replacement or newer read prevents an older failed
mutation from restoring its snapshots; untouched board envelopes are excluded.
Because a board's 404 can mean lost project access, a canonical board refusal
retires that project's task reads together and preserves other project prefixes.
Cross-project task arrays (the aggregate list, listed IDs and ticket searches)
retire with it because they can contain the same rows. Transient errors do not
retire successful reads or disable ordinary rollback.

A channel-detail 403/404 retires that room and its bound conversation summaries.
It removes the room from navigation without withdrawing other channels or agent
menus, including while another mutation is pending. A channel search refusal
does not revoke a room. A refused canonical channel list still retires its family.

The Channels summary preserves names, destinations, grouping, unread counts and
its first-page continuation, without messages or run state. Expanded agent IDs
remain a per-device display preference. The rich DM browser is not saved.
An expanded Channels conversation branch retries a failed summary read every
30 seconds until it succeeds, while a successful list refreshes on events.
Board definitions still restore and prewarm. Dedicated saved board-card metadata
restores titles, placement, labels and stable product-assignment references.
The existing board/cards accept a full-or-summary display type; full task DTOs
stay strict. Excerpts, arbitrary fields, profiles and permissions wait for the
live read. Cards open normal detail by ID; drag/edit waits for live facts.
Epic API headings may contain purpose excerpts, so saved epic titles come only
from matching cards' actual titles. Other saved epic headings show translated
a skeleton until the live read answers; hierarchy and progress still restore.
Unknown remote/unassigned filters show loading or unavailable/Retry until the
live read answers, rather than claiming there are no matching cards.
Documents saves narrow display projections for its root, selected space and
project Documents address, page-summary tree, and first Latest/Shared page.
Names, stable destinations, hierarchy, file types, sizes and timestamps restore
without seeding canonical space/page queries. Bodies, arbitrary metadata,
versions, grants and membership lists are excluded. Saved space/page data cannot
enable creation, upload, rename or sharing; those actions wait for live facts.
The action area uses the existing loading state while those facts are pending,
without claiming that the folder is read-only. Empty successful reads replace
the saved rows. A transient initial read retries every 30 seconds; a refusal
retires its display projection. Knowledge bodies, linked accounts, mail,
credentials and authority are never saved.

Directory events still read and patch the exact changed row. Transient failures
retry through that same coalescer with exponential delay capped at 30 seconds;
team retirement cancels queued work. A WebSocket reconnection, browser return,
native foreground event or online event reconciles mounted Channels/Documents
queries and marks inactive reads stale. It keeps successful rows mounted while
reads run. Startup and gap recovery use full entitled reads; there is no server
delta cursor or event replay guarantee.

Unused in-memory reads still survive for 30 minutes, independently of freshness.
Existing realtime invalidations and navigation prewarming remain active. A
project/channel destination uses only its own records; a cold board/feed keeps
its shared skeleton until the corresponding live read settles.

Focused verification is `test:menu-loading` and `test:ui:menu-loading` through
Turbo, with local headless `test:e2e:read-cache`. Evidence, the synthetic HTTP
boundary and remaining limitations are recorded in
[menu saved reads](../testing/menu-saved-reads.md). The original audit remains
[historical](../done/2026-09-26-loading-and-cache-audit.md).

### Prewarming and placeholder surfaces

The rail and sidebar start screen code on hover, focus or press. For an
app-relative destination, `navigation/screen-code.ts` matches the router's
actual definitions. It keeps the last match for the pointer and focus events
of one press. A new router drops that match. Hover never prefetches private
data. The query registry below remains the owner of data prewarming.

The Channels conversation tree has a lightweight summary read, separate from
the rich DM-home browser. Its shared pending/error states keep New conversation
available, and successful rows stay visible during refresh. Both readers share
the same authorisation, ordering, cursor and grouping rules. The finite request
scope and local headless journey are documented in
[Channels menu loading](../testing/channel-menu-loading.md).

- **Prewarm on intent** — `admin/src/navigation/prewarm.ts`. `usePrewarm()`
  returns `prewarm(to)`; `prewarmRowHandlers(prewarm, to)` is what a row
  spreads onto its element, firing on `pointerdown`, `touchstart` and `focus`
  — all *before* the click, so the destination's first query is in flight
  before the slide starts. The registry is six entries, keyed by destination
  path: `/channels/:id` → that channel's first messages page (its thread id
  read out of the already-cached channel list), `/projects/:id` (its section
  routes and a board's own settings) → the project's list of boards, and on
  the board route its selected
  board's cards (an explicit `?board=` starts that request in parallel),
  `/admin/agents/:id` → the agent's status,
  `/dashboards/:id` → the dashboard, `/knowledge-base/spaces/:id` → the space
  and its pages, `/admin/apps/:slug` → the app. Each entry calls the **exact
  `fetch*` function the destination's hook calls**, under the exact key from
  the destination facade's `keys.ts` — a URL spelled here would be a second fetcher, and the
  first divergence would fill the cache under the right key with the wrong
  shape (pinned: `prewarm.ts` contains no `/api/` literal). No hover storms:
  a per-hook TTL map (`PREWARM_TTL_MS`, 10 s) makes a focus/pointerdown/touch
  burst one request, and `prefetchQuery` honours the same `staleTime` so a
  warm entry costs nothing. Wired to the sidebar channel/DM/project/starred
  rows, the knowledge space list, the agents table, the app cards and the
  dashboards list.
- **Sibling swaps keep previous data where identities permit it.** A facade `useQuery` that is keyed
  by an entity id, or gated on one (`enabled: Boolean(id)`), passes
  `placeholderData: keepPreviousData` may bridge compatible list filters.
  Channel histories/replies and project boards/cards instead reuse only their
  own key; another room's messages or board's cards must not paint under the
  selected entity. Pinned by
  `admin/test/skeleton.test.ts`; the exemptions are billing, whose keys are
  scoped per UOA org/team and must never reuse another team's projection, and
  connected mail/Gmail drafts, where a mailbox, thread or provider draft is
  private third-party content and must never briefly paint under a new account,
  provider or entitlement identity. Comms conversation, endpoint access and
  customer-facade reads likewise resolve entitlement for each selected identity:
  the previous conversation's messages or permissions, or a previous CRM
  customer's live record, cannot stand in while the next one is loading.
  Task checklists are also exempt: their
  instructions and results may contain private research evidence, so changing a
  task id clears the panel until the next entitled read finishes. Project
  membership is likewise exempt because it is an authorization decision:
  switching projects clears the preceding role list until the destination
  project's entitlement read resolves, so a prior project's role can never
  briefly reveal board or sprint administration controls.
  Phone numbers (`admin/src/facades/sms`) are exempt as billing is: a number is
  bought, paid for and assigned per team and per number, so the previous
  team's, number's or country's prepaid status, inventory, requirements or
  agent candidates must never offer a purchase or an assignment against
  another.
  A single read opts out in place instead, with `placeholderData: undefined`
  and its reason beside it: an approval's private email, a machine's consent,
  and an executor conversation lease (`admin/src/facades/executors/leases.ts`),
  which reaches one conversation — a previous room's lease beside this
  composer would claim a reach the room lacks, and its End would act from here.
  A custom app's saved connection (`facades/apps/transport-hooks.ts`) and a
  goal's view (`facades/outcome-jobs/goal-hooks.ts`) opt out the same way:
  each is what a control beside it saves or posts back, so another app's
  address or another owner's goal revision must never stand in.
  Executor sharing and project inventory also clear on identity changes: old
  roles must never become edit controls for another machine or team, and a
  project's inventory must not briefly include another project's machines.
  Knowledge backlinks (`admin/src/facades/knowledge/backlinks-hooks.ts`) also
  opt out: their rows describe links to one exact page and must never appear
  under another page while it loads.
  The Knowledge provider keeps the pages query's previous result cached but
  treats it as loading until it belongs to the newly selected space. Otherwise
  opening a folder just after changing spaces briefly paints the previous
  space's document tree and can resolve its old document into the detail pane.
  A space-detail placeholder is likewise accepted only when its id matches
  the selected space, so its old name and write permissions never flash.
  The corollary is that **`isSuccess` no longer means "this entity's data"** —
  a query serving placeholder data reports success — so a consumer that acts
  on identity guards with the id: the thread read marker refuses while its
  messages are placeholders (`isConversationReadReady`'s
  `messagesArePlaceholder`, or it would advance the new thread's cursor to a
  message it never held), and the dashboard editor seeds its draft layout only
  from `dashboard.id === dashboardId`.
- **Pending is never "empty".** The three lists that asserted "nothing here
  yet" while still loading now render the skeleton: the knowledge space list
  (both its sidebar and the project Documents tab), the triggers column, and
  the workflows column. Each takes the fact from its own query, and a *disabled*
  query — the non-owner case, whose refusal is the page's own gate — is
  deliberately not "loading". A project's Board host treats a previous
  project's placeholder as loading too, so a project switch never paints the
  former board under the destination URL. The Board and project Documents
  surfaces route initial errors through `QueryState` and its Retry action;
  their successful empty guidance runs only after the same scoped read has
  settled.
- **Initial loading uses skeletons.** `QueryState` renders the shared list
  skeleton by default, or the caller’s `loadingVariant` for details, feeds and
  boards. Standalone pending reads use `Skeleton` with a translated `label`
  and the matching variant. Loading labels are accessible without visible
  centred sentences or bespoke spinners. Mutation and job progress remain
  distinct. Background refreshes retain existing content; `PageArrival` keeps
  its existing delay and handoff so quick reads do not flash placeholders.
- **One `Skeleton`, four page types** —
  `admin/src/components/primitives/Skeleton.tsx`: `list`, `detail`, `feed`,
  `board`, plus `SkeletonBlock` for the placeholders that are one sized
  rectangle (a dashboard tile holding its grid cell open, a pill standing in
  for a count). A screen picks the variant its content is shaped like, so the
  reveal lands on a plausible shell. It replaced three systems on two
  different tokens (`AppSkeletons`, `SectionSkeleton`, the agents/sessions
  table rows, the dashboard rectangle); `admin/test/skeleton.test.ts` pins
  that no other file under `admin/src` declares `animate-pulse` markup, with
  two allowed exceptions that pulse a live status rather than a placeholder.
- **A screen arrives once** — `admin/src/components/shared/PageArrival.tsx`,
  inside the scrolling body of `PageBody` and `SettingsPanel`, and of the
  Computers, AI models and Agent Store homes, which draw their own. The
  header partitions its actions into the row and More before its first paint
  (`useResponsivePageHeaderOverflow`), so a phone's action row no longer
  jumps a frame after each screen opens. A body with several sections used to show a "Loading…" line per
  section and grow each into its content as its read landed, so everything
  below moved once per read; a settings page's last section travelled 346 px
  and then 67 px more. The body now renders from its first frame, so all of
  its reads start together, but stays unpainted while any read with no answer
  yet is in flight, plus 80 ms to catch a read that starts only after
  another answers. Then it appears whole with a 160 ms fade. A body shows on
  its first frame, with no fade, when its reads are cached or already drawn
  from the device's saved reads. A saved projection (`useSavedProductRead`)
  names its canonical read in `meta.savedReadSource`, and while the
  projection has data that canonical read holds nothing, even though it stays
  empty until the live answer. The hold is capped at 2 s from the body's first
  render. The shared `detail` skeleton appears at 450 ms, so a fast screen
  never shows a placeholder at all. When a body replaces a page-level
  placeholder that has been on screen for at least 100 ms, its skeleton
  appears at once, so the wait never reads as placeholder, blank,
  placeholder. That placeholder is either the route-chunk `RouteLoading` or
  another arrival's skeleton. The hand-off is decided in layout effects of the
  same commit, because React keeps a Suspense fallback up for at least 300 ms,
  and the screen replacing it renders long before it is committed. A
  background refresh of data already on screen never holds anything, and
  nothing is held again after arrival: a tab, filter or next page loads
  inline. A page that is still deciding what to show passes `pending`; the
  Organisation pages do while their scope resolves. Layout stability is
  measured by the local headless [loading-stability suite](../testing/loading-stability.md).
- **One blob cache** — `admin/src/lib/blob-cache.ts`, behind
  `useAuthedObjectUrl` / `useAuthedObjectUrlFromPath`. An authed image cannot
  be a plain `<img src>`, so every avatar, app icon and attachment preview was
  fetched and decoded again on *every mount*. The cache is a bounded LRU
  (96 entries) of object URLs keyed by request path plus the caller's pinned
  MIME, reference-counted: an entry is revoked only when evicted, and only an
  entry nobody holds may be evicted — a `blob:` URL dropped without revoking
  leaks for the life of the tab, and one revoked under a live `<img>` renders
  as a broken image. A hit is read during render (`peekBlobUrl`), so a
  retained or re-entered screen paints its faces on the first frame; the
  resolved URL carries the key it belongs to, so a path change reads as a miss
  on that same render rather than one effect later. It is deliberately **not**
  keyed by token — the bytes stay valid across the 30-minute rotation that
  used to re-fetch every image on screen — and it is cleared with the query
  cache when the session ends.

## 15. Drafts — **built** (step 12)

New agent keeps its form and design conversation in the shared draft store.
Leaving to connect an account preserves both without a discard confirmation;
Start over and successful creation still clear them. Existing-agent edit guards
retain their own save contract.

Agent Store installation uses the same draft store, scoped by the current team
and listing. It stores only editable choices: name, visibility, inclusion flags,
tool/app identifiers and model identity. Restored choices are resolved against
the current install plan and model options. Closing keeps the draft; a successful
install clears it. The listing page and catalogue card share `?install=<slug>`
as the dialog owner, so a document restart can reopen the persisted form. Ordinary
Accounts/Back navigation already retains the live dialog through the shared stack.
The legacy `?add=true` instruction is consumed before opening that route state.

New agent leaves without a discard confirmation because its form and conversation
are durable drafts. The agent's Skills tab retains its existing `AgentLeaveGuard`
for unsaved changes. An existing agent's Instructions and Settings save as they
change (docs/standards/design-system.md → "Settings save as they change") and
retain their existing edit/save contract.
Leaving a screen is safe because the draft is already persisted. One
primitive, `admin/src/hooks/useDraft.ts`, is the only way a surface holds
unsent state.

```ts
const { draft, setDraft, flush, clear, restored, revision, saveError, isSaving } =
  useDraft<T>(key, {
    initial,                                  // the baseline; equal to it = nothing to store
    local: { debounceMs: 300 },               // localStorage buffer (default 300 ms; page hide flushes it)
    server: { debounceMs: 2000, save },       // where an endpoint exists (default 2 s)
    isEmpty,                                  // optional: what "nothing to store" means
    revive,                                   // optional: storage is untrusted input
  })
```

- **Key scheme — `draft:<surface>:<entityId>` inside the admitted content namespace**
  (`draftKey(surface, entityId)` adds the API origin, person, organisation and real team;
  a null entity or unadmitted context means no store, so the surface keeps its state in memory only).
  The key is the **entity**, never the screen, which is what fixes the
  reset-on-channel-change leak: a composer draft is per channel, a reply draft
  per root message, a task draft per task, an editor draft per page.

  | surface | key |
  | --- | --- |
  | channel and DM composers, both info drawers | `draft:composer:<channelId>` |
  | reply-thread composer (panel + Threads inbox) | `draft:reply:<rootMessageId>` |
  | message inline edit | `draft:message-edit:<messageId>` |
  | new-task dialog (an open ticket saves as it changes) | `draft:task:<new \| new-ticket \| new-in:epicId>` |
  | a ticket checklist's first title and next step | `draft:task-checklist:<taskId>` |
  | New agent (an existing agent saves as it changes) | `draft:agent-designer:new` |
  | Agent Store installation choices | `draft:agent-store-install:<listingSlug>` (team-scoped) |
  | Agent Designer conversation and unsent prompt | `draft:agent-designer-chat:<agentId \| new>` |
  | knowledge page editor | `draft:kb-page:<pageId \| new>` |
  | trigger editor | `draft:trigger:<triggerId \| new>`, or its doorway's own (`agent:<id>`, `workflow:<id>`, `board:<id>:<column>`, `document:<pageId>`) |
  | dashboard edit mode | `draft:dashboard-layout:<dashboardId>` |
  | workflow designer (pre-existing, its own store) | `nessie.workflow-designer.draft.<templateId \| new>` |

  Every key in the table is namespaced by the admitted content identity.
  Unowned legacy drafts stay untouched and are never imported into another
  team's namespace. A retired draft mount can persist its own local buffer;
  its pending server save cannot run against the replacement team.

- **Two lanes, a signature diff, and no retry loop.** The local lane buffers on
  a short debounce; the server lane flushes on a longer one. Both compare a
  signature, so a re-render that changes nothing touches neither storage nor
  the network. A payload the server **rejected** is remembered and never
  re-sent by the auto lane — only an explicit `flush()` retries it — and the
  rejection surfaces as `saveError` on the returned state, never a blocking
  dialog. Every storage access is guarded (private mode, quota, site data
  blocked), and a store that throws degrades to an in-memory draft.
- **A key change persists the outgoing draft under its own key first**, then
  reads the new one — the synchronous ordering is exactly what stops one
  channel's text and staged attachments arriving in the next. `revision` bumps
  only when the hook itself replaced the value (key swap, restore, `clear()`),
  which is how the uncontrolled composer repaints itself without a keystroke
  re-rendering its own text back into it.
- **Composer drafts carry staged attachment *metadata*, never bytes**
  (`components/features/channels/composer-draft.ts`): only a finished upload
  (`status === 'done'` with an `attachmentId`) is stored, because its bytes
  already live server-side. A draft whose text trips the structural
  `detectSecrets` scanner counts as empty and is deleted rather than written —
  the composer already refuses to send a credential, and the disk is the one
  place that refusal must also hold.
- **An existing ticket's editor starts at its live task identity.** Its stateful
  draft editor is keyed by task ID before layout focus/blur runs; an empty draft
  from a closed create dialog must not validate against a newly opened ticket.
  The same task keeps its editor state, while new-task drafts retain their
  existing local persistence.
- **Save buttons go where a server flush is not possible.** A **create** form
  cannot flush before its required fields are valid (the task dialog, a new
  agent, a new page — leaving keeps the local draft), and the **trigger
  editor** decides when automation fires, so re-arming a live schedule on every
  keystroke is not a save; both buffer locally, so nothing is lost. A new
  knowledge document's primary action publishes the created page in the same
  submit flow; **Save as draft** is the secondary action. An existing
  **knowledge page**, a **Markdown file** and a **dashboard layout** save to
  the server as they change instead: the server collapses a sitting's saves
  into one version and mints it on Publish, "Name this version…", leaving the
  editor or ten quiet minutes, so history keeps one row per sitting rather
  than one per save (`packages/knowledge/src/version-collapse.ts`,
  `packages/dashboard/src/services/dashboard-layout-versions.ts`).
- **A saved trigger saves as it changes.** Its Edit has no Save or Cancel:
  `useTriggerEditAutosave` sends the whole trigger through `useAutosave` when a
  select, switch or choice changes, and when a typed field is left, Enter is
  pressed or typing pauses, so a live schedule re-arms once per committed field
  and never per keystroke; only a person's own change saves. The dialog shows
  one `SaveStatus` line and Close, which sends what was just typed and calls
  `clear()`, so reopening reads the saved trigger. A create keeps its local
  draft when closed, as before.
- **A draft is written from a person's edit, never from a mount effect.** The
  agent form (`useAgentDesigner`, behind an agent's page and New agent) mirrors
  its reducer into the draft and once did so on mount,
  while the reducer still held the empty baseline: that write counted as
  "nothing to store" and deleted the draft the person had come back for. The
  mirror now skips an untouched form (decided by comparison against the
  baseline, not a first-run flag — StrictMode re-runs effects with refs
  intact, so a flag armed on the first pass let the second pass wipe it), and
  starts once the form is edited or a stored draft has been restored. Pinned
  by `admin/test/agent-designer-draft-restore.test.ts`, which fails without
  the guard.
- **Message inline edit closes without discarding**: Escape leaves the editor,
  the rewrite stays under the message's key, and only a successful save clears
  it.
- **The one confirm that stays** is `useLeaveGuard`'s — an agent-authored
  document still streaming into a thread. That is not a person's draft.

### The API is safe to auto-save against

- **`POST /api/v1/messaging/threads/:threadId/messages` takes a client idempotency key.**
  Body field `clientMessageId` (the `Idempotency-Key` request header is
  accepted as the transport spelling; the body field wins). It is stored on
  `Message.clientMessageId`, unique per thread
  (`messages_thread_id_client_message_id_key`; NULLs are distinct in
  PostgreSQL, so every message posted without one is unaffected). A retry
  carrying a key the thread already holds returns **200** with that message and
  re-derives any pending agent invitations from the committed message's stored
  mention metadata and current channel eligibility. A lost first response can
  therefore still show the explicit invitation action; retry never binds or
  wakes the agent. Attachments, alerts and push from the first attempt are not
  replayed. Two attempts racing past the pre-check are resolved by the unique
  index and the loser replays the winner. The admin composers mint one key per
  unsent draft, keep it while the attempt is unresolved, and mint a fresh one
  after a success or a channel switch.
  A saved attempt remains an in-flight send while its originating request is
  pending, including the draft flush before the request. The composer offers
  same-key retry only after an uncertain outcome or when an unresolved attempt
  is restored in a later mount; a normal send never shows a delivery-unknown
  warning while awaiting its response. An uncertain result displays that
  recovery notice alone; sign-in and access refusals still explain why a
  replay cannot proceed.
- **`If-Match` on the conditional writes.** `PUT /api/v1/integrations/dashboards/:id/layout`
  (`Dashboard.revision`), `PUT /api/v1/workflows/:workflowTemplateId`
  (`WorkflowTemplate.version`) and `PATCH /api/v1/knowledge/pages/:pageId`
  (`KnowledgePage.revision`, added in migration
  `20260902130000_knowledge_page_revision`) accept the revision the caller
  edited — bare, quoted, or weak — and answer **409** with
  `details.currentRevision` when it is not the current one
  (`DASHBOARD_REVISION_CONFLICT`, `WORKFLOW_TEMPLATE_VERSION_CONFLICT`,
  `KNOWLEDGE_PAGE_REVISION_CONFLICT`). A header the server cannot parse is a
  **400 `INVALID_IF_MATCH`**, never a silent unconditional save; a missing
  header or `*` means "no opinion" and saves unconditionally, which is what
  makes it the "keep mine" answer. The one parser is
  `api/src/lib/if-match.ts`.
- **A conflict is a choice in place, never a dialog.** The dashboard renders a
  bar over the grid and the workflow designer replaces Save in its header, both
  offering **Keep mine** (save again with no precondition) and **Take theirs**
  (drop this draft and rehydrate). The draft survives either way.

Pinned by `admin/test/use-draft.test.ts` (restore, debounce, key-change
isolation, signature diff, a rejection kept out of the retry loop, `clear`, a
throwing store), `admin/test/draft-surfaces.test.ts` (every adopted surface
calls `useDraft` with its entity key and carries no discard confirm),
`api/test/message-idempotency.test.ts`,
`api/test/if-match-conditional-writes.test.ts`, and
`packages/knowledge/test/page-revision-db.test.ts`.

Documents save completion belongs to the exact mounted, uncovered editor and
submitted draft snapshot. A late success preserves newer words and replacement
editors. Native new-document drafts persist the original operation UUID and
request before sending; explicit retries resolve that immutable receipt before
using its saved revision/version for updates, moves or publication. Current
menu publication remains pinned to the reviewed version. Platform Skills uses
the shared editor with its own provider's acknowledged ID/revision while mounted.
See [Documents consumer recovery](../testing/documents-recovery-consumers.md).
