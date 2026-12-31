# Page types, containers and motion

Chapter of [Navigation — how it is done](overview.md) (§1–§3).

## 1. Page types

6 **declared** types in surface registry (§4); published by `navigation/screen.ts`, checked by `PhoneNavigationLayer.tsx` for pull-to-refresh (§13). Push/pop direction from `depth`; sibling swap (A→B) from `identityOf`/`keyScope` (same identity = no animation). Route types built (step 3); Overlay & state-driven Nested details in steps 6/8.

|type|meaning|motion|Back|
|---|---|---|---|
|Root|section home (Channels, Projects, Knowledge, Admin, Search)|none|none; menu|
|Detail|one parent|push/pop|parent|
|Nested detail|push from Detail (info→members→add; folder→doc)|push/pop|prev stage|
|Tab host|Detail swapping sections in place|none (pill)|leaves host|
|Flow|full-screen form/wizard (screen on phone, panel on split)|push/pop or open/close|closes flow|
|Overlay|modal, sheet, popover, card|open/close|closes overlay|

- Tabs never push history.
- Forwarding route: `type: 'redirect'` (totality gate + tab bar active frame; never classifies/animates/owns Back).

### Tab hosts — **built** (step 7)

Hook: `admin/src/navigation/useTabParam.ts` — `const [tab, selectTab] = useTabParam('tab', CHANNEL_TABS, 'messages')`.
- Validates param (unknown/absent→`fallback`); writes `setSearchParams(…, { replace: true })` (linkable, refresh-safe, no history entry, Back leaves host). Preserves other params + `state`; selecting `fallback` deletes param.
- Details uses `section` beside conversation `tab`; People is route `/info/members` (Add people pushes over it; switching replaces entry like a tab).
- Remembered prefs pass stored value as `fallback` (read once/mount; URL wins; write beside `selectTab`): `knowledgeViewMode` cookie, apps `localStorage` filter, agents session ledger scope.
- Data-driven strips pass live ids (closed target snaps to first, e.g. `AgentScreenViewer`).
- `{ clears: [...] }` drops tab-owned params in same replace.
- Named params avoid `tab` collision; `role="radiogroup"` filters use `useTabParam` (`filter`, `scope`, `source`, `status`). Agent page uses `tab` (`agentTab` removed; quick-view sheet = summary + "Open agent page").
- Form-field `useState` exceptions (6, commented; `admin/test/tab-param.test.ts` allowlist shrinks only): `AppConnectDialog`, `AppSecretDialog`, in-thread approval Approve/Reject (N/feed), create-team dialog, member-invite dialog, org appearance Light/Dark.

