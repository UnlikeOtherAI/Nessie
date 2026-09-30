# Unified screen bar delivery

The approved descriptor is implemented in `packages/screen-bar`. Page, panel
and column headers enter through `ScreenHeader`, stack fallback headers through
`NestedStage`, and the native split shell through `AdminShellLayout` with the
reserved `shell` layer. Web and native renderers consume the same item kinds,
named icons, states and keyed action model. Closures remain in the live web
store; disabled, missing and retired items cannot dispatch.

Native iPhone and Android phones keep one band after authentication, including
compose. Their web headers are hidden while their accessible headings remain.
The Channels root declares Recent channels, Alerts, Focus and Account; other
phone roots omit Focus. The floating creation control belongs to the visible
Channels menu. Split native layouts keep their web column headers and publish
one shared shell row with history, Recents, Search, Help, Alerts, Focus and
Account. The desktop shell keeps the web renderer.

The old iOS bar types, direct pane publishers, separate tablet toolbar message,
duplicate phone browser root header and legacy bar action globals are removed.
The wire has one shape, without a version or capability negotiation. JSON
Schema checks structural validity and at most one primary item; the shared
parser additionally enforces unique item and menu-entry identifiers.

Page titles use the compact shared title token (15px by default) and native
titles use 15 points. The source freshness and repair menu owns its query and
actions in `useProjectBoardSourceMenu`, keeping `ProjectView` below 500 lines.

## Verification

Integrated Turbo lint, typecheck and test passed: 2,953 admin tests, 198 mobile
tests and four shared contract tests, with zero failures or skips. Full root
lint passed all 44 tasks. Every changed code file is below 500 lines.

Headless browser verification passed the screen-bar fixture at 1280/390px,
the page-header theme and pointer-size fixtures, all 31 real-database native
bar checks, all 25 navigation journeys (including focused reruns), the overlay
suite, all nine Android dock checks and the 22-menu before/after comparison.
The real journeys include native shell Search, single/split rotation, keyed
Back, Knowledge stages and canonical account menus. Chromium and WebKit both
passed the iOS gesture lifecycle. Screenshots were visually inspected.

Native compilation passed on dictator: Xcode Simulator and local Android
Gradle `app:assembleDebug` with two workers. Both platform Expo exports passed,
including the final Android bundle. Actual iPhone Simulator rendering covered
the Channels root, detail, More and a checked/disabled menu; actual iPadOS 26.5
rendering covered the split shell, rotation, Recent channels navigation and
retained web column headers. Android emulator rendering covered the root and
detail. These fixture screenshots live outside the disposable worktrees.

The iOS Release build bundles JavaScript and passes strict signature
verification. Its Apple Development profile includes the connected iPhone
16 Pro Max and iPad Air 13-inch. Device installation and foreground launch
are verified after the matching hosted admin is promoted; a simulator image
is not physical-device proof.

Android reused the SDK and Android Studio Java described in
[the mobile guide](../../running-the-apps/mobile.md#existing-android-toolchain-on-dictator).
Ubuntu was unreachable, so no Linux build is claimed. Android release signing
variables were unavailable, so no signed Android physical-device release is
claimed. iPadOS 27 rejects the existing app's scene lifecycle at startup; the
bar runtime verification used the supported 26.5 runtime.

The twelve required CI and Desktop CI checks gate PR #1020. A successful build
or merge alone does not prove production promotion or a physical-device launch.
