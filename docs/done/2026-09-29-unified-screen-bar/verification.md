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

The native implementation passed mobile lint and typecheck, 197 unit tests with
zero skips, and iOS/Android Expo exports. Debug native compilation passed on
dictator: Xcode Simulator and local Android Gradle `app:assembleDebug` with two
workers. Android reused the existing SDK and Android Studio Java described in
[the mobile guide](../../running-the-apps/mobile.md#existing-android-toolchain-on-dictator).
Ubuntu was unreachable during this run, so no Linux Android build is claimed.

The web foundation passed its Turbo unit suite, shared-package checks, layer
gate, typecheck and the page-header visual suite. The integrated browser,
native runtime and CI results are recorded here before final delivery.

These checks do not establish a signed release on a physical device or a
production promotion. Signing variables were unavailable for a release build.
