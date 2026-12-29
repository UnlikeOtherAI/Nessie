# Theming and the design system

**Scope:** Color tokens, theming, primitives, layout/chrome, composers, pagination, help rail (`admin/src/styles.css`, `admin/src/components/`, `packages/sign-in-surface`).
**Gate:** `admin/test/organization-theme-tokens.test.ts` · `admin/test/icon-library.test.ts` · `admin/test/page-header-actions.test.ts` · `pnpm --filter @nessie/admin test:e2e:sidebar-menu-component` · `test:e2e:sidebar-menus` · `pnpm --filter @nessie/admin test:e2e:icon-library` · `pnpm --filter @nessie/admin test:e2e:page-header` · `pnpm --filter @nessie/admin test:e2e:tabbar-full` · `pnpm --filter @nessie/admin test:e2e:collapsible-messages`

See: [UI catalog](../design-system/catalog.md) · [app map](../design-system/app-map.md) · [localization](localization.md) · [custom themes](../custom-themes.md) · [family look](family-shell.md) (a family's screens use their own design system, `packages/family-ui`) · [specialist team diagrams](../testing/specialist-team-diagrams.md) (`TeamDiagram`: authorized graph owns identities/nav; never stores config) · [navigation](../navigation/overview.md) §7.

## Invariants

- **Tokens only:** All color lives in `admin/src/styles.css` (`:root` = Classic/`nebula`; `[data-theme="<id>"]` redeclares all tokens). No raw hex or Tailwind named-color utilities in components — use `var(--x)` / `bg-[var(--x)]`.
- **White sheet scope:** Spreadsheets & Tables scope Daylight locally (white across app themes); page keeps app theme ([spreadsheets](spreadsheets.md), [the sheet](team-tables.md#the-sheet)).
- **Theme persistence:** `ThemeProvider` (`admin/src/providers/`) + `/settings/appearance`; `User.preferences.theme` is authoritative across web/desktop/mobile.
- **First paint:** Cached `nessie.theme.choice`, `nessie.theme.applied`, `nessie.theme.css` never pick first theme. Blocking bootstrap paints [one waiting surface](team-hosts.md#one-waiting-surface) neutral on white; live session + appearance resolve before mount. Only signed-out `nessie.theme.pending-choice` transfers to an account without a choice; old global names never overwrite account/team default ([startup appearance](../testing/startup-appearance.md)).
- **Navigation style:** `NavigationStylePanel` (`Select`: Classic/Tree), `useNavigationStyleSetting`, `User.preferences.navigationStyle` — places agent conversations & Docs hierarchy, presets Docs Finder ([reply-threads.md](reply-threads.md)).
- **Adding a theme:** Add `[data-theme]` (every token) + register id in `ThemeProvider`, `theme-storage.ts`, `UserPreferencesSchema` (`@nessie/schemas`), `SsoThemeSchema`, `UOA_SIGN_IN_THEMES`.
- **Org seed theme:** `/admin/organisation?tab=appearance` is colours-only (`.strict()` 4-field seed: appearance, accent, surface, optional sidebar). `@nessie/schemas` `organization-theme.ts` derives remaining 48 tokens (shared w/ API contrast check, like `secret-precedence.ts`).
- **Org theme runtime:** `ThemeProvider` fills `<style id="nessie-organization-theme">` for `[data-theme="organization"]` (no inline root props). `THEME_TOKENS` pinned by `admin/test/organization-theme-tokens.test.ts` (guards `@property` black default). Tenant state only (never `/login` / `instanceBrand`); default only, never locked (preserves High Contrast).
- **Custom themes:** [Custom themes](../custom-themes.md) — ZIP manifest, safe typography/radii/gutter/motion, bounded static PNG logos; no arbitrary CSS/other assets/layout overrides.
- **Document titles:** Self-hosted Source Serif 4 variable (400) via `--font-family-document-title` in `admin/src/styles.css` (edit + read; body headings keep own style). Uploaded themes may select another built-in family; personal scaling still applies.
- **Outline marks:** 24×24 outline, `1.8` stroke at 16px (1.2px screen line), resting `--tx3`. Identity marks (projects, people, agents, emoji) excluded. Menu groups keep headings + `--sep` dividers.
- **One icon library:** `admin/src/components/primitives/icons` (`<Icon name="…" />`, `registry.ts`, lucide). Sizes: `10`/`14`/`16`/`20`px (no custom draw/px/stroke); shortcut arrow = 6px `badge` (0.875px line). Missing marks use `createLucideIcon`. Brand/provider marks stay outside. Enforced in `components/primitives`, `components/shared`, `layouts/admin-shell` by `admin/test/icon-library.test.ts` (shrink-only list).
- **Sidebar menu contract:** `admin/src/components/shared/sidebar-menu` (`SidebarMenu`) takes model + open controller; callers write no sidebar class names, component owns no copy. Optional `reorder` (movable IDs, callback, translated drag/keyboard announcements; fixed rows/headings locked; Clients mailbox order).
- **Sidebar menu geometry:** Scroll thumb fades after 1.5s idle (even hovered), keeping gutter/scroll memory & geometry. Leaf rows w/ marks place mark in chevron slot; rows w/ marks put chevron last, without marks first. Non-folding "Projects" title. Clients: Dashboard/Channels = destinations; Inbox/Contacts = uppercase folding headers; Contacts `+` opens create dialog.
- **Sidebar collapse & callers:** `SidebarMenuCollapse` (`--menu-collapse`, 180ms, off under `prefers-reduced-motion`, grid `0fr`↔`1fr`, inert+clipped exit from last open snapshot, unclipped at rest; never self-animated). Sibling folds independent (Clients starts Inbox & Contacts open). Lengths = custom vars on `.sidebar-menu` (native overrides vars only).
- **Sidebar menu owners:** `layouts/admin-shell/channels-menu`, `projects-menu`, `admin-menu`, `clients-menu`, `components/features/knowledge/finder/buildDocumentsTreeModel.tsx`; lazy adapters (agent conversations, project sections/boards, project docs via `components/shared/project-documents-menu.ts`). `admin-nav-items.tsx` & `settings-nav-items.tsx` name registry icons. Admin content homes = flat rows (route tabs in header `TabBar`). Measured doc/folder names fill label cell (truncated text never sets next width).
- **Loading (`PageArrival`):** `PageBody`, `SettingsPanel`, and hand-rolled scrollers stay unpainted under `PageArrival` until first reads resolve (`pending` while deciding). Later sections hold replacement height (table skeletons = 56px rows). See [arriving with content](../navigation/content-and-drafts.md#prewarming-and-placeholder-surfaces).
- **Forms & no nesting:** `FormField` + `FormFieldError` (red line below control, `aria-invalid`, `aria-describedby`, explicit required/format/server errors, no browser bubbles). **No nesting:** no card-in-card, table-in-table, bordered-box-in-bordered-box (dividers/spacing only).
- **Pagination contract:** `@nessie/schemas` `PaginationParamsSchema`/`PaginationMetaSchema` (cursor keyset, `limit` ≤ 100, `total` required on admin lists) + `PaginationFooter` (**Page X of Y**, range, 10/25/50/100 **Items per page**). Refactor deviant routes; never fork component modes.
- **Tables:** `ExpandableTable`/`DataTable` require explicit `expandable` (`false` Admin; `true` Projects/Knowledge/Channels — never CSS/URL). `DataTable stackBelowSm` stacks decision-table rows below `sm` (each cell under heading, first cell names row, table rule divider; rules in `styles.css`).
- **Header actions:** `ResponsivePageHeader` emits `.admin-page-action` + role (`styles.css` owns fill; utilities own box). **One `primary` per header** (commit > create; Refresh/close never primary; no `+` in label — use `icon: 'plus'`). Bar vocab: `@nessie/screen-bar` (registered icon web, Material glyph native).
- **Screen bars & resets:** Bars enter via `ScreenHeader` (only `NestedStage` fallback & native split shell beside it). Phone root declares Recent channels, Alerts, Account (+ Focus on Channels only); native split keeps Focus in top row; web Focus = `moon`. Unlayered `:hover`/focus guards use `:not(:disabled)` (beats `opacity-50`). `custom` actions wear `.admin-page-custom-action`. Font-size comes from `.admin-page-action` (`button { font: inherit }` unlayered beats `text-*`). `a` reset sits in `@layer base` (so `underline`, `hover:underline`, `text-[color:var(--lnk)]` apply; nav uses `.sidebar-menu-row`/`.admin-rail-btn`). Screenshots: `e2e/screenshots/page-header/`.
- **Labels/names/resizer:** `components/primitives/FieldLabel.tsx` (title-case 13px; sections use `SectionLabel`/`SettingsGroup`; no uppercase micro-labels). `FilenameLabel` truncates stem preserving extension; `.wf` packages expand to named pages. Agents shares peer header w/ Projects/Spaces. Docs tree divider uses `ColumnEdgeResizer`.
- **Selection strip (`TabBar`):** `components/primitives/TabBar.tsx` (`segmented` sliding pill, `role="tablist"` / `role="radiogroup"`). `ChoiceGroup` delegates inline variant (card choices stay cards). Page/filter state writes URL w/ `replace` (transient form values do not).
- **`TabBar` fit & layout:** Collapses to dropdown via `components/primitives/tab-bar-fit.ts` (`ResizeObserver`, never breakpoint); `collapse="never"` only if known to fit; full-width items floor at `min-width: max-content`. Optional `compactLabel` preserves full `label` accessible name (`collapse="never"`). `size="xs"` = 22px even on coarse pointers (Help/Chat). Admin flat homes stay in sidebar; sub-destinations = vertical `SettingsGroup`/`SettingsRow` (never route-tab strip). Agents: Mine/Shared/Built-in + Agent Store & Automations header links. **`.tabbar-shell-full` = `width: 100%`, NO `flex-grow`** (breaks `flex-col` asides); add new `fullWidth` containers to `test:e2e:tabbar-full`.
- **Identity tiles:** `components/primitives/IdentityTile.tsx` wrapped by kind resolver (proportional `identityTileRadius` & `identityRingRadius`, avoids flat `--radius-*` / `rounded-md`; flex wrapper prevents baseline offset). Agent pictures resolve by id via `providers/AgentIdentityProvider.tsx` (`GET /api/v1/agents` omits `systemManaged`).
- **Actor & visibility marks:** `/approvals` + `/admin/security` audit use `components/shared/ActorName.tsx` (`useActorNames`, `<ActorName>`): resolves agents via `AgentIdentityProvider`, people via `users` directory; always shows kind (`person`/`agent`/`service`/`system`), short-id fallback, exact id on `title`. Agent pickers/rows use `components/shared/AgentVisibilityPill.tsx` (`Shared` vs lock `Private`; native `<select>` uses formatter; discovery = channel visibility, not org-wide/posting/placement grant).
- **Message actions & context:** `ChannelMessageRow` owns 5s touch action timer (incl. reply threads); button/keyboard/emoji presses restart 5s; 200ms fade (instant reduced motion) closes reaction picker. Rows handle `ContextMenu`/`Shift+F10`/Enter/Space/touch (reaction pill shows reactors without toggling). Declares SDK `context` gesture, no primary click; Site agent drives normal controls. Readonly projected msg keeps Copy only (no Reply/thread shortcut). Open comment editor hides floating actions + context gesture, resets reveal.
- **One composer (`ChannelComposer`):** `components/features/channels/ChannelComposer.tsx` + `ComposerShell` (incl. New message w/ `NO_MENTION_INVITE`, keeping `useSecretCapture`). One line at rest; expands on `<form>` focus or staged items (`.admin-compose[data-expanded]`, `--compose-line`); Send pinned bottom, toolbar unfolds below (grows upward). `--compose-send-clearance` protects Send + mic.
- **Composer variants:** Clients reply/note reuses `ComposerShell` (mode tabs + sender row 1, `note` tone, text Send keeps full width on coarse tablets; icon-only 34px). `useSendSlotWidth` measures `--compose-send-width` (clearance = inset + gap; 96px default icon). Unknown-outcome chat send puts translated Retry on submit (measured w/ dictation, keeps accessible name & saved attempt; locked tools invisible holding space). Ellipsis on editor + `::placeholder` (Clients e2e checks 7 locales at 320/390/1280px). Opened editor sits above Send in draft shots.
- **Bare, home & lease chip:** `bare` (`.admin-compose-bare`, thought dialog): editor + Send, words only (refuses files; oversize paste offers trim, never "Send as file"). DM home uses `ConversationSurfaceComposer` ([reply threads](reply-threads.md#the-homes-message-box)): `alwaysOpen` centered on desktop, bottom 1-line phone, `pendingLabel` replaces toolbar while opening. Toolbar = `compose-bar` size container: lease chip folds to dot on Run on executor when narrow (launcher shows lease + End); reply panel keeps chip truncating label, End whole. Show only where messages carry lease.
- **Overlays & edge:** `components/shared/Dialog.tsx` (`useOverlay`, `ConfirmDialog`), `Sheet`, `Popover`, `Card` toasts ([navigation overview](../navigation/overview.md) §7). `--page-gutter` (`:root`) shared by `ResponsivePageHeader`/`ScreenHeader`, `PageBody` (no width prop), `SettingsPanel`, `ColumnBrowserColumn` (use `px-[var(--page-gutter)]`, never `p-5`/`px-6`/`sm:px-6 lg:px-8`). Exceptions: fixed-height scrollers (chat, knowledge, boards, canvases, editors, mailbox, column browser), modals (`/channels/new`). Short inputs may use inner `max-w-sm` (no page `max-w-*`).
- **Nav surfaces & Project Overview:** `.admin-nav-surface` on host `<section>` (listed in `:where([data-theme="nessie"])` chrome rule w/ both `:not()` Focus guards, repeated on own rule). Page = `--sb` lifted toward `--tx`; cards lift toward `--surface-inverse`. Tones: `work`/`people`/`knowledge`/`config` (one `--tile` each; Focus flattens to `--tx3`).
- **Project Overview tiles:** Derived from `navigation/project-sections.ts` via `components/features/projects/project-navigation-tiles.ts` (exhaustive `Record<ProjectTileSectionId, …>`; Channels = most active room & People = Settings › People are deliberate non-sections; Settings blurb covers name/visibility, people, boards, fields, tools, computers). Dashboard tiles use `components/features/dashboards/ScaledDashboard.tsx` (CSS-scaled `DashboardCanvas`, out of flow at `SCALED_CANVAS_WIDTH` — `DashboardGrid` lg≥1200/md≥768/sm — fitted & centered, clipped only in chat cards, height from grid row, `inert`+`aria-hidden` under tap target, [docs/navigation/page-types-and-motion.md](../navigation/page-types-and-motion.md) §3). True counts only (Docs `updated 2h`; Settings none; computers in Settings; never "0"). Below: 2 `auto-fit` `@container` cols (`projectWorkQueue` names fallback + latest docs).
- **Sign-in (`/login`, `nessie.works/login`):** `packages/sign-in-surface` (`SignInSurface`, `SignInHeadline` picks once/doc from 50 lines in `admin/src/i18n/locales/*/sign-in-headlines.jsonc`; sync via `node admin/scripts/sync-sign-in-headlines.mjs --write`, lint guards `auth.surface.headlines`; song snippets use disco-ball emoji; add-account keeps task title).
- **Sign-in chrome & footer:** Footer: Download, Documentation, language picker (desktop: Docs in system browser only; mobile: none). `SignedInTeamsList` via `fetchLandingTeams` (fallback local accounts, [team hosts](team-hosts.md#the-landing-lists-the-teams-you-are-signed-into)). `.signin-page` pins `.signin-*` deep-water palette + Geist font; `reserveWindowControls` on desktop. Landing link `/login?launch=sso` (PKCE on admin origin). `story.css` is website-only.
- **Domain marks:** Clients Records row (right disclosure, collapsed, lifecycle children); CRM stage defaults (`--info-text` lead/prospect, `--warning-text` active, `--success-text` customer, `--thinking` partner, `--tx3` former/other; overrides via `LifecycleStageMark`). `TicketPriorityGlyph` (Low/Medium/High/Urgent = 2/3/4/5 bars). `EmojiField` + `Popover` for board/column emoji.

## Contracts

### Built-in themes

|Theme ID|Palette|Notes|
|---|---|---|
|`nessie` (`DEFAULT_THEME`, `theme-resolution.ts`)|`#0b172a` rail/bar, `#232646` sidebars, white work surface|Root `--navigation-*` scopes chrome; uploaded themes share scope (optional checked nav palette). Body portals stay work-surface; `.knowledge-sidebar-tree-panel` uses chrome scope. Focus transitions tokens 300ms; `SidebarTreePanel` inherits `--sb` (no 2nd bg transition). Phone roots use rail header.|
|`nebula` (Classic)|Near-white page/panel, charcoal text, plum actions|Plum nav + lavender labels via `--navigation-*`; selected pale lavender + dark plum ink; recovery links readable fg; Focus neutral. Single-column phone follows device appearance (dark: charcoal + plum header/create; light: white). Swatch & hosted sign-in match white content palette.|
|`blckwhte`|Paper-white, near-black, grey|Selected Knowledge tree row stronger grey (no outline). Designer black user bubble uses `--on-accent` (Markdown inherits). `.designer-chat-gutter` = 48rem centered measure.|
|System|Midnight (dark) / Daylight (light)|Resolved post-appearance; hosted sign-in uses counterparts for uploaded dark palettes.|

### Header tokens & action roles

|Token / Class|Fine|Coarse (`pointer: coarse`)|Rule|
|---|---|---|---|
|`--page-header-action-height`|`31px`|`44px`|Icon actions 44px square on coarse|
|`--page-header-action-gutter`|`6px`|`6px`|`--page-header-height` derived (`action + 2*gutter`: 43px / 56px)|
|`--page-header-toggle-height`|`22px`|`32px`|Plus `--page-header-gap`, `--page-header-action-font-size`|
|`--page-header-title-font-size`|`15px`|`15px`|Scales w/ user font; native title 15pt, team name 17pt|
|`.admin-page-action-primary`|`--accent`|`--accent`|Max 1/header; commit > create|
|`.admin-page-action-selected`|`--accent-soft`|`--accent-soft`|Active toggle / open menu|
|secondary|bordered, `--overlay-weak`|bordered, `--overlay-weak`|Refresh/close never primary|

### One control system

Last block of `admin/src/styles.css` — unlayered shared classes beat call-site utilities.

|Surface / Control|Contract|
|---|---|
|`.admin-input` / `.admin-input.admin-input-search`|36px (32px compact), 8px radius, `--select-chevron`, hover `--border-strong`, focus `--accent` + 3px `--accent-soft` ring; `.admin-select` adds chevron alone on custom palettes|
|`.admin-button` / `.admin-button-tinted`|Primary `--accent`, secondary `--panel`/`--sep`/`--tx`, tinted `--accent-soft`/accent; matches `.admin-page-action-*`|
|Framed surfaces|`.admin-card`, `.record-list-frame` (`RowList`), `.admin-table-frame` (`DataTable`), `.admin-form-surface`, `.settings-group-rows`, `.admin-empty-state` (`EmptyState`) share `--surface-radius` (14px); bare string `empty` auto-wraps in `EmptyState`|
|Admin frame|`--admin-content-max: 100%`, `--admin-content-pad`, no eyebrow; owned by menu via `components/shared/AdminContentFrame.tsx` (shared code never imports menu table); child Back via `AdminContentFrame.useHome`|
|Settings & rows|`SettingsRow` (`layout="stacked"` for visual picks), `SettingsLinkRow` (chevron link), `SettingsMediaRow` (56px); multi-field identity forms use `settings-group-inset` + `FormField` (never trailing control). `RowList`/`Row` (`trailing` control, rare actions in `ContextMenu`, `wrapTitle`). One version ([scoped settings](scoped-settings.md)). Agents `TabBar` (`radiogroup`): Mine/Shared/Built-in. `Switch` = bool (checkbox = sets/checklists/consent). `Disclosure` (`components/shared/Disclosure.tsx`, native `<details>`)|
|Dialog padding|`Dialog` owns 24px padding (body = layout only); self-layout modals use `.admin-dialog-panel`|
|Autosave|`admin/src/hooks/useAutosave.ts` + `components/shared/SaveStatus.tsx` (quiet / Saving… / Saved / Couldn't save · Retry; `automatic` = "Changes save automatically"). Single in-flight, merges next, reverts on refusal, flushes on unmount; revision conflict reloads; invalid held inline. No Save/Discard/leave guard. Exceptions: doc drafts, immutable About versions, dashboard versions (`packages/dashboard/src/services/dashboard-layout-versions.ts`), buttons Create/Add/Connect/Publish/Send/Schedule/Change password/Connect HubSpot/Apply/Use photo/edit Save+Cancel|

### List pagination and scroll ownership

- `PaginationFooter` sits inside `PageFooter` after `PageBody` (or `SettingsPanel.footer`); routes declare `fillsViewport: true`. `PageFooter` owns gutters & native dock/home clearance (no double reserve; floating doc bars set `--page-footer-extra-clearance`).
- Hidden on 1 page unless size > default 25. `usePagedList` (`preferenceKey`) / `usePageSizePreference` persist 10/25/50/100 in server/account/org/team boundary (URL overrides without rewriting; changing resets cursor; server checks max; [list pagination](../testing/list-pagination.md)).
- Feedback history: personal org history across team switches (attachment auth = selected team). Model pricing: active own + published, rates kept inside model cell.
- Projects/Agents/Triggers/Computers indexes: repeatable-read count + rows, timestamp+id cursors, filters before count; complete catalogues reuse authority predicates (Computers keep membership/sharing/private rules; Projects limited rows drop destination/focus/disclosure; secondary identity stays in main cell).

### Narrow content and touch actions

- `PageBody` & `Section` use 1 shrinkable grid track (long children can't widen past `TabBar` measure); headings/actions wrap (billing/usage share frame).
- `(pointer: coarse)`: `.admin-button` (incl. 32px compact, matching specificity), `Dialog` close (reserved space beside shrinkable title), `DataTable` trailing Open (incl. fixed col width), shared inputs/selects (incl. compact), `TabBar.touchTarget` ≥ 44px.

### Only older messages fold

- `CollapsibleMessageText`: >400px folds to 240px w/ fade + Show all/Show less. Newest never folds; live on-screen messages stay open until reopen; initial open folded without animation (toggle animates; reduced motion skips). Cards/attachments never fold.

### Steering a working run

Via `steering-reach.ts` + `useFeedSteering` ([tech-and-run-budgets.md](tech-and-run-budgets.md)):

- Bubble: Pause & Stop only (compact marker = 1 line, no reply button).
- `ChannelMessageRow.steeringNote`: muted `text-xs` under viewer's newest msg; clears on 👀 or run end.
- One-on-one thread reply row above composer ("Open thread"; placeholder stays "Message").
- `ThoughtPersonRow`: 24px `UserAvatar`, `--panel-soft`, `--sep` ("Jump to message" for chat msgs); unread steer = dashed `--border-strong` (dots + next-step / didn't-read). Thought composer placeholder "Message Fin" + footer status, no pasted/dropped files.
- Posted-run record: `metadata.postedByRunId` (`posted-run.ts`) adds `Brain` (`SharedActionButton`, `thinking.viewProcess`; never on person/readonly) after Reply in `ChannelMessageActions` → `useThoughtProcessDialog` (`openPostedRun`) on `split`/`single`, live or finished (`QueryState` skeleton; 404 = unavailable).

## The help rail

- `components/shared/HelpRail.tsx` (`HelpRail`, `HelpRailLayout`, `useHelpRail`): `lg+` wraps whole shell, independent scroll (standalone opens first time; assistant starts closed); `<lg` overlays w/ scrim.
- Shared state/mode in `localStorage` `nessie.help.rail` across retained pages; old keys/route params cannot override newer choice; initial URL seeds unsaved mode.
- The standalone header action says **Show help** when closed and **Hide help** when open, including in More. The shared assistant keeps its **Assistant** label.
- `HelpRailLayout.onOpen` adds 1 right-hand Help/chat action in `ScreenHeader` (overflows to More; toggle preserves draft; never add body/tab Help buttons). Chat always offered (even connecting/retry). Help/Chat switch only if page has guidance (else Chat directly). Single DOM heading. `ComputersHelpRail` supplies passages only.
- `HelpRail.assistant` = 3rd choice (`TabBar` primary tone; leaving specialist resets to Assistant; portal keeps page ownership; permission/readiness gated; unavailable URL falls back). Content in `admin/src/facades/page-help/` (shared w/ [native apps](help-and-navigation.md), `skills/ui-design/SKILL.md` §3).

## Catalogue surfaces

- Apps & [Agent Store](agent-store.md) share `admin/src/components/shared/catalogue/` (shelves, grids, search, category controls; card class constants preserve Apps markup without extra wrappers; domain actions stay in own cards).

## Dashboard widgets

- Card frame, chart palette, marks, and grid follow [dashboard widgets](dashboard-widgets.md).