|host|param|values|
|---|---|---|
|conversation (`useChannelTab`)|`tab`|`messages`·`files`·`agent`·`to-dos`·`triggers`·`automations`·`agents` (as offered)|
|`AgentStorePage`|`view`|`browse`·`yours`|
|`AgentListingPage`|`tab`|`about`·`inside`·`checks`·`versions`·`manage` (auth)|
|`AppDetailPage`|`tab`|`about`·`connect`·`accounts` (connected)·`agents`·`manage` (org admin)|
|`ComputerPage`|`tab`|`overview`·`agents`·`people`·`sessions`·`activity`|
|`ComputersHome` (Admin/Your computers)|`tab`|`install`·`cli` (if published)·`computers`; `InstallTerminal` `system`: `homebrew`·`apt`·`dnf`|
|`AutomationsPage`|`tab`|`triggers`·`batch-jobs`·`workflows` (clears search/filters/selection/page)|
|`SecurityPage` (`/admin/security`, `/settings/security`)|`tab`|`keys` (def)·`programs`·`devices`, Admin +`sso`·`audit` (org admin); drops audit filters/page & Access keys `status`|
|`AuditLogPage`|`outcome`|`all`·`success`·`denied`·`error` (drops page); state params: `actor`,`action`,`from`,`to`,`team`,`project`|
|`OrganizationPage`|`tab`|`profile`·`appearance`|
|`TeamPage`|`tab`|`general`·`overrides`|
|People (`MembersRosterPanel`, `LocalPeopleRoster`)|`tab`,`status`|`tab`: `active`·`pending`·`deactivated`·`automatic`, +`organisation` (org admin); `status`: `active`·`pending`·`deactivated` (clears page+`status`); AI models/Company connections/Access keys have none|
|`SecretsPanel`|`status`|`active`·`revoked`|
|`ConnectionsPage`|`tab`|`mail`·`chat`·`tickets`·`browsers`·`ai`·`apps` (OAuth return picks provider post-notice)|
|`AgentPage`|`tab`|`about`·`instructions`·`access`·`schedule`·`activity`·`settings` (built-in omits `schedule`,`activity`)|
|`NewAgentFlow`|`mode`|`create`·`configure`|
|`AppsPage`|`tier`|`integrations`·`all` (clears `filter`)|
|`AppsCatalogue`|`filter`|`all`·`installed` (def: device last)|
|`AgentsList`|`scope`|`mine`·`shared`·`built-in` (def: session ledger)|
|`ToolsPage`|`source`|`all`·`builtin`·`custom`·`mcp-remote`·`interactive-session`|
|`LocalUsageSection`|`by`,`period`|`team`·`agent`·`person`; `week`·`month`·`year` (def: `team`,`month`)|
|`TelemetrySections`|`by`,`connectorBy`|`model`·`provider`·`channel`·`run`; `type`·`agent`·`channel`·`connector`·`operation`|
|`useTriggersPageState`|`status`|`all`·`active`·`paused`·`error`|
|`SearchPage`|`mode`|`text`·`semantic` (def: device last)|
|`KnowledgeWorkspace`|`view`|`full`·`column`·`tree` (def: `knowledgeViewMode` cookie)|
|`AgentScreenViewer`|`browserTab`|open cloud-browser tab ids|
|`ProjectView`|`board`|project board ids (def: default board)|
|`ProjectSettingsPage`|`section`|`general`·`people`·`boards`·`fields`·`computers` (sources in board settings: `tab=sources&source=<id>`)|
|`useDetailsSection`|`section`|`general`·`agents`·`notifications`·`responses`·`automations` (People=`/info/members`)|
|`MembersRosterPanel`|`tab`|`active`·`pending`·`deactivated`·`automatic` (working team)|
|`LocalPeopleRoster` (no IdP)|`tab`|`active`·`deactivated`|
|`ConnectedMailPage`|`filter`|`all`·`unread`|

- **DM vs channel** (`useChannelTab`, `resolveConversationAgent`, exclusive): 1-agent DM → `to-dos`+`triggers` (reuses `/admin/agents/:id`; Triggers stays `?tab=schedule`), header **Open agent page** (`agentPageHeaderActions`, bar/More), add PA via Details › Members. Channel → `automations`+`agents`. [Members](../standards/agent-channel-binding.md) groups people and agents. Offer the agent page and Activity only with Admin access. [Files](../testing/conversation-files.md) opens readable agent folders in Docs. Named conversations can narrow the list with `?tab=files&files-view=thread`. Changing the filter starts a fresh page trail. For a shared web page, native Files starts at `files-cursor` only if `files-scope` matches the selected chat or channel. From a named conversation preserve `/threads/:threadId` before `/tools/:toolId`. Back only pops to a sender whose key matches the previous history entry. Hold `?tab=` until channel, PA, and agent reads land (`GET /api/v1/agents` omits system-managed; global agents need `scope=all` — `useChannelPlaceableAgents` exposes `systemAgentsPending`). Retired `?tab=agent` (2026-11-10): `RETIRED_CHANNEL_TABS` maps to default (no redirect); home-DM note in `BuiltInAgentNote` (About tab).
- **Projects (8 routes):** `/projects/:id` (Overview; Projects+Channels sidebar, §8 origin rule, cold link→Projects list) + `/board`, `/backlog`, `/insights`, `/architecture`, `/docs`, `/dashboards`, `/settings` (incl. computers). Sidebar list from `navigation/project-sections.ts` (no header dropdown). Same-project=`replace`, cross-project=push. All 8 share 1 `tabHost` identity → single `ProjectView` mount.
- **Boards:** `?board=` (`replace`, default deleted) under Board in sidebar (tree expand states persisted). Admin: `/projects/:id/settings?section=boards` (Configure › Board settings… fallback; New board… adds one-shot `&create=board`). Single board: `/projects/:id/boards/:boardId/settings?tab=general|columns|watchers|labels|types` (`parent: 'origin'`, cold link→project Settings). No board directory route/redirects.
- A ticket link to a confirmed archived board redirects to `/projects/:id/boards/:boardId/settings?task=:ticketId`. The read-only dialog owns Back and clears `task` on close, leaving the archive open. Reload keeps the selected ticket.
- **Radio strips:** `TabBar` `radiogroup` / `ChoiceGroup` (card=native radio). Top-bar search overlay mode=device pref.
- **Gate:** `admin/test/tab-param.test.ts` (hook promises, project `replace`/mount, table above, `git ls-files` `<TabBar`+`useState` gate; cites 2-dialog allowlist).

