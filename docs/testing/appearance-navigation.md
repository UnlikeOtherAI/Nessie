# Appearance and personal team navigation

Appearance is reachable from Your settings and Admin's Appearance doorway. Its
URL-backed tabs are Colours (themes, the default), Sections, Styles
(navigation style, text size and the supported iOS Home Screen icon choices)
and Agent portraits (`?tab=portraits`), described below.
Browsers and unsupported wrappers explain where icon switching is available.

Sections uses the shared table without pagination. Every authorized built-in
section has its navigation icon and name, up/down buttons, and a trailing
three-bar pointer/touch/keyboard drag handle. Search participates in the desktop
rail as well as the tabs. Projects can be added through the custom searchable
dropdown in Add project, moved alongside sections and removed as shortcuts.
The table, picker and navigation use the saved project picture or emoji. A small
6 px corner arrow marks shortcuts; an unconfigured project uses the standard folder.
Shortcuts show the project's picture or emoji, or a folder when neither is set.
Project settings → General offers the same personal shortcut choice through its
Add to sidebar/tab bar switch. Removing one never deletes the project.

The account holds only product preferences: `navigationSections[teamId]` is an
ordered list of section keys and `project:<uuid>` references. Each person has
their own order in each team, shared across devices. No UOA-owned identity or
membership data is copied. New sections append after saved choices; rollout
gates still apply, and unavailable or archived projects do not render. Reordering
retains hidden rollout sections while discarding unavailable project references.

`PATCH /api/auth/me/navigation-sections` requires the selected team id and a
bounded unique order. It checks project access through the same selected-team
reader as the Projects list. Other teams, private projects without access and
archived projects are refused. The generic preferences PATCH cannot write the
navigation map. Both writes merge against the current PostgreSQL row, so another
device's preference update cannot erase a team's order. Failed saves restore the
saved order and offer Retry immediately above the table.

The web rail, browser tabs and native overflow share the resolved item list.
The provider-layer `useSectionFeatures` composes the authorized Projects reader
with account/team preferences and the pure navigation policies.
Browser and native shortcut taps share the phone history policy: reselecting the
project home does nothing; reselecting from a descendant pops to the existing
home or replaces the descendant. It never pushes home above the departed detail,
so browser Back cannot reopen that detail after reselection.
Wrappers advertising `navigationTabs: true` consume the validated
`nessie:navigation-tabs` message, including translated titles and fixed internal
destinations. Native selection follows the stable section/project key when an
order changes. iPhone keeps the first four items plus More; Android uses the same
overflow when more than six destinations exist. Tablets use the shared web rail.
Sign-out retires the native list. Older installed wrappers retain their fixed
tabs and the settings explain that a native app update is needed.

## Focused verification

On an isolated migrated PostgreSQL database, export `DATABASE_URL` and `TZ=UTC`,
then run `pnpm exec turbo run test:appearance-navigation --filter=@nessie/api
--filter=@nessie/admin --filter=@nessie/mobile --filter=@nessie/schemas
--concurrency=2`. The database test proves simultaneous writers wait on the same
locked account row before releasing them. It covers user/team isolation,
project admission, removed preferences and concurrent independent saves. Schema,
ordering, native message validation, project selection, overflow and sign-out
tests run in the same gate. Run the changed packages' lint and typechecks and
`pnpm lint:translations` too.

Run `pnpm --filter @nessie/admin test:e2e:appearance` locally and headless on a
free `NAV_E2E_ADMIN_PORT`. It covers desktop/phone tabs, pointer and keyboard
ordering, saving/reload, save failure/retry, the project picker, shortcut removal,
account/team boundaries, rollout sections, and browser/iOS/Android bridge shortcut
reselection with browser Back. The ledger gate also covers replacement without a
home predecessor, query/hash state and switching between project shortcuts.
`admin/e2e/appearance/live.mjs` runs the actual settings doorway, PostgreSQL-backed
save/reload and project shortcut navigation against its own API/admin pair. It
requires an exclusive migrated database named `appearance_navigation_live`.
The shared table's existing rendering checks run locally through
`node scripts/run-tests.mjs ui test/admin-data-table-interactions.test.tsx` in admin.
No browser or React rendering tests run in CI.

