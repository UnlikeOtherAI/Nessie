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
Shortcuts have a distinct icon. Removing one never deletes the project.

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
account/team boundaries, rollout sections, and iOS/Android bridge selection.
`admin/e2e/appearance/live.mjs` runs the actual settings doorway, PostgreSQL-backed
save/reload and project shortcut navigation against its own API/admin pair. It
requires an exclusive migrated database named `appearance_navigation_live`.
The shared table's existing rendering checks run locally through
`node scripts/run-tests.mjs ui test/admin-data-table-interactions.test.tsx` in admin.
No browser or React rendering tests run in CI.

Screenshot evidence is written beneath the ignored `.artifacts/appearance`
directory (or `APPEARANCE_EVIDENCE_DIR`). `APPEARANCE_BASELINE=1` captures the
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