## 2. Stack containers never scroll — **built** (step 1)

- `overflow: clip` (never `hidden`) on `.phone-navigation-viewport`, `.phone-navigation-screen`, shell `main`, column-browser wrapper (`hidden` scrolls off-screen `scrollIntoView()`/`focus()`, shifting compositor transform). Page scroller: `overflow-x: hidden; overflow-y: auto`.
- `fillsViewport: true` (incl. cold-link + settings mirror routes) → `RoutedScreen` adds `.phone-navigation-page--fill` (`display: flex; flex-direction: column; overflow: hidden`, host `min-height: 0`). For `SettingsPanel`, `PageBody` lists, chat, board. `single` only (never inferred from breakpoint). Pull-to-refresh checks inner scroll owners.
- Contextual tab roots: `phoneTabRootHasContextualList` → `.phone-navigation-page--contextual` (clips outer page; sidebar scrolls). iPhone omits page end spacer, gives list bottom clearance. Lists declare `data-phone-root-scroll`.
- Rules: `TabBar` uses `track.scrollLeft` (never `scrollIntoView`); no `scrollIntoView` in layout effects; mount focus uses `focus({ preventScroll: true })`.
- Gate: `admin/test/phone-navigation-transition.test.ts` ("stack containers clip rather than hide"). Repro: `done/2026-09-01-navigation-motion-system/repro.mjs`.

## 3. Motion — **built** (step 2)

- Edge Back: Ionic Core `createGesture` (iOS/Android); framework owns eligibility, thresholds, Back, poses. Per-frame transforms+scrim bypass React state; resting layer keeps identity transform (fixed containing block); final pose held until React commits Back; `single` disables horizontal browser overscroll nav ([review](mobile-navigation-review.md)).
- `admin/src/navigation/motion.ts`:
  - `NAV_MOTION`: 300 ms, `cubic-bezier(0.22, 1, 0.36, 1)`, parallax 0.28, settle floor 120 ms.
  - `OVERLAY_MOTION`: modal 150, popover 120, drawer 250, card 200 ms (step 8 adopts).
  - `runStackTransition({ top, bottom, direction, progress, reducedMotion })`: **only** `.phone-navigation-screen` mover (WAAPI from current transform, scaled to remaining travel, resolves `finished`; push/pop/swipe). Reduced motion = 0 ms same path.
  - `ZOOM_MOTION` + `runExpandTransition({ element, from, reducedMotion })`: tile→screen growth on `split` only (`single` slides). Origin rect in `location.state`, spent via replace **after** landing (immediate spend cancels effect; unspent replays on reload). Width-only uniform scale; reduced motion = 0 ms. `desktop-project-dashboard-tile` polls from click (gone by 260 ms).
- `styles.css`: static poses (`--forward-ready`, `--underlay`, `--current`, …) + `--nav-duration`/`--nav-easing`/`--nav-parallax`/`--nav-shadow`; zero `@keyframes phone-navigation-*`. Pinned by `admin/test/navigation-motion.test.ts` + `admin/test/phone-navigation-transition.test.ts`.
- Harness: `admin/test/support/phone-navigation-viewport-harness.ts` (fake `Element.prototype.animate` on real timers). Blanket `prefers-reduced-motion` CSS handles non-nav CSS; nav reads query in JS.
