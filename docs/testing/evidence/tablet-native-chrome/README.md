# Native tablet chrome verification — 6 November 2026

The paired PNGs show the actual Nessie native wrappers, using the local synthetic
Alex Example account at `/admin/agents`. No browser frame is substituted.

Before application source: `520d321cd19ac19d3292aeaa1abaae38f8f12a4c`.
After application source: `d43a8ba9fdc419bf32355968c8d2efa7ec7b056a`.
Later changes add test assertions, evidence and a comment; application behavior
is unchanged. Base captures temporarily used the base admin and mobile source,
then restored the final source. Both versions use the same HTTP fixtures,
theme, account, device and screen dimensions.

## Native runtime checks

| Host / device | Flow | Result |
| --- | --- | --- |
| dictator / iPad Air 13 M3, iPadOS 26.5, 1024 × 1366 points | Agents; one native account control at top-right; open account menu; Sign out; dismiss | Passed, XCTest `testTabletUserMenu` in `ipad-portrait-final.xcresult` |
| dictator / iPhone 16 Pro Max, iOS 26.5 | Existing native Projects tab remains near bottom | Passed, XCTest `testPhoneTabs` in `iphone-final-revision.xcresult` |
| Maxis / Android 15 API 35 tablet, 2560 × 1600 pixels at density 320 | Landscape and portrait; sidebar; single native top-right account button; status setup and Sign out; dismiss | Passed through adb taps, UI hierarchy inspection and screenshots |
| Maxis / Android 15 API 35 phone, 1080 × 2340 pixels at density 420 | Existing bottom native tabs; tap Projects; empty project list opens; Projects selected | Passed through adb taps and UI hierarchy inspection; bridge reports `phone`, `tabs`, no rail |

iPad landscape is **not verified**: this reused simulator/container remained
portrait after XCTest requested landscape. The strengthened frame-size
assertion failed; earlier portrait images labelled landscape were discarded.
The committed iPad images cover portrait only. Android native rotation and the
headless browser's landscape/narrow/keyboard-height flows passed. Physical
iPads and Android devices were not exercised.

## Candidate provenance

iOS reused a compatible simulator native container built from
`a0e9d22fb5eb3d72ac6fbefd89598ac8d2e0655c`; no iOS native module inputs changed.
Its executable SHA-256 is
`f73768ae4f883b1250f1e602e686c1df308b3210f8c1a4d4f89e5b3064542b4e`.
The current application JavaScript was exported as a release Hermes bundle,
SHA-256 `f06f0ac994c4a2949d295b22924292140f0b41a271023346599ca415af28965e`.
The candidate's app-bound domain permits only the local fixture for this test.
This does not claim a fresh Xcode application build or a signed release.

Android was compiled on Maxis with the pinned Gradle 8.14.3 wrapper, using a
short drive alias for CMake. Expo exported the current release Hermes bundle
from the physical checkout; a local Gradle init action copied the verified
bundle/assets into the bundle task's declared outputs. The packaged
`assets/index.android.bundle` SHA-256 matches the export:
`93560dc8504e9e3a0aa90dde2a35847c41a53df8bce16617ca687df15512deeb`.
The 32,213,587-byte x86_64 APK SHA-256 is
`c924d8fd3fcd5c02e65e5d25274e09e8d72ab17d6be8e577d947315bdd11a9dc`.
`apksigner verify` passed with the existing Nessie certificate SHA-256
`b6232d205d9b191f6a9474cf899183aa313d1873e89c1ddc273a1306ff088870`.
Both candidates use loopback fixture port 6518 and must never be distributed.

Native results and candidates remain outside the checkout under
`~/.nessie/testing/tablet-native-chrome` on dictator and Maxis.

## Portable checks on Maxis

- `pnpm exec turbo run lint typecheck test --filter=@nessie/admin --filter=@nessie/mobile`
  with `DATABASE_URL` exported: 50 tasks passed; admin 3001 unit tests plus
  2 archive tests, mobile 227 unit tests.
- `pnpm lint`: passed, including translations and navigation gates.
- `pnpm --filter @nessie/admin test:e2e:tablet-sidebar`: passed headless for
  iOS/Android bridges, tablet account action, section navigation, resizing and
  unchanged phone chrome.
- Admin production build: passed its bundle budget. It was used only for
  native-cache fixture validation, not as the development server.

No UI suite runs in CI. Desktop and browser-only phone appearance are unchanged,
so there are no screenshots of those unchanged surfaces in the PR.
