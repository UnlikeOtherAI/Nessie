# The native shell contract

> [Navigation](overview.md) §10. Current native iOS/Android screens: [native-stack.md](native-stack.md).

This contract serves the desktop app (`desktop/`, hosted admin window: dictation, Kelpie, palette, links, consent). The iOS and Android apps have no web page and no JavaScript Admin host: screens, history, session and Admin/Settings pages are native. The mobile WebView shell bridges and `admin/src/pages/admin/native-admin/` are removed. Below, *the shell* is the desktop app, or historical behaviour of retired pre-native phone installs.

## 10. Native shell contract

### Local English dictation

- Desktop advertises `__nessieLocalDictation` (status/download/enable/transcribe bridge for composer & AI Models).
- Phones call their recognizers directly from SwiftUI/Compose (no web page or JavaScript bridge).
- Desktop exposes opt-in loopback API; phones expose no listener. See [local-dictation.md](../testing/local-dictation.md).

### File export

- Trigger: `nessie:file-export` when `__nessieNativeShell.fileExport` is true. Browsers use download anchor; older shells show update/browser error (never fake blob download).
- Framing: opaque `id`, filename, MIME, byte count → sequential base64 chunks (≤256 KiB encoded) → finish; each step waits `nessie:native-file-export-result` (matching `id` + step).
- Bounds: 1 active transfer, ≤64 MiB decoded, 60 s idle expiry. Invalid filename/MIME/size/seq/chunk fail before OS UI. No URL/bearer token crosses bridge (fetch follows signed redirects, strips auth cross-origin).
- Sink: private cache staging file. Android folder picker streams new file (no broad storage perm; cancel = fail; re-checks request currentness post-picker). iOS share sheet / Save to Files (return ≠ saved proof).
- Lifecycle: team retire/sign-out/new doc/closed Admin screen aborts & sends cancel; OS-handed save/share stays user-owned. Staging deleted on done/cancel/fail/idle expiry (killed app retains until OS eviction). Handler: `mobile/src/lib/native-file-export.ts`.
- Gate: Turbo `test:file-download` + native compile on module dep changes.

### Navigation and native chrome

