# Appearance and personal team navigation

Appearance is reachable from Your settings and Admin's Appearance doorway. Its
URL-backed tabs are Colours (themes, the default), Sections, and Styles
(navigation style, text size and the supported iOS Home Screen icon choices).
Browsers and unsupported wrappers explain where icon switching is available.

Sections uses the shared table without pagination. Every authorized built-in
section has its navigation icon and name, up/down buttons, and a trailing
three-bar pointer/touch/keyboard drag handle. Search participates in the desktop
rail as well as the tabs. Projects can be added through the custom searchable
dropdown in Add project, moved alongside sections and removed as shortcuts.
Shortcuts use the emoji or uploaded picture from Project settings, with a 6 px
corner link arrow. Unconfigured projects keep the standard folder. The section
table, picker, rail, browser tabs and More menu reuse the existing ProjectAvatar.
Removing a shortcut never deletes the project.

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
The WebView resolves protected project pictures with the existing authenticated
attachment cache and renders 72 × 72 PNG tab images, including the small arrow.
Only project shortcuts may carry these inline images; native validation limits
them to 48 KiB and 96 × 96 pixels. Attachment URLs and credentials stay in the
WebView. A picture change republishes the icon; a failed picture read falls back
to the emoji or folder.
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

`pnpm --filter @nessie/admin test:e2e:project-navigation-icons` exercises configured
emoji, uploaded pictures, unconfigured projects, the picker and phone More menu
at 1280/390 px. It changes an emoji through Project settings, checks navigation
updates and reload, refuses a picture read, and checks iOS/Android bridge image
updates. Use `PROJECT_ICONS_EVIDENCE_DIR` for screenshot output and
`PROJECT_ICONS_BASELINE=1` with `PROJECT_ICONS_SOURCE_ROOT` pointing to the actual
base checkout for matching Before captures. `PROJECT_ICONS_NATIVE_FIXTURE=1`
selects the same project data in the native fixture. The local XCTest journey
`mobile/test/appearance-native/NativeProjectIconsTests.swift` checks tab order,
opens the uploaded-picture project and captures the actual iPhone tab bar.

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
