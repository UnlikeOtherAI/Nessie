# Theming and the design system

The [UI source catalog](../design-system/catalog.md) maps canonical component
families and renderer boundaries; the [app map](../design-system/app-map.md)
provides route and rendered-source coverage for consolidation reviews.

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.

Account-menu language selection and feature-owned translation catalogs follow
the [localization standard](localization.md).

Specialist-team diagrams share `TeamDiagram` across Mermaid proposals, saved
chat references and Agent → Sub-agents. Authorized graph data owns identities
and navigation; diagrams never store configuration. Rendering, accessibility
and browser verification follow [specialist team diagrams](../testing/specialist-team-diagrams.md).


- The admin is fully color-themed via CSS custom properties. **All color lives in
  `admin/src/styles.css`** — the base `:root` is the Classic (`nebula`) theme, and
  each `[data-theme="<id>"]` block re-declares the same tokens. Components carry
  **no** raw hex or Tailwind named-color utilities; they reference tokens via
  `var(--x)` / `bg-[var(--x)]`.
- Spreadsheet workbooks use the existing Daylight palette in a local theme
  scope, keeping their canvas and controls classic white across app themes.
  The surrounding page retains the selected theme; see [spreadsheets](spreadsheets.md).
- Switcher: `ThemeProvider` (`admin/src/providers/`) + Appearance page
  (`/settings/appearance`); the choice persists on `User.preferences.theme` for
  signed-in users, so web, desktop, and mobile use the same account theme, and
  the account remains authoritative. Cached names in `nessie.theme.choice`,
  `nessie.theme.applied` and `nessie.theme.css` never select a new document's
  first theme. The blocking bootstrap paints the existing waiting surface in
  neutral colours; the live session and required appearance reads resolve
  before screens mount. Only an explicit signed-out pick staged in
  `nessie.theme.pending-choice` may transfer to an account without a choice.
  An old global name cannot overwrite the account or its team default.
  Ordering, outage recovery and native avatar checks follow
  [startup appearance](../testing/startup-appearance.md).
- The Appearance page opens with the **Navigation style** card
  (`NavigationStylePanel`): a `Select`, Classic or Tree, that saves the moment
  it changes and says so (`useNavigationStyleSetting`), stored on
  `User.preferences.navigationStyle`. It decides where an agent's
  conversations and a documents hierarchy are listed — in the page, or in the
  menu on the left — and presets the Documents Finder's view; see
  [reply-threads.md](reply-threads.md) ("Navigation style").
- Adding a theme = add a `[data-theme]` block (redeclare every token) + register
  the id in `ThemeProvider`. See [docs/plans/2026-06-10-design-system-theming.md](../plans/2026-06-10-design-system-theming.md).
  The id is also listed in `theme-storage.ts`,
  `UserPreferencesSchema` in `@nessie/schemas`, and `SsoThemeSchema` +
  `UOA_SIGN_IN_THEMES` in the API, which hand the hosted sign-in page concrete
  colours.
  `blckwhte` is the paper-white, near-black and grey built-in palette.
  Its selected Knowledge tree row uses a stronger grey fill so it remains
  visible against the white sidebar without an outline.
  The Agent Designer's black user-message bubble uses `--on-accent` for its
  foreground, and the Markdown inside it inherits that foreground rather than
  painting `--tx`, so the message remains legible. A designer conversation
  centres its header, thread and composer on one 48rem measure
  (`.designer-chat-gutter`) so a wide New agent screen does not pull the
  person's bubble a screen-width from the Designer's.
- **Classic (`nebula`) has a near-white page and panel surface**, neutral charcoal
  content text and plum actions. Its plum navigation and warm lavender labels
  use the shared `--navigation-*` path. The selected menu row uses a pale lavender
  fill and dark plum ink; text-only navigation recovery actions use its
  readable link foreground. Focus mode retains its neutral selection. These roles
  follow the visually inspected Slack reference with about two RGB steps of
  separation, using flat navigation tokens instead of copying its gradient.
  Shared typography and each person’s text-size preference remain unchanged. The Appearance swatch and hosted
  sign-in use the same white content palette. System follows Midnight in dark
  mode and Daylight in light mode after appearance resolution, and hosted sign-in
  counterparts for uploaded dark palettes.
- **The default theme is `nessie`** (`DEFAULT_THEME`, `theme-resolution.ts`):
  the icon's navy (`#0b172a`) for the top bar and rail, a lighter violet-leaning
  navy (`#232646`) for the sidebars, and a white work surface. Contextual phone
  navigation roots share this palette; their screen header uses the rail colour.
  The text tokens are global, so chrome with a different lightness needs its own
  palette scope. Nessie declares root `--navigation-*` variables and the shared
  navigation selector assigns them to chrome tokens. Uploaded themes use that
  same scope, optionally authoring a complete independently checked navigation
  palette; otherwise their root palette supplies navigation too. Explicit focus
  guards keep the neutral focus palette in charge. Body portals retain the
  work-surface palette. The Knowledge Tree hierarchy is navigation within the
  main work area, so `.knowledge-sidebar-tree-panel` uses the same chrome scope
  while the document pane remains the work surface.
  Focus mode changes those registered colour tokens over one 300ms transition.
  A pinned menu inherits that in-flight palette from its sidebar wrapper; a
  sidebar rendered as a phone root or in a portalled drawer is itself the one
  transition owner. `SidebarTreePanel` inherits the animated `--sb` from that
  owner — it must not add a second background transition, which doubles and
  lengthens the curve while text, icons and separators finish on time.
- **Theme palettes are data.** The organisation seed palette and uploaded
  team/organisation themes share the Appearance grid and one runtime style
  path. [Custom themes](../custom-themes.md) defines the strict ZIP manifest,
  editable safe typography/radii/gutter/motion tokens, account inheritance and
  explicit scope defaults. The seed editor below remains colours-only.
  An organisation
  administrator authors a palette on `/admin/organisation?tab=appearance`; it
  appears as one more card on the per-user Colours panel, labelled with the
  organisation's name, and is the default for anyone who has not chosen. It is
  **colours only** — type, radii, spacing and motion remain at their `:root`
  defaults for this editor, which the `.strict()` four-field seed
  schema enforces at the wire. The admin authors four seeds
  (appearance, accent, surface, optional sidebar) and `@nessie/schemas`
  `organization-theme.ts` derives the other forty-eight tokens; that derivation
  lives in the shared package for the `secret-precedence.ts` reason — the API
  refuses a palette that fails a contrast floor and the admin previews the same
  one, so two derivations would be two themes. `ThemeProvider` keeps the result
  in one runtime-filled `<style id="nessie-organization-theme">` declaring
  `[data-theme="organization"]`, so switching stays a single `data-theme` write
  and picking a built-in makes it inert — inline custom properties on the root
  element would instead beat every `[data-theme]` block until removed by hand.
  `THEME_TOKENS` is pinned against the stylesheet by
  `admin/test/organization-theme-tokens.test.ts`: a token added to the built-ins
  without a derivation rule fails CI rather than rendering as the `@property`
  registration's black. The palette is tenant state and deliberately does not
  reach `/login`, which is instance state (the `instanceBrand` doctrine).
  There is no lock — an organisation theme is a default, never a mandate, since
  forcing one takes High Contrast away from the person who needs it. Full
  design, formulas and contrast floors:
  [docs/done/2026-09-05-organisation-custom-theme.md](../done/2026-09-05-organisation-custom-theme.md).