Legacy iPhone `nativeStack: 1`: [native-stack.md](native-stack.md#older-phones).

| Flag / form factor | Contract |
| --- | --- |
| `navigation: tabs` | Phone: iPhone 4 + **More**; Android 4 + **More** if >6 (work members reach Finance & Dev). Menu rows ≥44 CSS px. Open More suspends creation bridge |
| `navigation: sidebar` | Tablet: no native tabs/FAB. Reserves toolbar + safe area around persistent WebView. Resize/keyboard keep sidebar; <600 px = single-stack beside rail. Android `formFactor: tablet` (short edge ≥600 dp); iPad `ipad` |
| `tabletToolbar: true` | Keeps native tablet toolbar (team, history, search, alerts, Focus, account). Admin owns `SidebarRail`/creation menu, hides dup triggers & web top bar; account menu uses hidden top-right anchor. Absent: web toolbar |
| `teamPicker: 1` | SwiftUI / Android modal sheet (Android Back & drag-down dismiss if idle). Doc epoch + admin-origin updates; resolves vs live directory, retires on team end. Absent: popover at button left edge |
| iPad / Android tablet / iPhone Duo | iPad: floating chrome, no dest tab strip. Android tablet: native screen-bar band + `shell` descriptor at all widths. iPhone Duo: side rail on both displays (all team dests, same callbacks/selection, clear of rail/camera/status, bottom safe area only, keeps WebView on posture change) |
| Legacy (no `navigation` cap) | Existing layout unchanged |

- **Finance:** fixed-tab wrappers open Finance from Clients menu (screen msg sends accepted Clients section, preserves path/title/Back); Finance-capable wrappers get actual section. Default browser/desktop order puts Finance after Clients. Fixed-tab overflow excludes 4 tabs + Clients-owned Finance by identity; browser uses ordered list. Unsupported Finance list column retires prior creation controls. See [native-finance-addresses](native-stack.md#native-finance-addresses).
- **Phone haptics:** `light` (swipe/sheet-swipe commit), `selection` (tab change, not re-tap), `warning` (incoming call ring); nothing else.
- **`nessie:screen`** (`NativePhoneNavigationBridge`, beside `nessie:route` & `nessie:back-state`):
  `{ type: 'nessie:screen', path, title, section: 'channels'|'comms'|'projects'|'knowledge'|'admin'|'search', screenType: 'root'|'detail'|'nested'|'tabHost'|'flow', depth, hasBack }`.
  From registry §4.1, Back resolver §4, header title §9 (`screenType` avoids `type` clash). Posted on settled change only. Shell caches last-known section (cold start + search close). Drives selected tab & Back; `nessie:back-state { hasBackDepth }` ignored after first `nessie:screen`.
- **Screen bar (`@nessie/screen-bar`):** single unversioned shape (`packages/screen-bar/schema/screen-bar.json`: types, icons, Material glyphs, strict parsers, fixtures).
  `{ type: 'nessie:screen-bar', layerKey: string|null, bar: { title, subtitle, leading: 'back'|'team'|null, items }|null }` (`items`: `button|link|menu|toggle|account|focus`).
  - Native draws bar on `single` (constant height past auth); `split` keeps web column `ScreenHeader` + native `shell` row; desktop keeps web header.
  - `layerKey`: `section:depth:key`; publishers stack per layer. `shell` never becomes current screen. `{ layerKey: null, bar: null }` retires screen; `{ layerKey: 'shell', bar: null }` retires tablet row on rotation.
  - Data-only descriptor; native calls `__nessieScreenBarAction(layerKey, id, itemId?)` / `__nessieScreenBarBack(layerKey)`. Unknown/removed/disabled no-op. Back = header action (gestures/hw Back use shared resolver). Web alone submits/navigates/changes Focus/opens canonical menus.
  - Team leading owns title lane (web keeps accessible heading). Roots carry Recents + Alerts; account/Focus on Channels menu only; tablet `shell` adds history/search/help.
  - Phone slot allocation uses width + leading kind, reserves More on overflow, pins account/Focus. Primary/collapse/priority choose fit (retained + More keep declaration order; text primary = 2 slots, may overflow).
  - Native buttons open React page-header menu below native band, right-aligned to WebView (no native action sheets for header menus/iPhone More). More sends overflow IDs only; web resolves live entries, toggles repeat tap closed, rejects retired sources.
  - Shares transient lane w/ account/team menus; closes on nav/rotation/other action. Android hw Back dismisses open menu before nav (incl. root & tablets).
  - Account/team avatars & presence come from `nessie:account`/`nessie:team` (iOS team sheet shares web directory/invite actions). Custom theme: bounded canonical PNG data URI.
  - UOA overrides: versioned public URL (`v` param) + revision revalidation. Web Teams menu shares org wordmark. Authed pics travel as PNG thumbnails (SVGs decoded as images, uploaded colours kept); public team imgs keep provider URL. No blob URLs; no reused prior conversion.
- **`nessie:screen-transition { from, to, direction, durationMs }`:** from `PhoneNavigationViewport` `startTransition` layout effect on `single` only (ahead of bridge passive effect). Incoming descriptor fills in place without restarting anim. Swipe-committed pop posts its own settle with remaining duration; cancelled swipe posts none.
- **Single publisher:** `ScreenHeader` (`screen-header.test.ts`). `single` hides visible row, keeps accessible heading; `subtitleContent`/custom controls/tabs stay in page. Phone browsers render root team/items via `ScreenHeader`.
- **`nessie:list-column { left, right, section }`:** `ResizableSidebar` via `useNativeListColumnBridge` (`admin/src/layouts/admin-shell/native-list-column.ts`) on mount/`ResizeObserver`/resize; `section: null` retires on unmount or ref-counted `modal`/`blocking` overlay count > 0 (`admin/src/navigation/full-bleed-layers.ts`).
- **Creation control.** `mobile/src/components/NativeCreationMenu.tsx` opens Message and lists Project, Website, Channel, Agent and Ticket above it. Website opens `/compose/website` in personal documents. Current apps use `CoreShell` and `mobile/src/core/navigation/chrome.ts`. Legacy phones use `__nessieCreateFromPhoneMenu` (`NativeCreationBridge`). In `nessie:creation-options { ticket, website, suspended }`, offer Ticket when Projects is enabled and `GET /api/v1/tasks/projects` includes an active project the viewer can write to. Read-only projects can still appear as shortcuts. Suspend the control during `modal` and `blocking` overlays. See `--nessie-native-creation-clearance` and `--nessie-native-list-column-clearance` in `admin/src/styles.css`.
- **Alerts:** desktop bar, phone root, tablet `shell`, More, account menu → `/alerts` (dimmed in Focus).
- **`nessie:attention { badges }`:** keyed by registry sections (`{ channels, knowledge, projects }`; absent = 0; `total` stays local).
- **Android display/Back:** Predictive Back off in `mobile/app.json` (Android 14/SDK 55/RN 0.83 bypassed `BackHandler`). `modules/nessie-immersive` full screen; `use-native-shell-display.ts` re-applies on config change & foreground (not in Nessie Family, which keeps the clock and navigation bar). Older dock sets `--nessie-native-bottom-overlay` (0 when hidden/keyboard up); under `.admin-frame.has-native-android-shell`, `main` `padding-bottom: 0` (composer + `PageBody` spend var) & omit `env(safe-area-inset-bottom)`. Gate: `pnpm --filter @nessie/admin test:e2e:android-dock`.
- **Keyboard & iPad floor:** `mobile/src/lib/keyboard-overlap.ts` checks full window-relative rect (ignores floating/undocked iPad keyboards, Split View, Stage Manager; `keyboard-overlap.test.ts`). Older iPad sets `has-native-ipad-shell` (zeroes `.admin-shell > main` home-indicator padding; composer + `PageBody` spend `--nessie-native-home-clearance`).
- **Appearance & `theme`/`bg`:** activity socket pushes personal theme/Focus & refreshes team/org catalogue (re-read on reconnect/foreground).
  - `NativeChromeThemeBridge` (`admin/src/bridges/`) renders non-transitioning probes `.native-chrome-palette`/`.native-content-palette` under `.admin-frame` (outside 300 ms block; `admin/test/native-chrome-theme.test.ts`). Posts atomic `theme` (`chromeSource: 'page'`, `background`/chrome/list/chat) + legacy `bg` on mount (`useLayoutEffect`), `data-theme`, `data-device-appearance`, layout, org palette, Focus; native animates on 300 ms curve.
  - `listSurface`/`listText`/`listTextMuted` read from `.admin-sidebar-nav` when mounted (`nessie:native-list-surface` triggers late re-read; else keep last/chrome palette). `readNativeBackdrop`: iPhone `--main`, iPad `--rail`.
  - Tauri desktop: `publishDesktopChrome` (`admin/src/lib/desktop-chrome.ts`) → `desktop_set_chrome` (`desktop/src-tauri/src/shell.rs`), `backgroundColor` `#0b172a`, sets `NSAppearance`.
  - `window.__nessieChromeThemePublisher` stops injected script; reposts after `REPOST_AFTER_LEGACY_SETTLE_MS` (700 ms vs 600 ms). Unmount posts doc palette once without `chromeSource` (skipped if remounted). Test: `admin/test/native-chrome-theme-bridge.test.ts`.
  - Current apps: `mobile/src/core/theme/service.ts` + `theme-resolution.ts`; sync `node scripts/native-theme-palettes.mjs` (`pnpm lint:native-palettes`).
- **`nessie:haptic { haptic }`:** `admin/src/lib/haptics.ts` (`light|medium|heavy|selection|success|warning|error`); legacy bridge, else Vibration API (`warning`/`error`); current apps call OS.
- **App icon switching (iOS):** Your settings → Appearance switches the alternate icon natively via `mobile/modules/nessie-app-icon`. `AppIconLight` via `mobile/plugins/with-light-app-icon.js`; source `assets/logo/generate.py`.
- **Hosted auth URL ack:** `nessie:connector-authorization { authorizationUrl, requestId? }` (cred-free HTTPS, awaits `Linking.openURL`). With `requestId`, emits `nessie:native-connector-authorization-result` `{ requestId, outcome: 'opened'|'failed' }` (`opened` ≠ payment done). Cap `connectorAuthorizationAcknowledgement: true` (billing fails visibly on error/timeout/missing cap; connectors omit `requestId`).
- **App Store:** `platform: 'ios'` → `isAppStoreApp() === true` (hides all purchase controls; Android keeps). See [customer-billing.md](../standards/customer-billing.md#app-store-apps-sell-nothing).
- **Tabs & Clients compat:** `window.__nessieSelectTab` runs `nativeTabRoot` (`admin/src/navigation/native-tab-roots.ts`), mapping legacy `/settings` tap → `/admin` (route untouched). Missing `comms` in `screenSections` projects to last recognized section (real path/type/depth/title/Back; badge 0 until published).
  - Default iPhone work order: Channels, Clients, Finance, Projects + **More** (Dev, Docs, Admin, Search). Browser (`MobileTabBar`) shows all 8 if labels fit, else 4 + More via `TabNavigationMenu` (dismiss keeps section; nav/resize closes). Tests: [project-shortcuts.md](../testing/project-shortcuts.md), `test:e2e:mobile-tabs`.
- **Language:** `nessie:account.language` ∈ `en-GB|en-US|cs|de|fr|it|es` (default `en-GB`, invalid ignored, AsyncStorage). Desktop uses `nessie.language`. Catalogues: `mobile/src/i18n/locales/<locale>/native.json`, `desktop/src-tauri/locales/<locale>/native.json` (CI checks keys).

## Native shell localization

### Personal section order

- `navigationTabs: true` accepts `nessie:navigation-tabs` (`{ id, path, title }[]`), 2 closed lists:
  - Work (+ project UUID shortcuts): requires `channels`.
  - Family: requires `family-home`; ids `family-home|family-chat|family-lists|family-calendar|family-notes|family-helpers|family-safe|family-parents|family-me` (`home` → `/family`, others `/family/<suffix>`; `safe`/`parents` optional for non-parents).
- Reject mixed/dup/unknown ids or mismatched paths. Native icons, msg titles; fallback `family-home`/`channels`; key survives reorder; project detail selects shortcut; sign-out clears. iPhone: 4 + More; Android: 4 + More if >6; tablet: web rail. `nessie:screen` uses same lists filtered by `screenSections`. See [appearance-navigation.md](../testing/appearance-navigation.md).
- Family routes: older phones advertise `nativeFamily` (`admin/src/navigation/native-family-routes.ts`); current apps draw all (`packages/screen-bar/src/family.ts`, `FamilyRoute.swift`, `FamilyRoute.kt`). Gate: [family-native.md](../testing/focused-gates/family-native.md).
- Nessie Family chrome: its own native tab bar and side column (`FamilyChrome.swift`, `FamilyChrome.kt`), fed by `mobile/src/core/navigation/family-chrome.ts`, placed and hidden by `FamilyShellChrome.tsx`. Phone: the person's tabs + More (a section, `/family/more`); from 700 points every section in a column, icons alone below 1,000. One stack per section; the bar stays on a section's first screen (also through More) and pushed screens cover it. Fixed order; Help opens the website in the browser.
- Prompts: iOS `mobile/app.json` → `expo.locales` (`mobile/locales/<lang>.json` → `InfoPlist.strings`); desktop macOS mic `desktop/src-tauri/infoplist/<lang>.lproj/InfoPlist.strings`.

### Native sign-in callback

- `nessie://auth/callback` (Nessie), `nessie-family://auth/callback` (Family). `AUTH_CALLBACK_URL` (`mobile/src/app-variant.ts`) → `__nessieNativeShell.authCallbackUrl`; `nativeAuthRedirectUri()` sends `callbackUrl` with `nessie:external-auth` (missing → `nessie://auth/callback`).
- API registers `familyNativeSignInRedirectUrl` (`INTERFACE_NATIVE_APP_SCHEMES`, `@nessie/schemas`). Out-of-session OS callback (Android restart behind Custom Tabs) joins active session. Current apps: `mobile/src/core/sign-in/flow.ts`.
- `__nessieNativeShell.app` (`nessie|family`, default `nessie`); `useTenantHost` reads `nativeInterfaceApp()` (basename `/app`, family manifest, `useSignInBrand`).

### Native links and account consent

- Associated hosts: `app.nessie.works` + `<organisation>.nessie.works` (iOS/Android/macOS); `family.nessie.works/app` (iOS/Android). `/.well-known/` served directly without redirect (apex hosts wildcard).
- Parser: [native-hosted-link.ts](../../packages/schemas/src/native-hosted-link.ts); new section updates parser, `mobile/variants/hosted-links.js`, `app`/`root` association files (`mobile/src/core/app-links.test.ts`). macOS excludes `/browser-window`.
- Team links check `/api/hosts/team`; cross-team uses current session or holds link across UOA re-auth.
- Gmail/MS/Slack consent finishes at API first. Updated iOS gets `nessie://consent/callback` (or family) in auth session; Android/desktop allow **Open Nessie**. Callback holds outcome + expiring one-use correlation only (no creds/route); app opens team-scoped route & re-reads.
- Pre-publish: verify Apple entitlement & Android dist cert (Play app-signing cert for Play) in `assetlinks.json`, JSON without redirect post-deploy, test running/closed/signed-out.

### Root identity controls

- Full team name & account button: `/channels` only. Other roots show icon+chevron (switch + accessible name), page actions, Recents/Alerts (empty history → direct Alerts). Badge >0 on Alerts & overflow (when containing Alerts); hidden at 0. Trigger fits full name, else ≥5 chars + ellipsis, logo+chevron, logo.
- Client config (`/comms/accounts`, `/comms/saved-replies`, `/comms/crm-settings`) publish `admin` section. Button refs for popovers stay web-only.

### Document link sharing

- **Share link:** stable selected-team URL + title (no grant/token/bytes; recipient needs sign-in + access). Browser: Web Share else copy + confirm.
- Pre-core phone `linkShare: true`: `nessie:share-link { id, title, url }` (bounded, cred-free, own-origin) → `nessie:native-link-share-result` (`opened|dismissed|failed`; `opened` ≠ delivered). Else update/browser notice. See [mobile-document-actions.md](../testing/mobile-document-actions.md).

### Links that leave Nessie

- Current phones never load web pages. Own-app URLs route natively (`mobile/src/core/links/classify.ts`); meeting links (Google Meet, Teams, Jitsi — `mobile/src/lib/call-external-url.ts`) open OS; other `http:`/`https:` open system/in-app browser (no app session); other schemes refused.

### Embedded Kelpie browser

- Pinned Kelpie SDK (`OpenNativeKelpie`, `NativeKelpieBridge` → `POST /api/v1/integrations/kelpie/session`; current phones: `mobile/src/core/services/kelpie.ts`).
- **Protocol1** (`packages/schemas/src/kelpie-host.ts`): `__nessieNativeKelpie` + doc nonce; msgs carry protocol, nonce, req UUID, `open|session|retire|reject`. Only `open`/`session` carry ephemeral grant; host requests carry renewal/sign-in/sign-out + session fence only (no refresh token/assurance ref).
- **Desktop:** `desktop_kelpie` (main WebView, configured admin origin, current nonce; re-checked on main thread; top-frame check blocks Windows init-script subframe leaks per [Tauri](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html#method.initialization_script)). Nav retires authority; load publishes new nonce + shell-info. Origin follows resolved App URL (`App("index.html")` alone ≠ custom protocol). SDK pages lack Tauri IPC/globals.
- **Isolation:** verifies bearer owner w/ UOA before per-person profile (distinct cookies/partitions/files/history/prefs; proof/team changes keep data; retire closes provider+runtime, blocks late responses). Mac/Windows implemented (installed verify & iOS presentation pending). Android: Expo module + private same-UID Binder + `:kelpie` process (retire kills process); requires Android 28, 64-bit, `MULTI_PROFILE` (no cap below; min OS unchanged).

### Returning from the embedded Browser

- Apple Close / Android Back retain runtime+tabs; hidden pauses remote cmds; Android private task excluded from Recents. Windows Close hides window + pauses agent work (terminal retire separate). Identity replace/sign-out/doc retire terminate browser.
- `__nessieNativeKelpieLocalBrowser` (nonce-matched): `openLocal` (`/me.auth.uoaSubject`, never Nessie user id, + fence), `authorize` (short-lived UOA grant), `deauthorize` (drops remote authority, keeps local tabs); advertised when implemented; legacy keeps grant-before-open.
- `__nessieNativeKelpiePresentation` (nonce-matched): assistant presentation; post-open `nessie:kelpie-host-request` `connection` carries profile-scoped install UUID + fence (selects authed gateway inventory, grants no authority). Website docs receive no bridge.
