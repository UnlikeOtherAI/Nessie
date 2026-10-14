# Arriving with content, and drafts

## Team content lifetime

Live `/me` changes to roles or organisation/project/team memberships retire
the same content generation as a team switch before publishing the new
entitlements. The session stays signed in; permitted content is re-read with
the current authority. Both memory and the saved read snapshot are reset, so
an old entitled result cannot be relabelled with a reduced-permission scope.

Authenticated file helpers accept root-relative `/api/` paths on the configured
API origin, never arbitrary initial URLs. They fetch with `cache: 'no-store'`,
including when a browser already holds an older immutable HTTP response.
The bounded, generation-owned blob cache still avoids repeated fetches inside
one admitted content lifetime. Large-file redirects to signed object-store
URLs keep following normally; browsers strip the bearer on a foreign-origin
hop. The focused browser proof is described in
[admin remediation verification](../testing/admin-audit-remediation.md).

Documents share one editor and history-dialog consumer between their workspace
and standalone window. A new document's unsent draft is keyed by its destination
space and initial folder; existing documents retain their page identity. A
create acknowledged before a publication failure is reused on retry in the
same editor, and an unchanged retry does not append another version. Editing
the failed draft updates that acknowledged page before retrying publication.
This does not resolve a creation whose response was lost before its id arrived.

The authenticated shell and standalone document window own a separate query
client for each admitted API origin, person, organisation and real team. A
team switch retires the previous content generation synchronously, before the
replacement session is rendered. Returning to the first team creates a fresh
generation. Its saved read cache is namespaced by that team's identity; it is
restored only after the current session has been verified.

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

The content-mutation wrapper preserves TanStack's stable `mutate` and
`mutateAsync` identities within one generation. Effects may depend on those
methods without reissuing writes whenever optimistic state changes. A new
generation gets new guarded methods; references retained from a retired
generation remain fenced even after the same team is admitted again.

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

`lib/read-query-cache.ts` persists only the product-data allowlist in
`providers/read-cache-policy.ts`: projects, boards and board cards, agent
lists, favourites and each agent DM's conversation list. Human profiles,
organisation/team directories and mixed channel/Personal Assistant/project
member-directory responses stay in memory. Agent-owner profiles and human
board-card display names are removed from saved product reads; stable subject
references and human-authored product text remain. These labels refresh from
the API after reload, so offline reload cannot reconstruct the whole sidebar
or pages that require live team/project placement. Cold directory groups use
the shared loading/error/Retry states rather than claiming there are no rows.
A cached ticket with an assignee reference but no canonical name says
“Assignee”; an actual unassigned ticket still says “Unassigned”.

A live `/me` response confirms the user, API server, selected team, roles and
membership fingerprint before product reads hydrate. Every restored query is
invalidated, including reads with infinite stale time. Existing snapshots in
all owned account/team read-cache namespaces are re-projected without activating
those scopes; malformed snapshots are removed. This retirement preserves valid
product reads and leaves drafts and unrelated local storage untouched. There
is no offline mutation queue or cached authentication decision. React
StrictMode effect replay retains hydrated product queries. Effect teardown
stops subscriptions, pending flushes and queries; real content retirement
still clears memory and disk synchronously through the context abort listener.

The snapshot is limited to 60 entries, 1,000,000 characters (at most about
2 MB of UTF-16 storage), and 24 hours per result. Writes are throttled to one
per second, flushed on page hide, and deferred during mutations. Stored data
is parsed against the shared response schemas. Corrupt, oversized, expired,
foreign-session and incompatible-version snapshots are ignored; blocked
storage or quota exhaustion leaves ordinary memory caching working. Logout,
account/team changes and a changed live entitlement fingerprint fence pending
writes and clear the snapshot before the replacement session is exposed.
An explicit 401/403/404 on an authenticated read removes its old content and
any disk copy. A transient refresh failure preserves the last successful board and
offers Retry.

The owning channel workspace distinguishes its channel lookup from message
history: an unresolved channel shows the shared skeleton; a refused, missing
or unavailable selected channel shows an error and Retry. It cannot render an
empty message feed or a zero-member roster before that lookup settles. The
composer hooks and routed overlays remain owned by the workspace, so selected
routes and unsent drafts survive lookup recovery. A proven channel with no
messages still uses its normal empty conversation state.