- **Document titles** use the self-hosted Source Serif 4 variable font at
  regular (400) weight by default. Uploaded custom themes may select another
  built-in font family through their validated typography settings; personal
  text scaling still applies. ZIP upload, team/organisation defaults, supported
  token ranges and the shared first-paint/native style path follow
  [custom themes](../custom-themes.md). This extends the seed palette's
  colours-only boundary with explicit safe settings and bounded static PNG
  organisation/team logos; arbitrary CSS, other assets and
  layout overrides remain unsupported.
  Document titles use this font in both editing and reading views through
  `--font-family-document-title` in `admin/src/styles.css`. Headings inside
  the body retain their own styling.
- **Navigation and action marks are one outline family.** Sidebar destinations
  and menu actions use a 24×24 outline glyph at a `1.8` stroke, rendered at
  16px unless the owning surface deliberately provides a larger illustration
  slot. Their resting colour is `--tx3`; selection and interaction may lift it
  through the surface's existing state treatment. Identity marks are the
  exception: project pictures, people, agents and user-chosen emoji keep their
  own imagery because they identify an object rather than an action. Menu
  groups keep their headings and `--sep` dividers when their icons change.
- **One sidebar menu.** A menu in the navy column — a section's list of rows,
  with or without headers and nesting — is
  `admin/src/components/shared/sidebar-menu`: a surface hands `SidebarMenu` a
  model of what its menu holds and a controller that says what is open, and
  the component alone decides how a row is drawn. A ready list may supply a
  `reorder` descriptor naming its movable row IDs, callback and translated
  drag/keyboard announcements. The shared menu owns the grip and sorting
  gestures; fixed rows and headings cannot move. Clients uses this for its
  locally remembered mailbox order.
  A surface writes no sidebar class name and the component has no words of its
  own. Where a list's rows scroll, the thumb appears on arrival or pointer,
  touch, keyboard and scroll activity, then hides after 1.5 seconds idle, even
  while hovered. The shared menu preserves its gutter and scroll memory across
  Windows, web and mobile WebViews; fading the thumb never changes the row geometry.
  Where a list's rows carry a mark, a row with nothing under it draws its mark in the chevron's
  column, centred where a sibling's chevron stands, never after an empty
  one. A row with a mark keeps its chevron at the row's end; a row without one
  keeps it first. The Projects list carries a non-folding "Projects" title
  as Channels' does. Clients' Dashboard and Channels are ordinary destinations;
  Inbox and Contacts are uppercase section headers whose chevrons only fold
  their lists, and Contacts' separate plus opens the shared creation dialog.
  Whatever hangs
  under a chevron — a row's children, a fold's, a section's rows — opens and
  closes by its height, through the one `SidebarMenuCollapse`
  (`--menu-collapse`, 180ms, none under `prefers-reduced-motion`): the height is
  the grid row going between `0fr` and `1fr`, so rows that arrive while it opens
  are followed, a list leaving is kept mounted, inert and clipped until it is
  gone and is drawn from what it held when it was last open, and a list at rest
  is not clipped. A surface never animates a list itself. Two lists under two
  chevrons are independent: the Clients menu starts Inbox and Contacts both
  open, and the route never closes one because the reader stands in the other.
  The lengths a row is laid out with are custom properties on `.sidebar-menu`;
  the native shell changes those and not the rules. Every such menu is drawn by it: Channels,
  Projects, Admin, Your settings and Clients from
  `layouts/admin-shell/channels-menu`, `projects-menu`, `admin-menu` and
  `clients-menu`, and the Documents tree from
  `components/features/knowledge/finder/buildDocumentsTreeModel.tsx`. Each
  builds its model from what its section knows and answers what is open from
  where each thing was already remembered. Rows that load when their parent
  is opened reach the menu through an adapter — an agent's conversations
  from the conversations' own folder, a project's sections and boards from
  `projects-menu`. A project's documents reach its Docs row from the Docs
  tab, which publishes them in Tree view
  (`knowledge/finder/project-documents-menu.ts`) and draws no tree of its
  own. The Admin and Your settings tables (`admin-nav-items.tsx`,
  `settings-nav-items.tsx`) name each page's mark in the icon library. The
  measurements and the model are in
  [the plan](../plans/2026-09-28-sidebar-menu-component.md).
  Admin's content homes are the deliberate flat exception: each is a direct
  row, and route-backed destinations use the shared `TabBar` in the screen
  header rather than a folded sidebar group.
  `pnpm --filter @nessie/admin test:e2e:sidebar-menu-component` measures what
  the component promises, and `test:e2e:sidebar-menus` sets a menu beside
  what it was.
  Measured document and folder names fill the available label cell, so
  narrowing shortens them and widening reveals the name again. Their own
  shortened text must never determine the next available width.
- **One icon library.** Those marks come from
  `admin/src/components/primitives/icons`: `<Icon name="…" />` over one
  registry of names (`registry.ts`), drawn from lucide. A caller names the
  mark and one of four sizes (10, 14, 16 or 20px), never a drawing, a pixel
  size or a stroke; the library draws navigation marks with a 1.2px line on screen,
  which is the 1.8 stroke above at 16px. A mark shared by many places keeps
  the plain word for what it shows; one that belongs to a destination is
  named for it. A mark lucide lacks is drawn on the same grid with
  `createLucideIcon` and registered like any other. Brand and provider marks
  are identity and stay outside. A shortcut's corner arrow uses the library's
  6px `badge` size with a 0.875px line, matching its native raster image.
  The library is enforced by directory —
  `components/primitives`, `components/shared` and `layouts/admin-shell` — by
  `admin/test/icon-library.test.ts`, whose list of files still drawing their
  own marks only shrinks; the rest of the admin still imports lucide and
  FontAwesome directly and moves over area by area.
  `pnpm --filter @nessie/admin test:e2e:icon-library` draws each mark the
  menus name, beside what it is used for.
