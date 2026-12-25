# Deep links, cold starts and screen headers

Chapter of [Navigation — how it is done](overview.md). §8–§9.

## 8. Deep links and cold starts — **built** (step 13)

- `nessie_link` builds canonical URLs from lookup IDs/names; shared paths & inverse `parseEntityPath` live in `packages/schemas/src/entity-ref.ts` (exhaustive `KINDS`); message links reuse `buildChannelMessagePath`. Readers still enforce access.
- **Cold start seeding:** `surfaceSeedChain` seeds `parentOf` chain to root (`parent: 'origin'` uses declared fallback else root; `split` seeds strictly shallower only) as render-only inert layers. Never enters ledger (Back = `replace`; arrival refreshes real page). Phone root shows section list; else `navigation/SeededRoute.tsx` (`useRoutes` over shell children, own location).
- Cross-section push seeds origin instead of chain (Back label `"Back"`). Within-section origin screens retain predecessor (incl. same-depth reader → compose) for reverse slide.
- Desktop pending path: Tauri init script stores clicked notification route before dispatch; root redirect replays once (`consumeDesktopPendingPath`).
- Tests: `admin/test/cold-start-seeding.test.ts`, `admin/test/phone-navigation-stack.test.ts`, `admin/test/navigation-layout.test.ts`.

**Intent params (`page-types.ts` `SurfaceIntent`):**
- Unauth entry screens: outside-stack, declared in `OUTSIDE_STACK_INTENTS`. Login `sso_intent` & `launch` share capture/strip owner ([enterprise sign-in](../testing/enterprise-sso-ui.md)).
- Clients Contacts: `importId` = retained state (import ref only, fresh-auth read + explicit Resume required; account/org switch clears ref/dialog); `list` = retained; `add` = consumed once (opens Add contacts).
- **`consume` & `hash`:** one-shot search (`messageId`, `incomingCall`, `acceptCall`, `spaceId`, `pageId`, `connect`, `create`, `scopeProjectId`, `uoa_billing`, pairing `code`, OAuth `connected`/`error`/`provider`, Customer records `provider`) and fragment (`#trigger-<id>`, `#confirmationToken=`).
  - Read ONLY via `navigation/intent.ts`: `useConsumedIntent(name)`, `useConsumedIntents(names)`, `useConsumedHashIntent(name, parse)`. Captures + strips via **one** replacing `useRedirect` (§4, waits for slide); multiple hooks share one strip. `serial` triggers once per arrival (even duplicate value). Above-screen consumers pass `enabled`. Self-minted confirmation tokens stay in state only.
  - Tab-picking intents (e.g. `pages/settings/connections/useConnectionLanding.ts`) call `useTabParam` only post-strip, never same commit.
- **`state`:** persistent URL params (`tab`, `view`, `filter`, `scope`, `status`, `search`, `query`, `mode`, `tier`, Automations `agent`/`project`, `parentId`, `executorId`, `accessChange`, `promotion`, `research`, `task`, …) via `useTabParam` / `useSearchParams` (`replace`). `?research=<runId>` opens `ResearchBriefHost` (seed question in router state). `?task=` re-reads entitled ticket in project host, picks current board, opens detail dialog (close keeps board; old card carries no board authority).
- No `consume`/`state` name collision on a row (Knowledge product view = `/knowledge-base/views/:productView`).
- Presence reads route only (`/knowledge-base/spaces/:id`), plus `?tab=` (`/admin/automations` bare or `?tab=triggers` = `triggers` surface).
- Task docs keep owning surface: project task → `/projects/:projectId/docs?spaceId=&pageId=` (Back → board); projectless → Knowledge global route.
- Gate `admin/test/navigation-intent.test.ts`: declared names, hook-only reads, forbids `history.replaceState`/`pushState` & `setSearchParams({})` in `admin/src`, pins capture/strip/state/serial.

## 9. Screen headers — **built** (step 9)