A conversation list is saved by name only: its first page, each row's title,
room and unread count, with `lastMessagePreview` and `activeRun` cleared — a
preview is a message body and a run is live state, so a restored row shows
neither until its refresh lands. The integration product catalogue stays off
disk because it carries linked external accounts; a product assistant's row
under the Personal Assistant therefore still appears when that read answers.
Which agent DMs the reader left expanded is a per-device convenience in
`localStorage` (`nessie.sidebar.agent-conversations-expanded`), like the
section collapse cookies.

Unused in-memory queries survive for 30 minutes, independently of freshness.
Project/channel/team directories become stale after one minute and revalidate
on focus; message history after 30 seconds. Existing realtime invalidations
still refresh mounted data. `board.updated` refreshes board definitions as
well as cards. Message/document bodies, mail, memberships, credentials,
linked external accounts and live execution state are deliberately excluded
from disk persistence.

Projects and channels reuse only the selected entity's own data. A cold
board or message feed uses the shared skeleton until its first result arrives; a scrum board does not
claim there is no active sprint before its sprint read settles. A channel URL
never falls back to the first room when the requested room is absent.

Verification: `test:e2e:read-cache` drives the real app headlessly at desktop
and phone sizes with delayed HTTP responses, checking saved boards before
responses arrive, background replacement, warm channel navigation, account
isolation, disk profile exclusion, and restoration of the authorized Channels
sidebar after held canonical identity/channel reads answer. The audit and limits are recorded in
[`../done/2026-09-26-loading-and-cache-audit.md`](../done/2026-09-26-loading-and-cache-audit.md).

### Prewarming and placeholder surfaces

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

Nothing in the admin asks a person "discard changes?" about their own draft. The one
exception is an agent's form — New agent and an agent's Instructions and
Settings — where `AgentLeaveGuard` asks (Stay / Discard changes) before a
person leaves with unsaved changes, by product decision on 2026-10-10; the
draft is still persisted underneath.
Leaving a screen is safe because the draft is already persisted. One
primitive, `admin/src/navigation/useDraft.ts`, is the only way a surface holds
unsent state.

```ts
const { draft, setDraft, flush, clear, restored, revision, saveError, isSaving } =
  useDraft<T>(key, {
    initial,                                  // the baseline; equal to it = nothing to store
    local: { debounceMs: 300 },               // localStorage buffer (default 300 ms)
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
  | task dialog | `draft:task:<taskId \| new>` |
  | task checklist result | `draft:task-checklist:<taskId>` |
  | an agent's page and New agent (one agent form) | `draft:agent-designer:<agentId \| new>` |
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
- **Save buttons go where a server flush is possible.** Three surfaces keep
  their primary action deliberately, each for a stated reason: a **create**
  form cannot flush before its required fields are valid (the task dialog, a
  new agent, a new page — leaving keeps the local draft); the **knowledge page
  editor** and the **dashboard** each append a durable version per save, so a
  debounced flush would bury the history their version panels exist for. A new
  knowledge document's primary action publishes the created page in the same
  submit flow; **Save as draft** is the secondary action. Editing an existing
  page continues to use **Save version**. The **trigger editor** decides when
  automation fires, so re-arming a live schedule on every keystroke is not a
  save. All four still buffer locally, so nothing is lost.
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

- **`POST /api/threads/:threadId/messages` takes a client idempotency key.**
  Body field `clientMessageId` (the `Idempotency-Key` request header is
  accepted as the transport spelling; the body field wins). It is stored on
  `Message.clientMessageId`, unique per thread
  (`messages_thread_id_client_message_id_key`; NULLs are distinct in
  PostgreSQL, so every message posted without one is unaffected). A retry
  carrying a key the thread already holds returns **200** with that message and
  no `pendingAgentInvites`, rather than the **201** of a fresh post — the
  attachments, alerts, push and orchestration of the first attempt are not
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
- **`If-Match` on the conditional writes.** `PUT /api/dashboards/:id/layout`
  (`Dashboard.revision`), `PUT /api/workflows/:workflowTemplateId`
  (`WorkflowTemplate.version`) and `PATCH /api/knowledge-base/pages/:pageId`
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