- **Loading: a screen arrives once.** Nothing on a screen moves because a read
  landed. A page body built on `PageBody` or `SettingsPanel` is held unpainted
  by `PageArrival` until its first reads answer, then appears whole; a new
  hand-rolled scrolling body wraps its content in `PageArrival` too, and a
  page still deciding what to show passes `pending` rather than painting a
  state it will replace. Inside an arrived body, a section that loads later
  holds the height of what replaces it: a table's skeleton rows are its own
  56 px rows, and a placeholder that is shorter than its content belongs only
  where nothing sits below it. The rules, the 2 s limit and the measurements
  are in [arriving with content](../navigation/content-and-drafts.md#prewarming-and-placeholder-surfaces).
- **Content system (proposal, 2026-09-01).** Tables, lists, pagination, forms,
  validation, feedback, loading/empty/error states, chips, key-value views and
  confirm flows were audited across every content page; the primitives mostly
  exist and are adopted on a minority of surfaces (`QueryState` 12 files vs ~60
  hand-rolled triads, `FormFieldError` 2 files vs ~40 error lines, 11 modal
  shells outside `Dialog`). The inventory, the proposed kit, the scale and the
  phased migration are in
  [docs/plans/2026-09-01-content-design-system/overview.md](../plans/2026-09-01-content-design-system/overview.md);
  navigation, page headers, buttons and chat are deliberately outside it.
  Field validation uses `FormField` and `FormFieldError`: on a rejected submit,
  show a small red line directly below the affected control, with `aria-invalid`
  and `aria-describedby` pointing to an announced message. The shared error
  renderer owns its appearance; forms handle required, format and server errors
  explicitly instead of relying on browser validation bubbles. One rule from
  it applies now, ahead of the kit: **no nesting** — a card
  never contains a card, a table never contains a table, a bordered box never
  sits inside a bordered box. Depth is dividers and spacing, not a second
  frame. A second rule is decided ahead of the kit too: **big elements are
  one contract from the API to the pixel.** List endpoints paginate through
  `@nessie/schemas` `PaginationParamsSchema`/`PaginationMetaSchema` (cursor
  keyset, `limit` ≤ 100, `total` required on admin lists) and the admin
  consumes them through one facade and `PaginationFooter`. The footer always
  names **Page X of Y**, its result range, and exposes the shared 10/25/50/100
  **Items per page** picker; a route that pages, sorts or reports validation
  errors differently is refactored onto the contract, never accommodated by a
  second mode in the component.
- **Fullscreen inspection is an explicit surface decision.** `ExpandableTable`
  and `DataTable` require an `expandable` choice at the call site; a CSS class
  or the current URL never decides it. Tables in Admin use `false`; tables
  that are part of Projects, Knowledge, or Channels use `true`, so the shared
  viewport keeps its horizontal-scroll behaviour without leaking an expand
  control into operational screens.
- **A table of decisions stacks on a phone; a table to scan scrolls.**
  `DataTable stackBelowSm` turns each row into a block of its cells below
  `sm`, every cell under its column's heading and the first cell naming the
  row, parted by the table's own rule rather than framed again. It is for a
  table whose rows are each one thing to read and decide with a control in a
  cell — Add contacts' *what each column holds* — where a sideways scroll
  would hide the control. The rules live in `styles.css` beside the viewport's
  own, because those are unlayered.
- **A page-header action is styled by the role it declares.** The header is
  where a screen says what a person can do here, so its controls carry a box:
  `ResponsivePageHeader` puts `.admin-page-action` plus one role class on every
  action, `styles.css` owns the fill, and the utilities that stay at the call
  site own the box (height, width, gap, padding — deliberately unclaimed by the
  unlayered rules). Colour spelt as utilities instead is how the row's hover
  rule ended up with nothing to attach to, leaving a stylesheet rule live in
  the file and dead on the screen. The roles:
  - `primary` (filled with `--accent`) — **the one action the screen exists
    for. Creating the item the screen lists is always primary**, as is
    committing an edit in progress (Save, Publish, Done, Send invitation).
  - `selected`, and a menu that is open (tinted with `--accent-soft`) — a
    control that is currently on. Tinted, never filled, so it does not
    outrank the primary.
  - everything else (bordered, `--overlay-weak`) — secondary.

  **One primary per header.** Two filled buttons name no decision, so where a
  creation and a commit meet, the commit wins and the creation drops to
  secondary — Knowledge's folder surface fills New page and leaves New folder
  and Upload file beside it; a dashboard being arranged
  fills Done, not Add widget. Re-reading a screen (Refresh) and closing a
  panel are never primary. A label never draws its own mark — "+ Add widget"
  is `icon: 'plus'` and the label `Add widget`. The bar vocabulary lives in
  `@nessie/screen-bar`: web controls use the registered name and native
  controls use its Material glyph. Page, panel and column bars all enter
  through `ScreenHeader`; only the stack's `NestedStage` fallback and the
  native split shell publish beside it. Team and account keep their canonical
  identity controls. A phone root declares Recent channels, Alerts and
  Account; only Channels also declares Focus. The native split shell keeps
  Focus in its shared top row; the web's shared Focus control uses the `moon`
  mark. Every hover and focus rule is
  guarded with `:not(:disabled)`: the rules are unlayered, so a bare `:hover`
  beats the `opacity-50` utility marking a disabled action and repaints the
  one cue that it cannot be pressed, exactly as the pointer arrives.
  **The bar's geometry is a set of tokens, and the pointer decides which
  values they hold.** `--page-header-action-height`,
  `--page-header-action-gutter`, `--page-header-gap`,
  `--page-header-action-font-size`, `--page-header-title-font-size` and
  `--page-header-toggle-height` live on
  `:root` in `styles.css`, and the shared `ResponsivePageHeader` renderer
  consumes them and nothing else, so rescaling
  the bar is a one-line edit. **`--page-header-height` is derived, never set:**
  it is the action height plus twice the gutter, so an action can never come
  within a hair of the rule beneath it. A pointer therefore restates the
  action height only. Under a fine pointer the bar is compact (31px actions,
  6px gutter → 43px bar, 22px toggles): a cursor needs no 44px target and the
  density is the point. Under a coarse pointer a `(pointer: coarse)` media
  query restores the touch geometry (44px actions → 56px bar, 32px toggles),
  because a 31px tap target on a phone is a usability defect — every header
  action keeps a 44px target wherever a finger is what arrives, and compact
  icon actions are 44px squares there.
  Page titles and editable titles share the 15px default title token, scaling
  with the reader's font setting. Native page titles use 15 points and the
  team name uses 17 points, leaving more room for the page and its controls.
  **A `custom` action is sized by the same tokens.** The point of `custom` is
  that the screen owns the markup, so nothing makes it match the action box —
  it must wear `.admin-page-custom-action`, which takes the action height and
  font-size from the tokens and zeroes the block padding. The board's assignee
  filter shipped as a bare `.admin-input`, whose own `padding: 10px 12px` made
  it 44px tall inside a shorter bar, and it hung over the bar's rule at both
  ends; the `page-header` fixture now carries a `custom` action so the suite
  measures this kind rather than assuming it. The action font-size is set by the `.admin-page-action`
  rule, never a `text-*` utility: the unlayered `button { font: inherit }`
  reset beats Tailwind's layered utilities, so a size class on a header
  button is silently ignored.
  `admin/test/page-header-actions.test.ts` holds all of this, and
  `pnpm --filter @nessie/admin test:e2e:page-header` screenshots every theme's
  header into `e2e/screenshots/page-header/`.
- **A text link is styled where it is written.** The anchor reset
  (`color: inherit; text-decoration: none`) sits in `@layer base` in
  `styles.css`, beside Tailwind's preflight, so a link's own utilities —
  `underline`, `hover:underline`, `text-[color:var(--lnk)]` — apply. Until
  2026-09-26 it was unlayered and beat every one of them, so 57 text links
  rendered as plain text. Navigation rows take their colour from their own
  classes (`.sidebar-menu-row`, `.admin-rail-btn`), which the reset never
  decided. The `button, input, select, textarea
  { font: inherit }` reset is still unlayered, so a `text-*` size on a control
  stays inert, as the page-header rule above says.
- **One field-label primitive.** Pages and dialogs use
  `components/primitives/FieldLabel.tsx` for title-case 13px labels; section
  headings use `SectionLabel` or `SettingsGroup` instead. Do not restyle
  editable labels per page or use uppercase micro-labels for fields.
- **Document names and categories.** Docs uses `FilenameLabel` to truncate the
  filename stem at its end while retaining the extension. Wireframe packages
  display a `.wf` suffix and expand into named pages. Agents uses the same
  peer category header as Projects and Spaces, with direct agent rows beneath it.
- **Resizable menu columns.** The Documents tree menu uses `ColumnEdgeResizer`
  for its trailing divider, sharing the sidebar's hover/focus pill, touch reveal
  and drag feedback while retaining its own saved width and limits.
- **One selection strip, everywhere.** Every compact single-select strip in
  the admin — data tabs, filter segments, and inline form choices — is
  `components/primitives/TabBar.tsx` (`segmented` uses a sliding pill with
  keyboard and fit behavior, `role="tablist"` or `role="radiogroup"`). `ChoiceGroup` delegates its inline
  form variant to it; explanatory card choices remain cards. Page and filter
  state lives in a URL param written with `replace`, never a history entry;
  transient form values do not. The navigation rule against another fork lives
  in [docs/navigation/overview.md](../navigation/overview.md).
  **Below the width its labels need, the strip is a dropdown** naming the
  current selection — not a row that scrolls, which hides the very options it
  exists to offer. That is a measurement, never a breakpoint: the same strip
  collapses inside a narrow side panel on a desktop and stays a strip on a
  phone when it holds two short words, and only measuring tells those apart.
  The decision is `components/primitives/tab-bar-fit.ts`, kept pure because a
  `ResizeObserver` feeds it and browsers stop delivering one to a hidden tab.
  A call site may pass `collapse="never"` only where the row is known to fit.
  Full-width strips therefore floor each item at `min-width: max-content`:
  without it a shortage is absorbed by crushing labels into each other and the
  strip never reports the overflow that would turn it into a dropdown.
  A deliberately always-visible, known-to-fit mobile strip may provide a
  shorter `compactLabel`; `TabBar` keeps the full `label` as the accessible
  name, so visual economy never makes the control ambiguous to a screen
  reader. This is still `collapse="never"`, not a second mobile tab system.
  `size="xs"` is the explicit compact 22px visual variant, including on coarse
  pointers; Help/Chat uses it at the user's requested height. Other sizes retain
  the shared coarse-pointer target rule. All sizes keep the same pill, keyboard
  behavior and accessible panel links.
  Admin keeps flat content homes in its shared sidebar. Other destinations
  appear as vertical `SettingsGroup`/`SettingsRow` sections in the owning
  scrollable page body, never as a new route-tab strip. Agents keeps Mine,
  Shared and Built-in in its list tab strip, and puts
  Agent Store and Automations links beside New agent in its header. Settings
  homes group related controls in those same primitives;
  the wide settings
  frame fills the available width and stacks a label above wide controls when the
  available column is narrow, while compact action-only rows stay horizontal.
  **`fullWidth` means the inline axis and only the inline axis.**
  `.tabbar-shell-full` is `width: 100%` and carries no `flex-grow`: a row needs
  none, because the default `flex-basis: auto` already resolves to that width,
  while a flex **column** reads grow along its own main axis — which is
  vertical. Both mailbox asides are `flex-col`, and a grown shell there took
  every pixel the conversation list was not already using: a 32px strip
  rendered 363px tall in a 420px column and the list under it became a sliver.
  `pnpm --filter @nessie/admin test:e2e:tabbar-full` measures the shell in
  every container a call site puts it in; a new `fullWidth` call site adds its
  container to that fixture.
- **One identity picture, one shape, one source.** Every avatar in the admin is
  `components/primitives/IdentityTile.tsx`, wrapped by the resolving primitive
  for its kind; a call site says what it depicts and never assembles a tile. Its
  radius is proportional (`identityTileRadius`) because the `--radius-*` tokens
  are re-declared on `:root`, so `rounded-md` was a flat 10px at every size — a
  96px portrait read as a square, an 18px tile a circle. Rings around identity
  tiles use `identityRingRadius`, including the rail's team switcher, so the
  outline follows the picture instead of forming a circle behind it. Identity
  wrappers use flex layout so inline baseline space cannot offset the picture
  inside its ring. An agent's picture
  resolves from its **id** through `providers/AgentIdentityProvider.tsx`, since
  `GET /api/agents` omits `systemManaged` agents — which is why the Personal
  Assistant was a portrait in the sidebar and a `⚡` in the thread panel; see
  [identity avatars](../done/2026-09-02-identity-avatars.md).
- **One actor name, and it is never an id.** The two governance surfaces —
  `/approvals` ("which agent is asking") and the audit log on
  `/admin/security` ("which agent did this")
  — name their actor through `components/shared/ActorName.tsx`
  (`useActorNames` + `<ActorName>`), which resolves an agent through
  `providers/AgentIdentityProvider.tsx` for the reason above and a person
  through the `users` directory. Both screens used to print eight characters of
  a uuid (`Agent: a0000000`, `agent:a0000000 → email_message`) while the
  roster, the agents table, the channel agent panel and the chat feed all
  showed the name, which defeats the one question each screen exists to
  answer. Three rules travel with the component: the kind word (`person`,
  `agent`, `service`, `system`) is always printed beside the name, because a
  name alone cannot tell the person who approved something from the agent that
  asked; an actor no directory can name falls back to its short id, never to a
  blank or a generic "Agent"; and the exact id stays on the element's `title`
  either way, since the trail's value is being able to identify the exact row.
- **One agent-visibility marker wherever identity drives an action.** Every
  agent picker and actionable agent row uses
  `components/shared/AgentVisibilityPill.tsx`: `Shared` for an agent that
  works in shared channels and a lock-bearing `Private` for a personal one.
  Shared discovery follows channel visibility; addressing still requires the
  channel's posting authority. It is not organization-wide discovery or a
  placement grant. Native `<select>`
  controls use that component's text formatter because option elements cannot
  render the pill. Display names are not unique; a surface that lets a person
  choose, grant, invite, assign, or open an agent must not leave two same-named
  identities visually indistinguishable.
- **Touch message actions expire after five seconds without a button press.**
  `ChannelMessageRow` owns the timer for the shared chat toolbar, including
  reply-thread rows. Copy, reaction and other button presses restart the full
  five seconds, including keyboard activation and buttons in the emoji picker.
  The toolbar fades for 200ms before dismissal; reduced motion dismisses it
  immediately. Dismissal also closes its reaction picker. Mouse hover and
  keyboard focus keep their existing reveal behavior.
- **Context activation reveals the existing message controls.** Channel and
  comment rows accept ContextMenu/Shift+F10; Enter/Space and touch toggle the
  same row state. Child controls retain their own gestures. A reaction pill's
  context activation shows who reacted without toggling the reaction; its
  ordinary click and touch long-press keep their existing behavior. These
  owners explicitly declare the SDK `context` gesture; rows advertise no
  primary click. Their existing permissions still decide which toolbar
  buttons exist. The Site agent uses these gestures and then observes/clicks
  the normal controls, with no second menu or arbitrary keyboard bridge.
  A readonly projected message keeps Copy and suppresses the thread shortcut
  together with the hidden Reply action.
  While a comment editor is open its floating actions and row context gesture
  are hidden, so Save and Cancel remain unobstructed on narrow screens. Editing
  closes the old reveal state; actions can be revealed again after completion.
- **One composer, and at rest it is one line.** Every message composer is
  `components/features/channels/ChannelComposer.tsx` (six call sites, the New
  message page's first message among them — so it pastes, attaches and
  dictates like any conversation, and its questions that need a conversation
  to exist are passed closed, `NO_MENTION_INVITE` among them, while a typed
  credential, which needs none, stops for the vault through the same
  `useSecretCapture` as everywhere else): at rest a
  single line — placeholder centred beside Send, no toolbar glyphs — opening
  while focus is inside it or anything is staged. Send is pinned to the bottom
  line and the toolbar unfolds *below* the editor, so that line never moves and
  the growth reads as expanding upward. Both states hang off
  `.admin-compose[data-expanded]` and one `--compose-line` in `styles.css`.
  Focus is tracked on the `<form>` — a toolbar button blurs the editor, and
  collapsing then would pull it out from under the click.
  Send and the microphone sit over the right end of that bottom line, so
  `--compose-send-clearance` is the one width both the collapsed editor and the
  toolbar keep clear of them; nothing in the toolbar may run under Send. The
  Clients reply and internal-note composer reuses `ComposerShell` and these
  expansion rules; its mode tabs and sender line are the frame's first row,
  the frame takes the `note` tone while it writes an internal note, and its
  text-labelled Send button retains its full width on coarse-pointer tablets
  while icon-only send controls keep the 34px frame. That Send is as wide as
  its word in the reader's language and the mode ("Notiz hinzufügen"), so its
  clearance is measured, not fixed: `useSendSlotWidth` publishes the slot as
  `--compose-send-width` and the clearance adds Send's inset and a gap. A
  chat send whose outcome is unknown uses the existing submit button with the
  translated Retry label, so touch users do not have to discover its meaning
  through a tooltip. It measures the same slot, including dictation, through
  `useSendSlotWidth`; the base `ComposerShell` clearance owns the rule for both
  text actions and keeps the existing 96px default for unmeasured icon actions.
  The retry keeps its original accessible name and exact saved message attempt.
  Its already locked editing tools become invisible while the attempt is
  unresolved, retaining their layout space instead of showing clipped controls.
  A textarea paints its placeholder through its own padding, so the one-line
  hint's ellipsis is set on both the editor (Chromium) and its `::placeholder`
  (WebKit); the Clients browser suite walks all seven locales at 320, 390 and
  1280 px to hold it.
  The opened editor must sit above Send before a draft screenshot is accepted.
  A run's thought-process dialog uses it `bare`: the editor and Send only — no
  toolbar, no dictation — so focus never unfolds anything and the growing
  editor keeps Send's measured clearance (`.admin-compose-bare`). It takes
  words only: a pasted file is refused where it lands, with the reason, and an
  oversized paste is offered trimming, never "Send as file".
  The toolbar is a size container (`compose-bar`), so anything that is more than a
  glyph decides its form from the room the toolbar actually has, never the
  window: the holder's executor lease chip ("Minis · local apps · until 21:40 ·
  End", beside Run on executor) shows where it fits and folds into a dot on Run
  on executor where it does not, with the launcher dialog carrying the lease
  and its End. A toolbar with no Run on executor to fold into — a reply
  panel's — keeps the chip at every width and lets its label give way instead,
  End always whole. A status like that lives in the toolbar precisely so the
  composer at rest never grows a line for it, and only in the toolbar of a
  composer it is true of: a lease chip stands beside the composer whose
  messages would carry the lease, never beside one whose would not.
- **One dialog shell.** Every centred modal is `components/shared/Dialog.tsx`
  on `useOverlay` (`ConfirmDialog` builds on it); drawers are `Sheet`, menus
  and pickers `Popover`, toasts `Card`. The overlay family, its layer scale,
  its Back rules and the sanctioned carve-outs are stated once in
  [docs/navigation/overview.md](../navigation/overview.md) §7 — never restate them here.
- **One page edge, and pages are full-width.** Every content page runs
  edge-to-edge — a list, table, card grid or form fills the width it is given,
  with no centred `max-w-*` reading column leaving a dead strip on the right.
  The horizontal edge is one token, `--page-gutter` in `styles.css` (`:root`),
  used by `ResponsivePageHeader`/`ScreenHeader`, the shared `PageBody` and
  `SettingsPanel` bodies, and `ColumnBrowserColumn`, so the header title lines
  up under the body on every screen and every page has the same gutter. Tune it
  in that one place, never per page; a hand-rolled page body uses
  `px-[var(--page-gutter)]`, never a bespoke `p-5`/`px-6`/`sm:px-6 lg:px-8`.
  `PageBody` therefore has **no** width prop — it is always full-width. The
  deliberate exceptions are the surfaces that are not reading columns and keep
  their own shell: fixed-height self-scrolling regions (chat, the knowledge
  team, boards, canvases, editors, the mailbox, the column-browser
  viewport) and true modals (the `/channels/new` compose dialog). A short-line
  form (e.g. a password field) still runs its section full-width but may cap the
  individual input with an inner `max-w-sm` — the cap is on the control, never
  the page.
- **A navigational page takes the menus' colour, not the work surface's.** A
  screen a person passes *through* — a project's Overview, reached from both
  the Projects sidebar and the Channels rail — is chrome that happens to sit in
  the content area, and it is painted as such: `.admin-nav-surface` in
  `styles.css`, applied to the host's outer `<section>` so the page header is
  painted with the body it titles rather than left as a white band above it.
  Pages that are *worked in* — boards, the docs reader, settings, chat — keep
  the white work surface, so the two kinds of screen are told apart before a
  word is read.
  The class is listed with the topbar and the sidebars in the
  `:where([data-theme="nessie"])` chrome rule, since in the default theme the
  navy palette exists only there; it carries that rule's two `:not()` guards so
  focus mode still wins, and repeats them on its own declaration, which would
  otherwise lose to it on specificity. The page is `--sb` lifted one step
  toward `--tx`: exactly `--sb` and it merges into the sidebar beside it, and
  on a theme whose menus are already white there would be no step at all.
  Cards on it lift toward `--surface-inverse` — each theme's near-white —
  because mixing toward `--tx` inverts the stack on the light themes.
  Colour on such a page is a **tone**, named for what a destination is
  (`work`, `people`, `knowledge`, `config`), never for the token it borrows:
  one `--tile` declaration per tone in `styles.css`, everything else written
  against it. Focus mode flattens every tone to `--tx3`, because a screen that
  exists to be quiet cannot have the loudest thing on it be navigation.
  The doorways themselves are **derived, never restated**: the Overview grid is
  built from `navigation/project-sections.ts` in
  `components/features/projects/project-navigation-tiles.ts`, so a section
  added to the sidebar appears on the Overview without anybody remembering it
  (AGENTS.md → "Rule zero"). Copy for a section is an exhaustive
  `Record<ProjectTileSectionId, …>`, so a new section fails to compile rather
  than rendering an unexplained coloured square. Channels and People are the
  two deliberate non-sections in that grid: Channels opens the project's most
  active room and People opens Settings › People, where the roster is
  managed; the page below no longer lists either, so the grid is where the
  Overview offers them or it offers them nowhere. Settings' blurb is written
  from what its sections hold — name and visibility, people, boards, fields,
  connected tools and computers.
- **A live thing in a tile is the live thing, scaled — never a picture of
  one.** A project's dashboards are tiles in its Overview grid, continuing the
  coloured navigation cards rather than forming a band of their own: going to a
  dashboard is navigation, so it belongs with the other places a person can go.
  Each renders `components/features/dashboards/ScaledDashboard.tsx` — the same
  `DashboardCanvas` the full page renders, through the same authenticated
  client, CSS-scaled — which is also what a dashboard posted into a
  conversation renders. There is no dashboard-shaped second implementation to
  drift, and the tile enforces the viewer's ordinary entitlement because it is
  the real thing.
  Four mechanics make that work and are easy to get wrong.
  `transform: scale()` does not change layout size, so the inner canvas is
  positioned **out of flow** — in flow, a CSS-sized frame grows to the canvas's
  full unscaled height and a tile becomes a thousand pixels tall.
  The canvas is laid out at a **page width** (`SCALED_CANVAS_WIDTH`, which is
  what picks its breakpoint — `DashboardGrid`: lg ≥ 1200, md ≥ 768, sm below)
  and then scaled, so the small one is the arrangement the person gets when
  they open it rather than a narrower one they have never seen.
  It is **fitted, not cropped**: the scale is whichever axis runs out first and
  the result is centred in the slack, so the whole dashboard lands inside the
  rectangle. A card showing the top-left corner of a dashboard is not a picture
  of that dashboard. (A conversation card keeps the other behaviour — scaled to
  width, clipped — because there it is a bounded strip, not a thumbnail.)
  And the frame takes its height from **the grid row**, never from measuring
  its own content, or the tile becomes the tallest thing in its row and
  stretches every fixed doorway beside it.
  The scaled copy is `inert` and `aria-hidden` with one button over it: the
  real dashboard is one tap away and is where every control works, and tapping
  grows it out of the tile (`docs/navigation/page-types-and-motion.md` §3).
- **A tile carries what is in it; the page below carries what a count cannot
  say.** Overview had Members on it three times — the header button, the tile,
  and a summary card — because a card was the only way a count reached the
  screen. Each tile now states its own ("12 open", "4 people", "2 channels"),
  and only where the number is *true*: a capped read knows the newest document
  but not how many exist, so Docs says `updated 2h`, and Settings has nothing
  to count. A project's computers are shared into it from an
  organisation-wide pool, so they are a section of Settings rather than a tile
  with an invented count. Nothing shows a zero — a tile still loading and a tile with nothing behind it both
  say nothing rather than "0 people".
  What is left below is the two things a count cannot say, in two columns:
  **where the work is** (`projectWorkQueue` — the reader's own open tickets,
  falling back to what nobody has picked up, then to everything open, and the
  card *names* which of the three it chose, because an unlabelled list of
  somebody else's tickets reads as yours) and **latest documents**. The columns
  are `auto-fit` over exactly two children, so they are two where they fit and
  one where they do not, never three. Each column is its own `@container`, so a
  row restacks on the column's width rather than the window's — the same
  dashboard is narrow behind a chat shell on a desktop and wide on a phone in
  landscape.
- **One sign-in surface, and it is the homepage's doorway.** The admin login
  (`/login`) and the public landing (`nessie.works`) are the same screen:
  `packages/sign-in-surface` owns the layout (`SignInSurface`), the showcase
  panel, the app-download tiles and the shared copy. A change to the sign-in
  doorway is made in the package, never by restyling one host; the landing
  imports the package's `tokens.css` for the page *around* the doorway.
  **The doorway's colours are brand, not chrome, and the package pins them.**
  `styles.css` redeclares the host's colour token names on `.signin-page` with
  the marketing site's deep-water values, so every `.signin-*` rule — and every
  admin control the login mounts inside itself — resolves to the brand, and the
  theme resumes at the first element outside. The front door is the same door
  for everyone: it opens before there is a signed-in person to have a
  preference, and letting a personal pick through repainted it (Sandstone gave
  a brown bar and brown buttons where the website has navy and blue). Geometry,
  motion and the body face still come from the host.
  The sign-in doorway uses a white header with the existing product mark and
  wordmark on the left and the language picker on the right. The headline and
  short description lead to a full-width blue sign-in button; the private-beta
  note follows the action. Desktop, Linux and Android downloads use compact
  neutral buttons below a divider. Mac architecture choices expand inline;
  More discloses the separate Mac executor and release archive. Unavailable
  platforms are omitted. These download and disclosure controls remain in
  `AppDownloads`, shared by every consumer, with geometry in `downloads.css`.
  The navy showcase remains on wide screens (`showcase.css`). Desktop hosts
  preserve `reserveWindowControls` and its 100 CSS pixel leading clearance.
  The display face is the package's self-hosted Geist. The signed-out surface
  retains its brand palette independently of the signed-in app theme.
  The landing's sign-in link is `/login?launch=sso`: the PKCE verifier is
  minted on the admin origin. The landing hands off to the admin sign-in
  screen, where a person can choose a language before opening the provider.
  The landing has content after the doorway, so it renders the surface with
  `flow`: the document scrolls past the card (the page is at least the
  viewport, not exactly it, and the column no longer scrolls inside the card).
  Those sections are the landing's own and live in `web/`, set in the same
  tokens. The admin, whose body never scrolls, never sets `flow`.

Clients' Records row uses the shared sidebar row's right-hand disclosure, starts
collapsed, and owns the lifecycle stage children directly. Default CRM stage
colours use theme tokens: lead/prospect `--info-text`, active `--warning-text`,
customer `--success-text`, partner `--thinking`, and former/other `--tx3`.
Saved stage icon and hexadecimal colour choices override these defaults;
`LifecycleStageMark` shares them across the sidebar, editor and Inbox pills.

Ticket priorities share `TicketPriorityGlyph`: Low, Medium, High and Urgent
show two, three, four and five ascending bars in the existing priority colours.
Optional board and column emoji controls share `EmojiField` and the framework
Popover with the existing emoji picker.

### One control system

The last block of `admin/src/styles.css` ("One control system") is the single
statement of how a control, a framed surface and an Admin page frame look. It
is written against the shared class names, never against a page, so a change
there reaches every section at once. A surface that must differ gets a
modifier in that block; a utility at the call site loses to these unlayered
rules.

- **Fields and dropdowns** are `.admin-input` (36px, 32px compact, 8px
  radius). Every single-value `<select>` draws the same chevron from
  `--select-chevron` at the same inset; the native arrow is off. Hover is
  `--border-strong`, focus is an `--accent` border with a 3px `--accent-soft`
  ring, on every field.
- **Buttons** are `.admin-button`: primary is the `--accent` fill, secondary
  is the page's own `--panel` with a `--sep` border and `--tx` text. Header
  actions (`.admin-page-action-*`) match them.
- **Framed surfaces** — `.admin-card`, `.record-list-frame` (`RowList`),
  `.admin-table-frame` (`DataTable`), `.admin-form-surface`,
  `.settings-group-rows` and `.admin-empty-state` (`EmptyState`) — share
  `--surface-radius` (14px). A table given a bare sentence as `empty` wraps it
  in `EmptyState` itself.
- **The Admin page frame.** The title, the tab row, the body and the footer
  share the full available width (`--admin-content-max: 100%`) and the same
  responsive gutter (`--admin-content-pad`). There is no desktop width cap.
  These screens draw no eyebrow, so the title sits at the same height on every
  page. Which routes get the frame is the Admin menu's decision, handed down
  by the shell through `components/shared/AdminContentFrame.tsx`; shared
  components never import the menu's table.
- **A setting is read and changed in its row.** `SettingsRow` puts the value's
  control at the row's end; `layout="stacked"` puts a choice shown as previews
  (the theme strip) under the row's words. A row that leads to another page is
  `SettingsLinkRow`: the whole row is the link and ends in a chevron. A home's
  child destinations are one group of those rows, never a button per row.
  Multi-field identity forms (team name/address and organisation name) use
  `settings-group-inset` with the shared `FormField` labels above their inputs.
  Do not place these forms inside a trailing `SettingsRow` control: its
  intrinsic width can squeeze the row label and push fields outside the card.
- **A record with something to change** is a `Row` in a `RowList` whose
  `trailing` holds the control — People shows each person's role as the
  dropdown that changes it. What is done rarely to a record (deactivate, hand
  over ownership) goes behind the row's one `ContextMenu` button beside the
  value, not as more buttons. `wrapTitle` shows a complete filename or path
  when it is needed for a decision; other titles keep single-line truncation.
- **Whose version of a page is showing is a `ScopeSelect`** — one labelled
  dropdown at the right end of the header's navigation row, for Personal /
  Team / Organisation. The Agents list uses a segmented `TabBar`
  (`radiogroup`) for Mine / Shared / Built-in at the top of its page body.
  Each choice owns one list and its pagination; built-ins never repeat below
  another tab.
- **A picture a person can replace** — their photo, a team's image, the
  company logo — is a `SettingsMediaRow`: the picture at 56px, what it is and
  which files it takes beside it, the actions at the row's end.
- **A dialog's panel owns its 24px padding.** The body passed to `Dialog`
  carries layout classes only.
  A modal that lays itself out (the document stream, the thought process,
  the conversation composer) takes the same frame from `.admin-dialog-panel`.
- **A dropdown on a surface with its own palette** — a chat card, the workflow
  designer's settings panel — keeps that palette and adds `.admin-select`,
  which is the shared chevron alone. A search field with a leading glyph is
  `.admin-input.admin-input-search`.
- **The header's action row is for the page's one "create" action** — New
  agent, Add member, Add a key, Connect — and a form's Save. Anything else a
  person can do on the page (Change password, Sign out, Refresh, Export, a
  switch, a link to another page) sits in the body beside what it acts on.
  The Agents home also keeps Agent Store and Automations as secondary header
  links beside New agent; the shared overflow menu preserves them on phones.
- **A single on/off setting is a `Switch`.** A checkbox is for picking items
  out of a set — row selection, a multi-pick list, a checklist, a consent tick
  in a submitted form — never for one setting that is on or off.
- **Settings save as they change; nothing needs a Save button.** Pressing a
  switch, choosing from a select, adding a chip, picking a colour is the
  change; a typed field saves when the person leaves it, presses Enter in a
  single-line field, or stops typing for a moment, and what they typed is
  flushed when the control leaves the screen. Every such write goes through
  `admin/src/hooks/useAutosave.ts` (one request in flight, later changes
  merged into the next, a refusal handed back so the control draws back to
  what the server holds) and the screen shows one `SaveStatus` line
  (`components/shared/SaveStatus.tsx`): nothing, "Saving…", "Saved" for a
  moment, or "Couldn't save · Retry". There is no Save, no Discard, no
  "Unsaved changes" note and no leave guard. An endpoint that takes the whole
  object is sent the current object; a revision guard sends the last revision
  read and a refusal reloads the live values and says "Updated by someone
  else just now"; a change that would make the object invalid (a ladder with
  no level on, a reply language the client does not speak) is held with its
  rule shown inline and sent once it holds. A document, an agent's
  instructions and a dashboard layout autosave the same way, and a version
  is minted when the person publishes, leaves, or stops for ten minutes —
  never per keystroke: the server collapses one sitting's saves into one
  version, decided from stored timestamps
  (`packages/knowledge/src/version-collapse.ts`,
  `packages/dashboard/src/services/dashboard-layout-versions.ts`). A one-field rename is inline: press the name, type,
  Enter. What keeps a button is named for what it does and never "Save":
  creating something that does not exist yet (Create, Add, Connect, Publish,
  Send, Schedule); entering a secret, which is submitted and verified whole
  (Change password, Connect HubSpot); an irreversible or consented act (the
  billing region, a purchase, a transfer of ownership, a deletion, showing
  something to everyone); editing text others have already read, which is an
  edit mode with Save and Cancel (a posted message, a comment); an
  assistant's proposal, which the person applies (Apply); a review the server
  drives (a CRM confirmation, a curation check); and the end of a gesture
  (Use photo on a crop).
- **A group's home is the page its sidebar entry is named for**, and its other
  destinations are link rows under it. Each of those pages draws a Back to the
  home in its header on a wide layout (`AdminContentFrame.useHome`), because
  the sidebar does not list them. A body that follows an Admin header without
  `PageBody` still fills the available width with the same gutter in the stylesheet.

- **Options most people never change fold away in place.**
  `components/shared/Disclosure.tsx` is the one fold — a native `<details>`
  row with the shared chevron — used inside a group for "More options". It
  never hides something a person must fill in, and it is not a second page.

### List pagination and scroll ownership

Full-page lists place `PaginationFooter` inside `PageFooter`, after `PageBody`,
so the controls stay at the visible bottom while rows scroll. `SettingsPanel`
uses its `footer` slot for the same layout. These routes declare
`fillsViewport: true` in the navigation registry so the phone shell bounds
their body and footer just as the wider layout does. `PageFooter` shares page gutters and
reserves the native dock and home clearance; the sibling body does not reserve
that clearance twice. Columns and knowledge panes expose a footer below their
own scroller. A bounded picker or a list inside a distinct subsection keeps its
pager at that owning surface’s bottom.
When a knowledge pane has both a footer and floating document actions, the
footer owns the action-bar clearance so both pagination rows stay visible.
It sets `--page-footer-extra-clearance` on the shared `PageFooter`, retaining
the direct body/footer sibling contract that prevents duplicate native insets.

A pager is drawn only when there is something to page. A list whose rows all
fit on one page has no strip at all; it stays for a single page only while the
page size is above the default of 25, so a widened list can be narrowed again.

Each owning list remembers its chosen 10/25/50/100 display size across reloads
and fresh visits, independently of other lists. `usePagedList` names a stable
`preferenceKey`; client-side lists use the same `usePageSizePreference` hook.
Preferences use the admitted server/account/organisation/team storage boundary,
never an ambient global size. A valid URL size overrides the remembered default
without rewriting it; choosing a size saves the preference and starts a fresh
cursor walk. Narrower server contracts validate both restored and requested
sizes against their supported maximum. Browser proof and the surface audit are
in [list pagination](../testing/list-pagination.md).

Feedback history is a bounded, personal organization history: it preserves
records across selected-team switches. Attachment authorization still uses the
selected team. Model pricing pages the active own and published catalogue in
one table, retaining every configured token rate. Both use deterministic
timestamp-and-id cursors and count the same authorized set they page.

Projects, Agents, Triggers and Computers indexes use bounded server pages with
stable creation-time-and-id cursors. Count and rows share a repeatable-read
snapshot. Index filters apply before counting and paging; complete selector
catalogues keep their existing read paths. Agents and Triggers use the shared
`DataTable` disclosure and preserve nested action keyboard handling. Pricing
keeps rates together in the model cell so a sidebar cannot squeeze model names
between fixed rate columns.

Complete catalogues and paged indexes share the existing authority predicates.
Agent records carry their owning team, and both reads use the shared
selected-team entitlement. Trigger reads reuse the same catalogue predicate;
Computers retain their existing membership, sharing and private-assignment
rules. Authority contracts belong to the team model and disclosure standards.

The Projects directory uses the shared table. Full entries expose its standard
detail disclosure; limited entries retain their name, description, members and
access label without a destination, row focus target or disclosure button.

Agents, Triggers and Computers keep supporting identity fields inside the main
cell at every width. Fixed secondary columns must not consume the available
content width when a tablet also shows the sidebar. Owner, trigger health and
next run, and computer scope and last seen remain readable beside the shared
detail disclosure; agent actions retain their own control column.

### Narrow content and touch actions

`PageBody` and `Section` use one shrinkable grid track. A long child must not
expand the page's minimum width before `TabBar` can measure its available
space. Headings with section actions may wrap; page gutters stay unchanged.
Billing and usage use this same frame rather than hiding overflow or creating
separate phone screens.

On coarse pointers, the shared `admin-button` and `Dialog` close control have
at least a 44px target. The close control reserves its own space beside a
shrinkable title. Inline form choices pass the existing `TabBar.touchTarget`
option, as do billing and usage filters. Desktop geometry is unchanged.

### Only older messages fold

Message text taller than 400px is folded to 240px behind a fade, with
"Show all" / "Show less" below (`CollapsibleMessageText`) — but only an
older message. The newest message in a conversation never folds, and nothing
collapses while it is on screen: a message drawn whole stays whole when
somebody writes after it, the viewer's own send included, and folds the next
time the conversation is opened. A conversation opened or reloaded draws its
older long messages folded without animating; the height animates only when
the person toggles it. Reduced motion skips the transition. Cards and
attachments never fold. `pnpm --filter @nessie/admin
test:e2e:collapsible-messages` pins it.

### Steering a working run

Where a person writes to a working agent is drawn from one predicate
(`steering-reach.ts`, `useFeedSteering`; the rule is in
[tech-and-run-budgets.md](tech-and-run-budgets.md) → "A message reaches a
working run"), and every piece reuses a part that already exists:

- **The bubble carries Pause and Stop, and nothing else.** The composer
  already on screen is how a person writes to the run, and a compact marker's
  thread opens from the root row it hangs under, so the bubble has no reply
  control of its own. A compact marker is one line at every width.
- **The line under the viewer's own message is message meta.** "Fin reads this
  at its next step" or "Fin will see this after it finishes" sits under the
  body of the viewer's own newest message in the exchange, in the row's muted
  `text-xs` meta colour (`ChannelMessageRow`'s `steeringNote`), and goes when
  the run's 👀 lands on the row or the run ends. It is never under somebody
  else's message and leaves nothing behind.
- **A row above the composer, not in its placeholder.** When the agent of a
  one-on-one room is answering in a thread, a slim row above the main chat's
  composer says "Fin is answering in a thread · Open thread" — muted words and
  an accent link that opens the thread with the caret in its composer, like
  the reply panel's "Also send to" row — and the placeholder is the plain
  "Message", because a placeholder vanishes on the first keystroke.
- **A person in the thought process.** A message the run read is a person's
  row in the dialog's timeline (`ThoughtPersonRow`): their `UserAvatar` at
  24px, their name, their words, on the `--panel-soft` tint with a `--sep`
  border, so it never reads as the agent's own thinking; a chat message's row
  carries "Jump to message" at the end of its name line. A thought steer not
  read yet is the same row with a dashed `--border-strong` frame, its state
  under the words — the bubble's dots and "Fin reads this at its next step",
  or, once the run ended first, "Fin didn't read this" and nothing to press.
- **The thought composer is named like the chat's.** Its placeholder is
  "Message Fin", and the dialog's footer status row carries one short line at
  its end, "Fin reads this at its next step · kept in its thought process",
  wrapping under the status at phone width, for as long as the composer is
  there — nothing else around it. A pasted or dropped file is not picked up.
- **The record stays reachable from what the run posted.** An agent's message
  that records the run that posted it (`metadata.postedByRunId`, read by
  `posted-run.ts`) — its reply, or the notice it left when it was stopped,
  paused, failed or waiting — carries one more button in the message's own
  action strip (`ChannelMessageActions`), after Reply: lucide's `Brain` in the
  shared `SharedActionButton`, named "View Fin's thought process"
  (`thinking.viewProcess`). A person's message and a read-only projection
  never carry it. It opens the feed's one dialog (`useThoughtProcessDialog`,
  `openPostedRun`) — live, with its composer, while the run still streams, and
  otherwise its **finished record**: every row the live dialog draws, read
  from the full log, a footer saying "Fin is no longer working on this — this
  is the complete record.", and no composer. It is the same overlay on `split` and
  `single`. While nothing is held yet it shows the shared `QueryState` loading
  line. A record the viewer may not read — the log answers 404 — says "This
  thought process isn't available to you." centred in the body, and nothing
  else: no rows, no footer.

## The help rail

An admin page that a first-time person must understand carries its help in a
rail (`components/shared/HelpRail.tsx`: `HelpRail`, `HelpRailLayout`,
`useHelpRail`), not in the page's own prose. On a wide screen
(`lg` and up) `HelpRailLayout` wraps the whole page shell: `ScreenHeader`,
scrolling body and optional `PageFooter`. The rail starts at the page's top
edge, beside the header, and scrolls independently of the body. It opens the
first time and pushes the page as it slides in and out; below `lg` it slides over the
content as a drawer with a scrim. Closing it is remembered per page
(`nessie.help.<page>` in `localStorage`). `HelpRailLayout.onOpen` contributes
the local doorway to `ScreenHeader`, which owns exactly one Help/chat action
at the far right of its title row. The measured overflow can move it into More
on narrow bars. Pressing the same action again dismisses the open Help or Chat
rail without losing the conversation or its draft. Never render another Help
button in the body or tabs.
Every admitted application screen offers Chat, including while its helper is
connecting or needs a retry; availability must never remove the doorway. The shared rail shows
the Help/Chat switch only when that page supplies written guidance. Pages
without guidance open Chat directly, without an empty Help panel. The rail is rendered once, in
whichever home the viewport gives it, so its heading exists a single time in
the document. `ComputersHelpRail` supplies only its page-specific passages to
the shared rail, rather than drawing a second rail and drawer.

The rail explains what the thing is for, who decides what, how it connects and
what the status words mean. It never repeats the page: a sentence the page
already says is not written again in the rail. Its words are the person's,
never the mechanism's (`skills/ui-design/SKILL.md` § 3). AI models is the
first page drawn this way (`ModelsHelpRail`); Computers follows.

## Catalogue surfaces

Apps and the [Agent Store](agent-store.md) share
`admin/src/components/shared/catalogue/` for shelves, grids and their search
and category controls. Their card class constants preserve the Apps markup
without adding wrapper elements. Domain actions remain in their own cards.

Compact `.admin-button` controls keep their 32px fine-pointer density and use
44px minimum targets under `(pointer: coarse)`. The coarse-pointer selector
matches the compact modifier's specificity so it also covers shared billing
and download actions; the local billing-cycle browser journey checks these
targets at phone width.
The shared `DataTable` trailing Open button follows the same coarse-pointer
target, including the width reserved for its fixed-layout action column.
Shared text inputs and selects, including compact variants, also grow to
44px on a coarse pointer. Their existing fine-pointer density stays in place;
the installation screenshot journey measures both pointer modes.

## Dashboard widgets

One card frame (`WidgetFrame`) and one renderer per widget kind draw every
dashboard widget on every surface: the dashboard page, the scaled preview in a
conversation and an embedded widget. A second card or a per-surface chart is a
defect.

**The card adapts; it never clips.** `.dashboard-widget` is a size container.
The grid decides its box and the card decides what the box has room for. The
body — the number, the plot, the rows — is the last thing to give way: the
caption goes first, then the freshness wording (its dot stays), then a number
card's sparkline, then its detail line. Thresholds are container queries in
`styles.css`, measured on the card's content box. A widget kind's minimum size
in `DASHBOARD_WIDGET_SIZES` must therefore still show its headline content.

**Freshness is the frame's.** Every card says how old its data is in its
header, and no renderer or author can remove it. The title outranks the
wording when both cannot fit.

**Colour.** Series take `--chart-1` … `--chart-8` in that fixed order
(`seriesColor`), stepped with `light-dark()` so a series keeps its hue in every
theme. The order is what keeps neighbouring series apart for colour-blind
readers, so it is never cycled or reordered: a ring with more slices than
colours folds its tail into a neutral "Other" (`--chart-other`). Status tones
(`--danger`, `--warning`, `--executing`, `--info`) say something about state
and are never used as "series four". `--accent` is a fill token the dark themes
keep too dark for a line, so a single mark with no state to report draws in
`--chart-1` (`markColor`). Text — values, labels, legends, ticks — wears text
tokens, never a series colour.

**Marks.** Lines are 2 px. A bar is at most 24 px thick with a 4 px rounded
data end, square at the baseline. An area is a wash under its line. Gridlines
are solid hairlines in `--sep`; nothing is dashed. Points and ring slices are
separated by a 2 px ring in `--panel`, not a drawn border. One series has no
legend, because the card's title already names it; two or more always have
one, whatever the author set. Every tick of one axis is written the same way
(`axisTicks`).

**Numbers.** A number card's value uses proportional figures and takes its size
from the card. Table columns and axis ticks use tabular figures. Numbers in a
table line up on the right.

**Tables.** A table fits its card: short columns keep the width their content
needs and prose columns share the rest and truncate. Narrower than its floor,
the table scrolls sideways rather than crushing every column.

**Grid.** Twelve columns from a 900 px canvas, eight from 600 px, four below.
A row is 32 px with a 12 px gap. The grid adds no edge of its own, so widgets
line up with the notes above them.

Verify a change with the local headless
[`test:e2e:dashboard-visuals`](../testing/dashboard-designer-e2e.md#widget-visuals)
journey and look at its pictures.