One header: `admin/src/components/shared/ScreenHeader.tsx` (incl. local T3 sessions: title, Back, Terminal/Branches/workspace; native bar renders actions when shell owns header).
- Composes `ResponsivePageHeader` (measured partition, More overflow, popovers; adds `below`, `heading`, `titleId`). Adds leading lane, heading contract, `leading`/`subtitleContent`/`tabs` slots, publication. Panels (Knowledge panes, workflow toolbar) use `role="panel"` + `h2` unless owning route heading.
- Leading lane: `single` = `PhoneNavigationButton` (Back → open owner → parent → root menu, §4). Wide shows Back only w/ `onBack` + registry parent. Dynamic-origin flows (`returnTo`, New agent) declare `flowOwnsBack` on both layouts. Standalone doc window hides section/route nav (nested editor still publishes Back).
- Exactly one `h1` = required `title` (settle focus + live announcement, §12). Hero → `leading`/`subtitleContent`; tabs → `tabs` (`TabBar`). Always rendered (loading/empty/not-found/refused inside body; `OwnerGate` wraps body on Audit Log, Access rules, Usage and limits).
- Publishes title to `navigation/screen.ts` keyed by layer pathname; `applyScreen` sets `document.title` (`<title> · Nessie` or `Nessie`) + `nessie:screen` (§10).
- Body uses content kit (`PageBody`/`Section`, `RowList`, `QueryState`, `PaginationFooter`, `DataTable`, `FormField`/`FormControls`/`FormActions`); body never paints page header or second `h1` (card `<header>` ok); skeletons keep markup.
- Gate `admin/test/screen-header.test.ts`: SSR shape, `document.title`, 6 message fields, forbids `AdminPageHeader`/`MobileSectionHeader` and `<header>` under `admin/src/pages/**`.

### One descriptor on web and native phones — **built**

`useScreenBar` declares bar. Screen role owns `h1`, title pub, document name; `role="panel"` uses `h2` (owning column may declare `ownsScreen`). Native iOS/Android `single`: `useNativeScreenBar()` hides web bar (`h1` stays `sr-only`); plain subtitle travels, rich `subtitleContent`/tabs/title inputs/custom controls stay in page. `split`: web column headers + reserved native shell top row. Root team leading replaces title lane w/ Recents, Alerts, account (Focus on Channels menu only); web registry icons, native Material mapping; callbacks mapped once. Contract: [native shell](native-shell.md) §10, [`packages/screen-bar/schema/screen-bar.json`](../../packages/screen-bar/schema/screen-bar.json).

### Help and chat

`ScreenHeader` owns the sole trailing assistant action. Rails contribute `onOpen` via `HelpRailLayout` (no body/tab-row Help buttons). Enabled site agent shows `Chat` or `Help and chat` (overflows to More; callback sent to native bar). Inbox & connected mail share header on desktop and phone.

### Ordinary visible Back controls

Wide & phone Back dispatch resolved Back (browser predecessor else registry fallback) w/ destination label; explicit local flow/panel owners keep supplied action/label (usable outside shell if no resolver). Connected mail compose: origin parent + account fallback (phone reply → thread → chat origin; cold link → account keeping filter/page-size; phone splits list/thread, `split` keeps both). Doc receipts: `/knowledge-base/spaces/<spaceId>?pageId=<pageId>`. Legacy `/knowledge-base/pages/<pageId>` replaces outside shell w/ `?pageId=` (resolves moved home). Root directory clears prior selection except page-only intent.

### Documents and folder paths

Canonical paths (stable IDs): `/knowledge-base/spaces/:spaceId/items/:ancestorId/.../:pageId`, `/projects/:projectId/docs/spaces/:spaceId/items/...`, `/knowledge-base/agents/:agentId/items/...`. Shared Finder restores leaf & resolves live ancestors from entitled listing; keeps screen identity (nested stages own motion/Back). Legacy `?pageId=&spaceId=` and `?folder=` upgrade to canonical path; in-pane ancestor exit replaces entry (Back post-close never reopens doc). Phones keep Finder stage order inside same space/agent/project; switching releases as sibling route. Legacy page intents resolve ancestors pre-render; seeded directory pages stay inert. Intent `pending` holds canonical replace until deferred strip commits; missing item from fresh list re-reads once; refused read shows query error.

### Mention alert arrivals

Bell & Alerts navigate synchronously to canonical reply-root + `?messageId=`. Feed loads older pages until found, expands date group, drops bottom pin, scrolls in, shows 5s accent bg + leading rule (incl. reduced motion). Repeat click restarts; channel feed won't highlight behind open reply panel; reopening cancels close timer. Agent-card alerts record posting agent (legacy missing actor resolved at read; names never copied). Human names use org-person lookup (UOA live directory in SSO; local names unbound). Missing/deleted target shows unavailable notice; failed page read asks reopen. E2E: `pnpm --filter @nessie/admin test:e2e:conversation-ui --mentions-only`.
