# Navigation style — Classic or Tree, one personal choice

Status: built, 2026-09-29 (deltas from this plan are in "As built" at the end). Ondrej asked for one personal setting that decides
where an agent's conversations and a documents hierarchy are listed: inside
the page (**Classic**, today's column) or inside the menu on the left
(**Tree**). It is a dropdown at the top of Appearance that saves on change.
The same choice presets the Documents Finder's view — a project's Docs tab and
the standalone Documents section alike — because Documents has a tree view of
its own. The rules a change here follows are in
[reply-threads.md](../standards/reply-threads.md) ("The doors"),
[design-system.md](../standards/design-system.md) ("One sidebar menu") and
[scoped-settings.md](../standards/scoped-settings.md).

## Goal

- One account-level preference, `navigationStyle: 'classic' | 'tree'`, on
  `User.preferences`. Absent means Classic. It follows the person into every
  organisation, like their theme.
- **Appearance** (`/settings/appearance`, `/admin/personal/appearance`) gets a
  card at the top of the page, above Colours: a `Select` with two options,
  Classic and Tree, saved through `PATCH /api/auth/me/preferences` the moment
  it changes. No Save button.
- **Classic, conversations:** exactly today's page — an agent DM lists its
  conversations as `AgentConversationBrowser`, a column beside the
  conversation where it fits and the DM's first section, Conversations, where
  it does not. The agent's row in the Channels menu is a plain row: no
  children, no chevron, no "New conversation" under it. The DM's home and the
  browser carry New conversation.
- **Tree, conversations:** the agent's row in the Channels menu opens to its
  conversations, and the page has no column and no Conversations section at
  all. The tree is no longer cut at five. What it shows when opened is the
  DM's conversations with activity in the last two days, never fewer than
  three and never more than fifteen; whenever more exist a **Load more** row
  reveals ten more, in place, as many times as the reader likes.
- **Classic, documents:** the Finder opens in its classic browser views —
  Columns, or List when that is what the reader last chose in the strip.
- **Tree, documents:** the Finder opens in its Tree view on every host: the
  standalone Documents section (`/knowledge-base`, where the tree is the
  screen's menu column) and a project's Docs tab (where the tree is published
  into the project's Docs row of the Projects menu). The strip still switches
  the view for the screen on show, and choosing Tree or a classic view there
  writes the preference back, so the strip and the setting never disagree.

## What is there today

- The tree under an agent DM is `SidebarConversationsBranch`
  (`admin/src/components/features/agents/conversations/SidebarConversationsBranch.tsx`),
  mounted by `agentRow` in `admin/src/layouts/admin-shell/channels-menu/rows.tsx`
  for the Personal Assistant, product assistants, agent DMs and starred
  agents. It asks the server for one page of `SIDEBAR_CONVERSATION_LIMIT` (5)
  through `useAgentConversationRows` with `preview: { limit, moreHref }`, never
  pages, and its "Show more" is a `more: { to }` link to the DM's home. The
  menu's `SidebarMenuChildren.more` (`components/shared/sidebar-menu/model.ts`)
  is a link only.
- `useAgentDmEntry` (`layouts/admin-shell/useAgentDmEntry.ts`) reads the
  latest conversation through the tree's page size so the two share a cache
  entry.
- The column and the tab are decided in `pages/channels/useChannelTab.ts`
  (`conversationsColumnShown`, `isConversationsTabAvailable` in
  `components/features/channels/channel-tabs.ts`) from
  `useConversationsColumnFit` and `useAgentDmHasConversations` (which reads the
  column's 30-row page). `ChannelsPage` passes `conversationsAt`
  (`column | tab | none`) to the home for its description line.
- `User.preferences` is a JSON column; `UserPreferencesSchema`
  (`packages/schemas/src/identity.ts`) strips unknown keys, `PATCH
  /api/auth/me/preferences` (`api/src/routes/auth-core.ts`) merges keys, and
  `useUpdatePreferences` (`admin/src/facades/auth/hooks.ts`) writes them.
  `FocusModeProvider` is the optimistic pattern: local state, rolled back on
  error. Theme and text size are the precedent for an account-level,
  cross-tenant preference living here rather than in `ScopedSetting`
  ([2026-09-05-organisation-custom-theme.md](2026-09-05-organisation-custom-theme.md)
  → why the person level keeps its store).
- The Finder's view is `useTabParam('view', FINDER_VIEWS, storedView)` in
  `DocumentsFinder.tsx` and `KnowledgeDocumentPane.tsx`, where `storedView` is
  the `knowledgeViewMode` cookie through `migrateStoredFinderView`
  (`finder/finder-view.ts`, default `columns`); the strip's `onSelectView`
  writes the cookie. `admin/test/tab-param.test.ts` pins the
  `useTabParam('view', FINDER_VIEWS, storedView)` shape by source.

## Proposal

### The preference

`packages/schemas/src/identity.ts`: `navigationStyle: z.enum(['classic',
'tree']).optional()` on `UserPreferencesSchema`, with a comment saying what
each value decides. Nothing else changes on the server — the PATCH merges
keys and `MeResponseSchema` carries it. `api/test/preferences-merge.test.ts`
gains a case in the shape of the focus-mode one.

`admin/src/facades/auth/hooks.ts` gains `useNavigationStyle()` returning
`{ style: 'classic' | 'tree', setStyle, updating }`: `style` is
`me?.user.preferences?.navigationStyle ?? 'classic'`; `setStyle` writes
through `useUpdatePreferences` with local optimistic state rolled back on
error, exactly as `FocusModeProvider.setFocusModeEnabled` does. Every reader
below reads `style` from this hook and nothing re-derives it.

### The Appearance card

`admin/src/pages/settings/appearance/NavigationStylePanel.tsx`, first in the
`AppearancePage` grid. An `admin-card p-4` section like the Focus mode card in
`NotificationsPage.tsx`: `SectionLabel` (Layout), a one-line description, and
on the right a `Select` (`components/shared/FormControls.tsx`) with the two
options, `aria-label`led, `disabled` while `updating`. `onChange` calls
`setStyle` at once. The description says, in a sentence each, what Classic
and Tree do for conversations and for documents, and that it is saved to the
account. Words under `settings:appearance.navigationStyle.*` in all seven
catalogues, `en-GB` the source.

### Conversations, Classic

`buildChannelsMenuModel` input gains `navigationStyle`; `SidebarNav` passes
`useNavigationStyle().style`. In `rows.tsx`, `agentRow` attaches `children`,
`childrenDomId` and `expansion` only when the style is `tree`. Nothing else
in the menu changes. `useChannelsMenuExpansion` keeps its `selectedAgentId`
input; with no children on the row it has nothing to open.

`useAgentDmEntry` reads the latest conversation with the page size of the
list the page will draw: the tree's page in Tree, the column's
(`AGENT_CONVERSATION_BROWSER_PAGE_SIZE`) in Classic, so the answer still
brings a list the reader can see up to date.

### Conversations, Tree

`SidebarConversationsBranch` is only mounted in Tree, so it has one shape:

- It reads `useAgentConversationRows({ pageSize: SIDEBAR_TREE_PAGE_SIZE, … })`
  with `SIDEBAR_TREE_PAGE_SIZE = 15` (exported from the branch file, replacing
  `SIDEBAR_CONVERSATION_LIMIT`). `useAgentConversationRows` takes `limit:
  number | null` (how many of the loaded rows to show, folds counted over
  those) in place of `preview`, and its `hasMore` is `limit !== null &&
  (rows.length > limit || query.hasNextPage)`. `AgentConversationList`'s
  `preview` prop and its `moreHref` link are unused since the branch replaced
  the old tree; remove them (verify with a grep first).
- The window rule is one pure function, `initialTreeReveal(rows, now)` in a
  new `sidebar-tree-window.ts` beside the branch, unit-tested: count the rows
  whose `lastActivityAt ?? createdAt` is within `SIDEBAR_TREE_RECENT_MS`
  (two days) of `now` — the list is newest-first, so that is a prefix — and
  clamp it to `[SIDEBAR_TREE_MIN_ROWS = 3, SIDEBAR_TREE_MAX_ROWS = 15]`. The
  reader's own unlisted standing conversation (prepended by the rows hook) has
  no activity yet and sorts first; it is a row like any other and counts. A
  `null` activity with no `createdAt` counts as outside the window.
- The branch keeps `revealed: number | null` in state (it is unmounted when
  the row closes, so a reopen starts afresh while the query cache survives,
  the contract in
  [2026-09-28-sidebar-menu-component.md](../plans/2026-09-28-sidebar-menu-component.md)
  → "Children that load later"). Until the reader presses Load more, `limit`
  is `initialTreeReveal(rows, now)` computed from the first settled answer
  and held (a `useRef` of `Date.now()` on mount is enough; do not recompute
  it on every refetch or a new conversation would shrink the window). A
  press sets `revealed = shown + SIDEBAR_TREE_LOAD_MORE_STEP (10)`, and when
  that exceeds the loaded rows and `query.hasNextPage`, calls
  `query.fetchNextPage()` — one fetch of 15 covers a step of 10. While a
  page is loading the row is disabled and reads Loading… (`list.loading`).
- The Load more row is `more: { label: t('list.loadMore'), onPress, disabled,
  testId: 'agent-conversation-load-more' }`. `SidebarMenuChildren.more`
  becomes a union: the link it is today, or `{ label; testId?; onPress;
  disabled? }`, and `SidebarMenuChildrenView` draws the press variant as a
  `<button type="button">` with the same `sidebar-menu-press` class and
  `data-menu-part="link"`, so the geometry the component suite measures does
  not move. Update the model section of the sidebar-menu plan.

### The page in Tree

`useChannelTab` takes `navigationStyle`. In Tree `conversationsColumnShown` is
false, `isConversationsTabAvailable` (given `navigationStyle`) is false, and
`useAgentDmHasConversations` reads the tree's page size instead of the
column's so the DM asks for one page and shares it with the sidebar.
`settled` still waits for that answer, because the home's line depends on it:
`conversationsAt` gains `'sidebar'` — Tree and the DM holds a conversation —
with a new `home.descriptionSidebar` line ("Pick a conversation under
{{name}} in the menu, or start a new one." or as good), and `'none'` stays
what it is for a DM nothing has been said in. (Since 2026-11-10 the home is a
message box and says none of these lines; `conversationsAt` is the one fact
`holdsConversations`.) `ChannelConversationSurface`
receives `null` for both `conversationsColumn` and `conversationsTab`, which
it already handles.

### Documents

`finder-view.ts` gains `resolveFinderDefaultView({ navigationStyle, stored })`:

- `tree` → `'tree'`.
- `classic` → `stored` when it is `columns` or `list`, else `columns`.
- absent → `migrateStoredFinderView(stored)`, today's answer, so a reader who
  chose Tree in the Finder before this change keeps it on that device until
  they save a preference.

`DocumentsFinder.tsx` and `KnowledgeDocumentPane.tsx` seed `storedView` from
it (keep the name `storedView` and the `useTabParam('view', FINDER_VIEWS,
storedView)` call the tab-param test pins). The strip's `onSelectView(next)`
still calls `selectView(next)` and now also: `next === 'tree'` →
`setStyle('tree')` when the style is not already tree; `columns` or `list` →
`setStyle('classic')` when not already classic, and the cookie is written
with that classic view. The cookie's meaning narrows to "the classic view
last chosen on this device", which is why `resolveFinderDefaultView` reads it
only under Classic. Extend `knowledge-finder-tree.test.ts` or a new
`finder-view.test.ts` with the resolver's table.

### Doorways

The home is the Appearance card. The Finder's view strip is the in-context
doorway for documents and writes the same preference. Conversations get no
second doorway: the DM's home stays a home, and the setting sits beside theme
and text size where a person looks for how the app is laid out. Rule zero's
checks are met by the card, the strip and this sentence.

## Order of work

1. Schema and API test; `useNavigationStyle`; the Appearance card and its
   seven catalogues.
2. The sidebar-menu `more` press variant, `useAgentConversationRows`'s
   `limit`, `sidebar-tree-window.ts` with its test, the branch, `rows.tsx`,
   `useAgentDmEntry`.
3. `channel-tabs.ts`, `useChannelTab`, `useAgentDmHasConversations`,
   `ChannelsPage` and the home's `sidebar` line; unit tests
   (`agent-conversations-column.test.ts`, `channel-agent-tabs.test.ts`,
   `read-query-cache.test.ts` where they name the page of five).
4. `finder-view.ts` resolver, the two Finder hosts, the strip's write-back,
   tests.
5. Docs: `reply-threads.md` ("The doors" — the tree rule and when each
   surface is drawn), the sidebar-menu plan (model, pages of fifteen),
   `2026-09-08-agent-conversations.md` (an as-built note pointing here),
   `design-system.md` (the Appearance page holds the Layout card),
   `docs/plans/2026-09-16-documents-finder-ui/browser-ui.md` (the view's
   default), and `CLAUDE.md`'s agent-conversations paragraph.
6. Browser suites: `admin/e2e/sidebar-menus/fixtures.mjs` seeds
   `navigationStyle: 'tree'` on `/me` so the Channels states keep
   photographing the CTO tree, with its conversations' activity within two
   days of now so the window shows them; the `sidebar-menu-component`
   `models.tsx` mirror gains the press-style Load more; `agent-conversations`
   and `read-cache` runners set the preference where they walk the sidebar
   (Tree) and clear it where they walk the column (Classic) — the sidebar
   request they wait for asks for `limit=15`, and `read-cache`'s "the tree
   stops at five" becomes the window rule with Load more revealing the rest
   in place.

## Verification

- `pnpm lint`, `pnpm typecheck` (Turbo), `admin` and `api` unit tests through
  Turbo.
- Screenshots, headless, of `/settings/appearance` at 1280 and 390 px in both
  states, and of an agent DM at 1280 px in Tree with more than fifteen
  conversations: the tree open, Load more pressed once, no column on the
  page; and in Classic with the column and a plain agent row.
- `pnpm --filter @nessie/admin test:e2e:sidebar-menus` as `before` and
  `after`, then `test:e2e:sidebar-menus:compare before after` — the expected
  structural change is the CTO branch: from five rows and "Show more" to the
  windowed rows and "Load more".
- `pnpm --filter @nessie/admin test:e2e:sidebar-menu-component`.
- `test:e2e:agent-conversations` and `test:e2e:read-cache` need a database;
  where none is available they are updated by reading and recorded here as
  not run.

## Decisions

- **Either the tree or the column, never both.** "Prefer trees" and "Columns"
  name where the list lives; drawing both is the duplicate surface Rule zero
  refuses, and the sidebar's old "Show more → the column" only made sense
  while the column existed under it.
- **The window is decided once per opening.** Recomputing it on every refetch
  would let a new conversation push the fifteenth out from under the reader.
  *Superseded as built:* the window follows the list until the first Load more
  press, then is held; a new conversation only adds to the count.
- **Load more fetches fifteen and reveals ten.** The step is what the reader
  asked for; the page size is the network's and stays one entry in the cache
  under one key, so `useAgentDmEntry` and `useAgentDmHasConversations` share
  it. *Superseded as built:* the DM entry reads one page under a key of its
  own (`agentKeys.latestConversation`); the has-conversations read still
  shares the tree's key.
- **Classic keeps List.** The preference has two values, but the Finder has
  three views; List is a classic browser view, so a reader who prefers it
  keeps it under Classic through the cookie that already remembered it.
- **The strip writes the preference.** Two memories of one choice would
  disagree within a day; the URL is the screen's, the preference is the
  person's, and the cookie only remembers which classic view.

## As built

What differs from the plan above, and what was added to prove it.

- **Two hooks, not one.** `useNavigationStyle()` (`facades/auth/hooks.ts`)
  only reads: the Channels menu, the DM page and the DM entry use it.
  `useNavigationStyleSetting()` is the control's: `{ chosen, style, setStyle,
  saving, saved, saveFailed }`, used by Appearance's card and the Finder's view
  strip. `chosen` is undefined for someone who never chose, which the Finder
  needs, and `setStyle` writes any change from `chosen`, so a first choice of
  Classic is recorded rather than left looking like none. The pending value
  stands only while its write is pending, which is the rollback.
- **The window follows the list until Load more is pressed.** The plan pinned it
  at the first settled answer. That would have held the cached page's count
  against a fresher answer, so the count is recomputed from what the list holds
  (`initialTreeReveal`, measured from when the row was opened) until the first
  press, then held at what was shown plus ten. A new conversation only adds to
  the count; nothing shrinks.
- **`useAgentConversationRows` takes `limit`** (a number, or a function of the
  rows loaded) and returns `limit` and `loaded`, in place of `preview`.
  `AgentConversationList`'s `preview` prop had no caller left and is gone with
  its "Show more" link row.
- **Pure pieces, so they can be tested.** `sidebar-tree-window.ts` holds the
  window, the page size and `loadMoreStep`; `channel-tabs.ts` gained
  `isConversationsColumnShown` beside `isConversationsTabAvailable`, both taking
  the style; `dm-conversations-page.ts` maps a style to the page of the DM's list
  the reader's screen reads. `SIDEBAR_TREE_PAGE_SIZE` lives in the window module,
  not the branch file, and `SIDEBAR_CONVERSATION_LIMIT` is gone.
- **`SidebarMenuChildren.more` is a press only.** The link variant had one user,
  the old "Show more", and is deleted rather than kept beside the new one. The
  button is `aria-disabled` while busy, not `disabled`, so focus stays on it.
- **The home's line is `conversationsAt: 'sidebar'`** with `home.descriptionSidebar`
  ("Pick a conversation under {{name}} in the menu…").
- **The Finder's view memory is one file.** `useFinderViewMemory.ts` holds
  `useFinderDefaultView` (the fallback, read once per mount) and
  `useRememberFinderView` (what a strip choice writes: the style, and the
  cookie only for a classic view). The local name is `defaultView`, not
  `storedView`, which would now be a misnomer, and `tab-param.test.ts` pins the
  new shape. `DocumentsFinder.tsx` sits on the file-length cap, which is why the
  write-back is a hook and not four lines in it.
- **Found in review, fixed before merge.**
  - A product assistant keeps its tree in Classic (`treeInClassic`). Its DM
    page resolves no agent, because a room cannot place it, so the page draws
    no column and no home and the tree was the only way to its conversations
    and to a new one. The plan had every agent row go plain in Classic.
  - The Finder's default view is decided once, in `KnowledgeWorkspace`, and
    handed to the Finder; the workspace also decides whether the open document
    has a Back. The document pane used to resolve its own default and could
    disagree with the Finder for the moment between a view being chosen and the
    style's write landing.
  - Preference writes run one after another (`scope` on `useUpdatePreferences`).
    The plan disabled the dropdown while saving; that would drop keyboard focus,
    and two writes in flight could land in the wrong order. A queued write is
    still pending, so the control still shows it.
  - The DM entry reads one page of fifteen under a key of its own
    (`agentKeys.latestConversation`). Sharing the visible list's key would have
    re-read every page a reader had loaded, one after another, for the press to
    wait on.
  - Load more counts from the rows on screen (`loadMoreStep`'s `limit` and
    `loaded`), so a page that never arrived is asked for again at ten more,
    not fifteen.
  - The real-stack suite's empty-DM case runs as Classic, whose rule it judges.
  - A group DM of people and one agent keeps its column or section in Tree
    (`conversationListStyle`): the menu lists it among the groups, with no
    agent row to hold a tree, and the page's home had pointed at one.
- **Proof.** Unit: `sidebar-tree-window.test.ts`, `finder-default-view.test.ts`,
  the Tree and Classic rules in `agent-conversations-column.test.ts` and
  `channels-menu-model.test.ts`, and the API's `preferences-merge.test.ts`.
  Browser: a new pure fixture suite, `test:e2e:navigation-style`, over the
  sidebar-menus organisation (whose fixture now takes the preference back through
  its PATCH route, and dates the CTO's conversations from the real clock: six
  recent, fourteen old); the fixture-driven `read-cache` suite, which now walks
  the window, Load more and Tree's and Classic's DM page; and the real-stack
  `agent-conversations` suite, which reads the sidebar as Tree and walks the
  column as Classic. `sidebar-menus` was captured before and after and compared.
  The real-stack suite ran end to end against a migrated local Postgres with
  pgvector, and passed. Two things in it were stale before this change, from
  the execution-scoped tool catalogue, and are repaired so it can run at all:
  the scripted assistant loads `agent_conversation_start` through `tool_catalog`
  before calling it (a tool that was never loaded answers "Operation is not
  active."), and the card's assertions read the tool from the request after
  that load. One assertion was a race and now waits inside its own window: the
  empty conversation a second "New conversation" press hands back is listed to
  the reader standing in it once its record has been read, which can land just
  after the notice that names it.
- **Known trade-off.** Tree has no conversation search: the column's `?q=` search
  is Classic's. Load more reaches every conversation, a search does not exist in
  the menu.
