# Verification, the settle, and interruption

Chapter of [Navigation — how it is done](overview.md). §11–§13.

## 11. Verification — the transition suite — **built** (step 2)

`admin/e2e/navigation/` (`DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:navigation`): starts/reuses API `:5454` + admin `:5455`, signs in via owner bootstrap (fresh DB) or `GET /api/auth/dev-login`, seeds org/project/2 channels (`POST /api/v1/messaging/channels`), drives Chromium (`playwright-core`, no `@playwright/test`) at 390×844, 768×1024, 1280×800.

No sleeps: `requestAnimationFrame` freezes `[data-phone-navigation-layer]` animations, seeks `currentTime` 0%/50%/100% (`document.getAnimations()`), checks `getBoundingClientRect()` & `scrollLeft === 0` on `.phone-navigation-viewport` + `.phone-navigation-screen`. One nav per frame (`e2e/screenshots/navigation/<case>/{00-start,01-midway,02-settled}`). Settled (`lib/freeze.mjs` `waitForStackSettled`): layer present, no running animation, no `[data-route-loading]`.

| Case | Viewport | Asserts |
| --- | --- | --- |
| `phone-push` | 390×844 | conv 100%→0, list 0→-28% |
| `phone-back` | 390×844 | conv 0→100%, list -28%→0 |
| `phone-edge-swipe` | 390×844 | x=8→300 commits Back from release offset |
| `phone-tab-switch` | 390×844 | Messages→Files: no anim, same rect |
| `tablet-select` / `desktop-select` | 768×1024 / 1280×800 | split channel swap in place (1 layer, no anim) |
| `tablet-split-push` / `desktop-split-push` | 768×1024 / 1280×800 | Agents→New agent in detail col (100%→0, 0→-28%), sidebar fixed |
| `phone-cold-start` | 390×844 | cold link seeds channel list; Back slides over it |
| `phone-intent-strip` | 390×844 | `#trigger-<id>`/`?messageId=` stripped w/ replace; `?tab=` kept; Back lands stripped |
| `phone-knowledge-navigation` | 390×844 | Knowledge root opens listing (no dup stage); Back & repeat trip clickable |
| `phone-knowledge-agents-directory` | 390×844 | Docs→Agents→agent home + 2 core files; Back unwinds to Docs |
| `desktop-knowledge-agent-tree` | 1280×800 | Tree Docs→agent→My Documents & back, Columns Agents→agent: 1 layer, no anim |
| `desktop-chat-history` | 1280×800 | 50-row window; top sends `before` cursor, prepends rows, keeps first-row offset |

