# Registry, Back, layout and nested stages

> Chapter of [Navigation](overview.md) §4–§6.

- Automated page actions can ask the Back controller to omit their own assistant rail owner while preserving other active owners (e.g. open dialog closes before route changes).
- Conversation Details keeps originating thread in URL: `/channels/:channelId/threads/:threadId/info` (+ People / Add people suffixes), so cold Back returns to that thread; channel General Details keeps channel route.

## 4. Registry, controller and Back — **built** (steps 3–4)

### 4.1 The surface registry — `admin/src/navigation/surfaces.ts`

- Vocabulary in `navigation/page-types.ts`. Row fields: `pattern`, `type` (§1 + `redirect`), `section`, `depth`, `root`, `identityOf` / `keyScope`, `parentOf(match)` → `{ label, pathname }`, `intent` (§8), plus optional `parent: 'origin'`, `contextualList`, `flowPresentation`, `fillsViewport`.
- Lookups in `navigation/surface-lookup.ts` (`surfaceScreen`, `surfaceSeedChain`, `surfaceParent`, `surfaceRootPath` over `matchSurface`); `phone-navigation.ts` adapts them so stack, ledger, `resolveBack()`, Back button, and native bridge read one table.
- **Total registry (no catch-all):** `admin/test/navigation-surfaces-total.test.ts` and `scripts/lint-navigation-surfaces.mjs` (in `pnpm lint`) assert every route in `router.tsx` resolves to a row or is in `OUTSIDE_STACK_PATHS` (login, external-auth completion, bootstrap, not-found). Every new route requires a row.
- **Contextual list roots:** on `single`, menu is the root page (no duplicate drawer); uses shared sidebar shell (`touch-sidebar`, `.admin-sidebar-scroll`, `data-phone-root-scroll`) so native bar/compose clear it and pull-to-refresh binds it. Outlet roots (e.g. Search) and detail screens keep the shared menu drawer mounted.
- Auto-selecting a first row must gate on `usePhoneLayout()` when detail is a pushed screen (`ChannelsPage`, `StatusesPage`) to avoid push-on-arrival / re-slide on Back.

| Section / route group | Depth | Notes |
| --- | --- | --- |
| `/admin` | 0 | `contextualList` root (list on `single`, opens Agents on `split`) |
| `/admin/{agents,apps,computers,automations,overview,people,teams}`, Org (`organisation`, `models`, `connections`, `keys`, `usage`, `billing`, `security`), Advanced (`tools`, `access-rules`, `pricing`, `telemetry`, `health`, `push`, `debug`) | 1 | Admin pages |
| `/admin/agents/:id`, `apps/:slug`, `apps/integrations/:slug`, `computers/:id`, `computers/sessions`, `automations/triggers/:id`, `automations/batch-jobs/:id`, `teams/:teamId`, `connections/:accountId`, `security/programs/:id`, `security/audit/:entryId`, `advanced/tools/:toolId` | 2 | Flows at 2: `/admin/agents/new` (returns to origin), workflow designer, new batch job. Agent mailbox & computer session = depth 3 |
| `/settings` | 0 | `contextualList` root under `admin` section id (first page: Profile). Personal pages (incl. `/settings/google`, `/settings/apps/:appId`) = depth 1, `parent: 'origin'`. `/settings/status/:id`, `/settings/accounts/:accountId` (`<kind>:<id>`), `/settings/google/:accountId`, `/settings/security/programs/:id` = depth 2. Lights no rail item, never remembered Admin tab |
| `/admin/personal/*` | 1–2 | Reuses personal components/catalog/gates inside Admin sidebar & rail; depth 1 returns to Admin. Links use `usePersonalSettingsPath`. Avatar menu keeps `/settings`; OAuth callbacks keep `/settings` landing URLs |
| `/channels/inbox` | 1 | Parent `/channels`. Depth 2: `all`, `unread`, `direct`, `shared`, `projects/:projectId`, `threads`, `mail/:source/:accountId`, `mail/compose`. Depth 3: `mail/:source/:accountId/threads/:threadId` (`splitInline` on `split`), `mail/:source/:accountId/compose` (origin-parented Flow). Legacy `/mail/...`, `/threads`, `/unread-messages` redirect here |
| `/threads`, `/unread-messages`, `/channels/new` | 1 | Channels details / Flow |
| `/channels/:id/info`, `/info/members` | 2 | Single identity (switching never slides); `/info/members/add` = depth 3 (parent: People) |
| `/comms` | 0 | `contextualList` root (menu on `single`, forwards to `/comms/dashboard` on wider layout). Conversation = `splitInline`, `parent: 'origin'` |
| `/projects/:id` (7 sections) | — | Single `tabHost` identity (no slide between sections) |
| `/projects/:id/boards/:boardId/settings` | 2 | `parent: 'origin'`; cold-link fallback = project Settings (no query allowed, lands on first section) |
| `/alerts` | 1 | Return to the caller. A cold link falls back to Channels so personal alerts work without Admin. |
| `/feedback`, `/news` | 1 | Return to the caller. A cold link falls back to Admin. |

