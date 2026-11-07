# Startup appearance verification — 7 November 2026

Application source: `5f1376f4e5046cec1ef5985e75e7102216c2c47a`.
Browser base source: `2683d745e89fd737e30901ac142d00853a4635c4`.
Following evidence commits change screenshots and this record only.

## Browser and WebView checks on Maxis

The local headless journeys use the production providers/router and a synthetic
Alex Example session. They never sign in to a real account. Base captures ran
the actual base runtime files, then restored the implementation. Matching pairs
keep the page, synthetic account, fixture responses, theme and viewport fixed.

- `test:e2e:startup-appearance`: passed. The returning snapshot says Midnight
  and small text; the live account says Forest and large text. No content or
  authenticated avatar read starts before live session reconciliation. Theme
  and organization reads also wait for that reconciliation. Every painted
  content frame has the resolved theme/font, with no intermediate palette.
- The same journey passed team-default resolution, a required theme API outage
  and Retry, an unconfigured account inheriting the team default without stale
  preference writes, Czech before the first content frame, and a deleted custom
  choice waiting for organization metadata before resolving its fallback.
- `test:e2e:tablet-account-help`: passed at 1366 and 820 pixels. The native
  account doorway opens above docked help and its narrow drawer. Hit testing,
  initial focus, language selection, Escape, team menu and toolbar overflow
  pass. The helper stays open; a real dialog still gives help its modal layer.
- `test:e2e:tablet-sidebar`: passed for iOS/Android bridge contexts, tablet
  navigation/resizing and retained iPhone/Android-phone tab presentation.

The startup/menu PNGs show the changed WebView document, without a browser or
invented native frame. Startup captures hold the live `/me` response while
releasing appearance metadata. The former cached palette is visible in the base;
the final waiting card stays neutral. The unavailable/retry state has no prior
equivalent: the base could continue rendering provisional appearance instead.
Unchanged final pages, phone tabs and navigation steps are omitted.

## Actual iOS wrapper

The `avatar-before.png` / `avatar-after.png` pair is an actual iPad simulator
capture, not a browser frame. The same synthetic SVG picture is relayed through
the WebView. Base mobile source rejects it as a theme mark and shows AE; final
mobile source draws the green personal picture. The shared fixture and steady
Agents page are identical. Later web menu-layer changes do not alter this page
with its menus closed.
The native pair uses base mobile source `56e48b2be8cc520b91bebb2fa3948aff9db75d83`,
whose mobile inputs are unchanged in the newer browser base. Final mobile source
is unchanged from `eb9dd594600f48d41cfb6e45700f127845d34099`.

dictator reused the existing iPad Air 13 M3 simulator on iPadOS 26.5, in portrait.
Its compatible native container was built from
`a0e9d22fb5eb3d72ac6fbefd89598ac8d2e0655c`; native module inputs are unchanged.
Release Hermes bundles:

- Base fixture: `df7286642b3736ef4c88f8fc0abbcc9794d685d49a675ff7c76b23664d243945`.
- Final fixture: `4d6a5e46bf9dc8bb788deb37cf7197c9b21f951c476eb3452c5c245fa6db9739`.

XCTest `testTabletUserMenu` passed on the final source: one native top-right
account control opens Sign out and dismisses; the main sidebar remains.
Results are retained at `~/.nessie/testing/startup-appearance/ipad-menu-final.xcresult`
on dictator. Simulator landscape is not claimed.

The physical iPad Air 13 M3 on iPadOS 26.6.2 received the normal production-origin
bundle, SHA-256
`787eb0087bebe40fbce016281360ff498473b3326c8a54187a5a02ed051caa15`.
It uses the compatible standalone Release container from
`9a706a4ed5571c69070de9e5a11a4ea7a1585223`, re-signed with the existing Apple
Development identity/profile. Install, launch and strict signature verification
passed. A later live landscape capture showed the main sidebar, a single native
top bar and the actual UOA JPEG photo. Private account screenshots are not
committed. This is a development-signed device install, not a fresh Xcode app
compile or TestFlight upload. Fixture bundles were never installed on the
physical device. Temporary diagnostic bundles were replaced by the normal one.

The new hosted appearance/menu behavior still needs its admin deployment and
the existing accepted-release Update flow on a cached installation. Device
installation does not silently accept a new hosted admin release.

## Automated gates

On Maxis, with `DATABASE_URL` exported for Turbo:

- Root `pnpm lint`: passed, including translations and navigation/layer gates.
- Admin Turbo typecheck/test: passed, 3027 unit tests plus 2 archive tests.
- Mobile Turbo lint/typecheck/test: passed, 228 tests.
- Final admin lint and all named headless journeys: passed.

UI checks remain local. No Android binary/device pass, desktop rebuild or
physical-device verification of the not-yet-deployed admin change is claimed.