Flags: `--case=`, `--viewport=phone`, `CHROMIUM_PATH`, `NAV_E2E_ADMIN_MODE=preview`, `NAV_E2E_SERVER_LOGS=1`, `NAV_E2E_KEEP_SERVERS=1`. Missing DB or empty selection → `BLOCKED` exit `2` (pass = executed + exit `0`). Local/headless only ([testing standard](../standards/testing.md#verification-scope)); iPhone/iPad manual.

`phone-back` caught `advancePhoneNavigationStack` dropping entries above `currentIndex` on mid-Back re-render; fixed to refresh same-route in place (`admin/test/phone-navigation-stack.test.ts`).

### Gates — **built** (step 15)

Allowlists only shrink.

| Gate | Mechanism | Allowlist |
| --- | --- | --- |
| literal z-index outside `var(--layer-*)`/`OVERLAY_LAYER` | `scripts/lint-layers.mjs` (`pnpm lint:layers` in `pnpm lint`) | `Set` in script |
| `scrollIntoView(` in `useLayoutEffect` | ESLint `no-restricted-syntax` (`eslint.config.js`) | none |
| `autoFocus`/`.focus()` w/o `preventScroll` (`admin/src/pages/**`, `layouts/**`) | ESLint `no-restricted-syntax` | block `ignores:` |
| raw `useNavigate` outside action owner | ESLint `no-restricted-imports` | nav modules + `PhoneNavigationProvider` |
| `overflow: hidden`/`overflow-hidden` on stack container | `admin/test/navigation-gates.test.ts` | none (4 clean) |
| new `phone-navigation-*`/`kb-view-*` `@keyframes` or `transition:` in `.phone-navigation-*` | `admin/test/navigation-gates.test.ts` | test array |
| every `router.tsx` path in surface registry | `scripts/lint-navigation-surfaces.mjs` (`pnpm lint:navigation-surfaces`), `admin/test/navigation-surfaces-total.test.ts` | total (§4.1) |
| `role="dialog"` w/o `Dialog`/`ConfirmDialog`/`Sheet`/`Popover`/`useOverlay(` | `admin/test/navigation-gates.test.ts` | array (`git ls-files`) |
| `animate-pulse` outside `components/primitives/Skeleton.tsx` | `admin/test/skeleton.test.ts` | array (`git ls-files`) |
| facade `useQuery` keyed/gated on id w/o `placeholderData: keepPreviousData` | `admin/test/skeleton.test.ts` | billing only (§12) |
| `/api/` literal in `navigation/prewarm.ts` & `prewarmRowHandlers` spreads | `admin/test/prewarm.test.ts` | wired-row list |

`pnpm lint:navigation-surfaces` also checks composition parser, omitted-module/unsupported-syntax, import-gate fixtures, and browser-prerequisite reporting. Use `useOpenRoute`, `useRedirect`, or declarative links.

## 12. Focus, announcement and scroll — **built** (step 11, the settle)

`navigation/settle.ts` (post-slide only; `admin/test/navigation-settle.test.ts`, `admin/test/a11y-navigation.test.ts`):
- **Push:** blur active element pre-slide; focus landed `h1` (`tabindex=-1` if needed) w/ `preventScroll`. **Pop:** focus retained `h1` only if popped screen held focus. Overlays use `useOverlay` (§7).
- **Live region:** one polite debounced `[data-navigation-announcer]` (`PhoneNavigationProvider`). Changing pathname cancels the pending announcement and clears the previous title, including for an in-place sidebar swap. A slide reads the current layer’s heading once its route or nested placeholder gives way to the page. React can retain the previous page under `display:none` during that wait. Skip its heading for both focus and announcements. Query-only changes stay on the same screen. Overlays announce via dialog semantics only.
- **Slow return:** `admin/test/navigation-interruption.test.ts` holds People behind Suspense after Computers → Sessions. Check that the route status stays empty while People loads and then says People. Repeat with a sidebar selection during loading and check that the abandoned heading never appears.
- **Scroll:** `manual` restoration (`main.tsx`); retained layers keep scroll, fresh push starts at `0`. `useStickToBottom` tracks newest row, fetches cursor page near top, keeps offset on prepend (yields to [chat virtualization](../standards/chat-virtualization.md)); stops w/ Retry on error.
- **`aria-current="page"`:** `sidebarAriaCurrent` (`components/shared/row-a11y.ts`) on rail, `SidebarNav` (+4 sections), `AdminSidebarNav`, `KnowledgeSidebarNav` (+ `KnowledgeSpaceList`), `ProjectsSidebarNav`, PA entry; Knowledge "All dashboards" `NavLink` native.
- **Skip link:** `<SkipToContentLink />` (`navigation/SkipToContentLink.tsx`, `sr-only`→`focus:not-sr-only`, tokens only) → `#admin-shell-main` (`SHELL_MAIN_ID`, `tabIndex={-1}` in both `AdminShellLayout` `<main>`s).
- **`forced-colors`:** `styles.css` `@media (forced-colors: active)` borders/outlines `.tabbar-indicator`, active rail tile, `:focus-visible`, `.admin-card`/`.admin-input` (`Highlight`/`CanvasText`).
- **Keyboard/viewport:** `useAppViewport` (`navigation/app-viewport.ts`, once in `AdminShellLayout`) binds fixed shell & mobile web tab bar to `--app-live-height` + `--app-viewport-top` (unzoomed Visual Viewport; pinch zoom untouched; fallback `100dvh`; composer `enterKeyHint="send"`). Pre-core iOS shell owns keyboard & zeroes `--nessie-native-phone-tabbar-clearance`; inside iOS app hook is no-op (floating iPad keyboard). `useStickToBottom` unpins only on upward scroll. Overlays use `dvh`; `Dialog` caps to visual viewport, scrolls panel, reveals focused control. Tests: `admin/test/app-viewport.test.ts`, `test:e2e:overlay-layer` (simulated; Safari physical manual).
- **Split scroll memory:** `useScrollMemory` on `ColumnBrowserColumn`, `AgentsList`, `SidebarNav` (`sidebar:channel-list`), `KnowledgeSidebarNav` (`sidebar:knowledge-tree`).

## 13. Interruption and visibility — **built** (step 14)

- Transition guard covers 2-frame prepare phase + motion; `whenStackSettled()`/`useStackSettled()` wait until current layer commits w/o `inert`.
- Held edge swipe raises guard; layer change or backgrounding cancels gesture/poses; bound to committed router location key (sibling channel tap cancels swipe).
- Mid-transition tab taps queue (latest wins); committed swipe holds guard until browser Back arrives. Selection reads live ledger post-settle; provider unmount cancels pending taps. `test:e2e:native-swipe-race` (Chromium + WebKit).
- Mid-slide nav settles running slide first. Hidden tab commits at 0ms; hiding mid-slide finishes immediately.
- **Pull-to-refresh:** native shell Root/Detail scrollers w/o `data-message-feed` run `sharedQueryClient.refetchQueries({ type: 'active' })` from `RoutedScreen` (no `useQueryClient()`); `[data-refreshing]` spins until settled. Full refresh: tablet `requestNativeFullRefresh` → `nessie:full-refresh` or Cmd/Ctrl-R (`installReloadShortcut` → `location.reload()`). Excluded on nested/flow/stage/seeded/board/editor/feed (`navigation/pull-to-refresh.ts`).
- Tests: `admin/test/navigation-interruption.test.ts`, `admin/test/pull-to-refresh.test.ts`.