### 4.2 The controller

Single `PhoneNavigationProvider` instance wraps authenticated shell:
- **Ledger (`phone-navigation-ledger.ts`):** records every PUSH/REPLACE/POP. `navigation/history.ts` derives `canGoBack`, `canGoForward`, last path per section for desktop top bar, iPad toolbar, and rail (no separate counters).
- **Back (`navigation/back.ts`):** `resolveBack()` picks topmost local-back owner (overlay, deepest nested stage; owners may set `swipeable: false`), else route parent (pop if ledger predecessor matches, else replace), else none at root. `performBack()`, `PhoneNavigationButton`, edge swipe, `nessie:back-state`, and Android hw Back all call it. `parent: 'origin'` pops real predecessor with label "Back", or replaces to fallback naming it on cold link.
- **`performRouteBack()`:** skips local-back owners; used by surfaces that are themselves Back owners (Conversation Details, route-driven `Sheet` on `split`).
- **History vs Back:** top bar / iPad toolbar walk ledger across sections, consulting registry first so open owners aren't popped beneath. `openFromMenu()` seeds menu root beneath destination with `returnToMenu` in state (`holdMenuRoot` prevents wide Channels default-room redirect replacing it); phone stack seeds menu root beneath selection for swipe reveal.
- **`back({ returnTo, returnToState, fallback })`:** explicit return wins, else pop real previous entry, else replace fallback (used by New agent & workflow designer; never read `history.state.idx`).
- **`redirect(to, { state })` (`navigation/redirect.ts`, `useRedirect()`):** replaces, forwards state, waits for `transition-state.ts` settle, drops if location moved on. Used by auto-selects, session redirects, call/highlight/DeepWater intents, rotation redirects, legacy trigger state forwarding, and dashboard `expandFrom` cleanup (ignored on phone where stack owns motion).
- **`useStackSettled()`:** notifies screen when slide lands.
- **`RedirectRoute` (`navigation/RedirectRoute.tsx`):** sole route-level redirect (replaces, forwards `location.state`). Retired paths (`/agents`, `/apps`, `/tokens`, `/audit`, `/policy`, `/ops`, old `/settings/*`) are deleted → not-found. Bare `<Navigate>` banned in `router.tsx` (`admin/test/navigation-redirect-route.test.ts`).
- **Dim & haptic:** every screen has `[data-phone-navigation-dim]` (`--scrim`, driven by `stackPoses().dim` in `runStackTransition` and edge swipe). Committed swipe fires one `light` haptic (`lib/haptics.ts`); cancelled swipe and Back tap fire none.
- Single Back glyph everywhere: `ScreenHeader` leading lane → `PhoneNavigationButton`.

## 5. Layout — **built** (step 5)

- `navigation/layout.ts` `deriveNavigationLayout()` → `'single' | 'split'` (`useNavigationLayout()`, frame `data-navigation`). Native shells decide by named form factor, never width alone. `usePhoneLayout()` is an alias for `navigation === 'single'`. No page reads breakpoints for container choice (`admin/test/navigation-layout.test.ts`).
- **`single`:** phones, narrow web, narrow iPad Split View — single stack over content region (roots included).
- **`split`:** tablet, desktop, large-phone landscape — pinned list column beside detail stack (`PhoneNavigationViewport layout="split"`). Stack floor is depth 1 (root → detail swaps in place; detail → nested pushes inside column). Rows with `splitInline: true` classify as parent screen (no push/animate). Edge swipe disabled on `split`.
- **Native iPad width rule:** uses available width ≥600 px, never height (so wrapper keyboard shrinking never switches nav trees/recreates composer). Shared by `useTabletShell` and `useNavigationLayout`. Test: `test:e2e:overlay-layer`.
- **Optional column fit (`useOptionalColumnFit`):** measures allocation for agent DM conversations & Clients Inbox (`components/features/comms/inbox-columns.ts`).
  - Queue/reader/context share row only when minimums fit; else single col w/ route Back. `ColumnEdgeResizer` drag-resizes & persists (clamped to reader min; re-measured on rotation). Cold Back keeps linkable Inbox filters; warm pops ledger predecessor.