`pnpm --filter @nessie/admin test:e2e:project-navigation-icons` checks the configured
emoji, uploaded picture, default mark, picker and phone More menu at 1280/390 px.
It changes an emoji through Project settings, checks immediate navigation updates
and reload, refuses an image read and checks iOS/Android bridge image updates.
Use `PROJECT_ICONS_EVIDENCE_DIR` for captures and `PROJECT_ICONS_BASELINE=1` with
`PROJECT_ICONS_SOURCE_ROOT` pointing to the actual base for matching Before images.
`PROJECT_ICONS_NATIVE_FIXTURE=1` selects the same projects in the native fixture;
`mobile/test/appearance-native/NativeProjectIconsTests.swift` opens the picture
project and captures the real iPhone tab bar.
When switching native fixture builds, list the previous static bundle roots in
`TABLET_NATIVE_ARCHIVE_DIRS` (the host's path delimiter). This retains immutable
objects for an already accepted release, matching hosting. Accept the fixture's
Update prompt before capturing the new build; do not clear the app's saved cache.

Screenshot evidence is written beneath `~/.nessie/testing/appearance-navigation`
(or `APPEARANCE_EVIDENCE_DIR`) and attached to the PR rather than committed.
`APPEARANCE_BASELINE=1` captures the
actual base Appearance page at the same widths and default theme. It is a
capture mode, not a regression pass. Record installed native-container provenance
separately from the JavaScript revision for any native runtime check; source
typechecks and bridge serialization alone do not establish native rendering.

The real iOS journey uses `APPEARANCE_NATIVE_FIXTURE=1` with
`mobile/test/tablet-native/server.mjs`. Forward its loopback port to the Mac and
export the current mobile bundle against that origin as described in
[tablet verification](tablet-sidebar-navigation.md). Generate the local XCTest
project with `node mobile/test/tablet-native/create-ios-project.mjs <output>
mobile/test/appearance-native/NativeAppearanceTests.swift`, then run
`NativeTabletTests/testAppearanceNativeTabs` on an existing compatible iPhone
simulator. It changes the order through Appearance, inspects the actual native
tab positions, adds and moves a project shortcut, and opens it. This fixture and
runner are local-only and are never packaged or published.

## Verification recorded on 7 November 2026

The Appearance presentation was captured at `a5ee8788be6ebb6f29243c5bdd0e840f65fcaab5`.
Later commits move composition to its allowed provider layer and extend the shared
tab-reselection policy to project shortcuts without changing the rendered output.
Maxis passed the four-package
focused Turbo gate against an isolated PostgreSQL database, the admin/mobile/schema
ordinary unit suites, changed-package lint and typechecks, translations, navigation
gates and the shared table's two rendering checks. Headless Chromium passed the
1280/390 Appearance journey, the real PostgreSQL-backed settings doorway and
shortcut journey, and the existing mobile navigation journey in all seven locales.
The live journey resets only its exclusive test account through the supported API
before repeating the save/reload flow.

The shortcut-reselection regression was reproduced in the phone browser: returning
home from a nested page increased history length from four to five. After the fix,
the 21-test focused admin gate and the headless browser/iOS/Android bridge journeys
passed. Reselecting project home does nothing; reselecting a descendant returns
home without a new history entry, and browser Back returns to Channels. Native
bridge entry points were exercised in Chromium for this follow-up; the simulator
results below cover the earlier native tab rendering and shortcut-opening journey.
After integration with current main, the admin focused tests/typecheck, full
repository lint and Appearance browser journey passed again. The PR attachments
retain the same rendered Appearance states, and the repository screenshot gate passes.

On dictator, an existing iPhone 16 Pro Max simulator running iOS 26.5 passed the
standalone XCTest journey at verification revision `f012876d42`: one test, zero
failures, 39.680 seconds. It inspected native tab positions after a move, added and
moved Website launch to the first position, opened it and found the project's Docs
tile. The compatible build-25 simulator container's executable SHA-256 was
`f73768ae4f883b1250f1e602e686c1df308b3210f8c1a4d4f89e5b3064542b4e`;
the task's exported iOS JavaScript SHA-256 was
`849db96d7b97b452f02821583c032ddb741c6717f1adf61df945b49cb041aea9`.
The previously installed simulator app was restored afterwards.

On Maxis's existing Android 15 emulator, the local candidate inherited the order
saved by the iPhone and a Channels move changed the actual native tab positions.
Its compatible native container came from `02b5acd90951e867053bda5105be6adb29d6b9b5`;
the task-bundle APK SHA-256 was
`149c4eb707ba1ec0ed56c67a6d670d7bb5aaaa9246cc620d3fa29ba391c0df6f`.
After the fixture server restarted, the final Android shortcut/overflow rerun
remained on connection recovery; those Android interactions are not claimed as
passed. Initial system permission and unresponsive-app prompts also needed
handling. Neither platform candidate is a redistributable release: both point at
the loopback-only fixture. Physical devices and a release installation were not
tested.

The PR's 19 attached PNGs cover only visibly changed states.
Web Before images are the actual base revision `1a74bc3ff5c12ea78caa673d4d0b6aee5678a5ce`,
with matching widths and default theme. Sections, picker, save failure and shortcut
states have no prior equivalent. Native images show the new personal order and
shortcut state, not an alleged base screenshot.

The visual review prompted the app-icon explanation, the save status above the
table, explicit saved-order restoration wording, distinct shortcut icons, the
all-projects-added explanation, consistent Docs labels, a desktop Search doorway
and removal-button tooltip. The shared anchored dropdown remains the requested
custom HTML selector; selecting an option closes it and exposes Add shortcut.
Existing theme-label clipping and shared card/table headings were left unchanged.
The final review inspected all 19 images and found no blockers. Platform-specific
shortcut symbols and the shared autosave spacing remain as captured. Long browser
tab labels already use ellipsis and cause the bar to offer More when needed.

## Project picture follow-up

At `625c755d0b`, Maxis passed the 50-task admin/mobile lint, typecheck and focused
navigation gate, the bounded project-image parser tests, translations and the
navigation-surface gate. Headless Chromium checked saved emoji, uploaded pictures,
default folders, picker options and More at 1280/390 px; changing an emoji through
Project settings refreshed navigation immediately and after reload. A refused
picture read fell back to the folder. The existing project-shortcut journey also
passed on desktop, tablet, browser phone and both native bridge variants.
The final palette adjustment at `e4187a342b` passed admin/mobile lint and
typechecks. Both native bridge variants also republished the default folder PNG
when System appearance changed from light to dark.

The iPhone 16 Pro Max simulator on dictator (iOS 26.5) passed the local XCTest
journey with the final admin bundle, including selecting the picture project.
Its native container was built locally in Release from `9e84cb017b`; its native
inputs, including the original-colour UIImage patch, match the integrated main.
Executable SHA-256: `e015216b30aef84c4aa0d098771e21070e8eff419151082450ed0f5004a3c4a4`.
Mobile JavaScript SHA-256: `3d376eddfa0cd49caf097f9b7c19d771407b91aa8cef2c250f11e335f2b520a2`.
The saved fixture release recovered after its immutable objects were retained;
the supported Update action loaded the new release without clearing app data.

Maxis's existing Android 15 emulator also displayed the final emoji, uploaded
picture and default folder with small arrows. Selecting Design system opened
the project and kept its picture in colour. The compatible native container
came from `02b5acd90951e867053bda5105be6adb29d6b9b5`; the final local APK SHA-256
was `737cef4dde8aed32f610fb61c7f88e626bba881cd93680858c58eb0b4f9376f9`.
Its JavaScript SHA-256 was `bf80fd97275164246da1ef85ffccad9c35e29fda566f51fcc08c2a5d504ad5ba`.
The existing Android signing certificate was verified. A cached-fixture Update
attempt timed out, so the final comparison used independent loopback origins;
Android update recovery is not claimed. No emulator restart or app-data reset
was used to obtain the captures.

The final Sections-table baseline correction passed the browser journey and
the iOS XCTest journey at `2c20565aec`. Android's icon code is unchanged from
the verified candidate, but its cached-fixture update timed out again, so a
final Android table-alignment recapture is not claimed. The PR uses matching
web and iOS pairs. A repeat Android bundle preparation/install command was
blocked by automatic approval review; the supported Update flow was tried
instead. The previous iOS simulator app was restored after verification.

Before captures use actual main `fb8e7bf570` with matching fixture projects,
themes and viewports. The visual review prompted normal-sized More icons,
larger navigation emoji and darker default folders. The link arrow remains 6 px
as requested. Picker options have no shortcut arrow until added to navigation.
The shared icon library owns the 6px badge geometry. Its guard and the project
avatar guard are included in the 26-test Appearance gate. The library migration
preserved the reviewed web pixels; the desktop picker comparison differed only
by one RGB level on its focus border. Native bridge journeys sample the emitted
PNG's badge background and arrow against the active theme tokens after choosing
System light/dark and an uploaded custom palette on both iOS and Android.
Shared geometry lives in a data-only library module, below both renderers.
Repository lint passed all 50 tasks, including the import-layer guards; the
focused gate and typecheck passed all 31 tasks after this extraction.
These are local fixture candidates, not distributable releases. Physical devices
and release installations were not tested.

## Agent portraits

Agent portraits is the one Appearance tab that is the team's rather than the
person's: the style the working team's agent portraits are drawn in
(`agentAvatar.style`, [scoped settings](../standards/scoped-settings.md)). It
is one page for everybody. An organisation owner or admin chooses from five
house styles, each shown as two example portraits on two tile colours, or
Completely Custom, which is saved once it has a description. The same person
sets the organisation's style and the switch that makes it the only one, under
the team's. Anybody else sees the style in force, greyed, and whom to ask.

Its doorways are the agent avatar dialog, which names the style a drawing
will come out in, offers another house style for that one portrait, says a
drawing is charged to the team and links to the tab; and the Agents row on a
team's Overrides tab.

After a change, the tab offers to redraw the team's existing portraits
(`GET`/`POST /api/agent-portraits/redraw`): how many switch to a ready-made
portrait for free, how many are drawn new and charged to the team, and how
many uploaded pictures are kept. The offer is on screen only while portraits
are out of style or a redraw is running.

`pnpm --filter @nessie/admin test:e2e:agent-portraits` draws the tab and the
dialog over mock data (`admin/e2e/agent-portraits/`) at 1280 and 390 px in a
light and a dark theme, and checks the choice, the held Custom, the redraw
offer and the inert reader and locked views. Pictures go to
`PORTRAITS_EVIDENCE_DIR` or `.artifacts/portrait-style-ui`. Local only.