- **Native iPad Channels Inbox (`PadColumns` / `PadSecondaryContainer`):** 3-column (`sidebar | mail list | reader`) when secondary region ≥620 pt. 12 pt splitter clamps list to `280pt...min(460pt, secondaryWidth - 320pt)`, persisted in `UserDefaults` (`nessie.pad.mailListWidth`); rotation across 620 pt preserves selection.

## 6. Nested stages — **built** (step 6)

```tsx
<NestedStage id="document" label="Back to folder" active={open} onBack={close} priority={12}>…</NestedStage>
```

- On `single`, pushes layer `stage:<id>` one depth above current (`pushPhoneNavigationStage` / `popPhoneNavigationStage`), animated via `runStackTransition`, retained inert under pushed routes, registers local-back `stage:<id>`, swipeable by default. Same-route re-renders call `refreshPhoneNavigationRoute` without touching stages.
- Content portals into layer container (context/state preserved); keep mounted and toggle `active` (unmount skips motion). Ownership is per instance: only pushing instance may pop (prevents duplicate-id unmount closing underlying stage).
- Back belongs to visible layer: staged Knowledge pane sends action via `ScreenBarLayer` (native bar on phones; pane header on web/`split`). Without stack host (e.g. `split` or test), renders inline (host presence decides, never breakpoint).
- Gates: `admin/test/nested-stage-viewport.test.ts`, `admin/test/phone-navigation-stack.test.ts`.

| Adopter | Behaviour |
| --- | --- |
| `ColumnBrowserViewport` | On `single`, col 0 is inline; col `k>0` is `stage:column:<k>` at `columnBackPriority(k)` (`stageScope` prefixes multi-browser pages). Columns report `{ label, onBack }` via layout effect; viewport owns single registration (incl. Back-owning col 0). On `split`, multi-column track uses `--nav-duration`/`--nav-easing` |
| `DashboardDetailPage` | `dashboard:add-widget`, `dashboard:versions` (`NestedStage` full screen on phone, fixed side panel on `split`) |
| `KnowledgeWorkspace` | No own Back. On `single`, `/knowledge-base` renders Finder root; child routes own col 0 (pathname decides split). Stages: `knowledge:document` (12), `knowledge:editor` (14, `swipeable={false}` — no dirty signal). History is `Dialog` (`knowledge:folder` retired; `animate-kb-view-slide` pinned out by `phone-navigation-transition.test.ts`). Folder-child Back restores folder; page-child returns to parent page (`knowledge-local-back.test.ts`) |
| Knowledge Agents | Root **Agents** row → `/knowledge-base/agents` → `/knowledge-base/agents/:agentId` → space browser (preserves ancestry across cold links, prewarm, tree, columns). Retained route instances suspend local Back owners when covered. On `split`, agent home is `splitInline` (`desktop-knowledge-agent-tree`) |
| `AgentDetailPage` | No local Back (`/admin/agents/:id` depth-2 parent is Agents); wider layouts render title Back button |
| Installed Admin presenter | Keeps in-page Back to space / Back to Advanced. Android calls shared resolver while visible; UIKit fires post-pop → Admin bridge calls `performRouteBack` so parent recovers commands |
| `WorkspaceDrawer` | Editor-owned conversation (first adopter: `/projects/:projectId/dashboards/:dashboardId/designer`). Full screen on `single`, resizable right col when ≥480 px content + 320 px drawer fit, else right `Sheet`. Owns no second history; reuses `ChannelWorkspace` + persisted draft |

### Same-depth origin screens

- Opening an origin-owned route from a same-depth screen retains predecessor rather than replacing as sibling; return selects retained layer (preserving component state/draft, unique React keys) and keeps outgoing screen for reverse transition.
- Covered by stack regression, connected-mail Back/Forward journey, and phone step of `test:e2e:comms`.
