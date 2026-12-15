# Builds & releases — desktop bundles, signing, lint gates, migrations

Native CI and automatic Windows publication use the same component input filter;
API/admin-only changes, unrelated lockfile records, test commands, documentation
and other platforms' packaging keep existing native artifacts. Dependency and
configuration comparison follows [verification scope](testing.md#verification-scope).

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches builds, packaging, or migrations rather than
loaded into every session. `AGENTS.md` → "Workflow" carries the one-line
summary and points here; **this file is the rule.**

## Windows signing from Minis through SSH

UnlikeOtherAI's existing Azure Artifact Signing publisher and certificate
profile are also the public executor's Windows identity. The new repository
contains the same non-secret endpoint, account, profile and expected signer
EKU variables; it receives no copied Azure token or Nessie federated credential.

Windows Web Account Manager can reject an SSH logon with `ERROR_NO_TOKEN`
even while the person's desktop session has a working Azure CLI sign-in.
Do not infer an expired account from that error. Run the lightweight signing
step in the existing interactive Minis session, with a hidden process and a
dedicated ignored artifacts directory. A one-shot task must run as that same
local person and be removed only after its result has been recorded. Preserve
the unsigned input and verify its source SHA and digest before signing a copy.
Use the installed PowerShell executable's real path when its WindowsApps
execution alias cannot run over SSH. Native compilation stays on Maxis.

The signed output still needs the exact legal publisher, timestamp,
profile-specific EKU and independent `signtool verify /pa /all /tw`, then a
verified SHA-256 after transfer. This path proved signing the public source's
native helper; it does not establish MSI installation, runtime custody or an
automatic update journey.

## Desktop bundles

- **Verification is scoped to the current task's changed component.** Native
  app builds, installer compilation and device installation are required only
  when that component's own source or build inputs changed, or the user
  explicitly requests the build. Server/agent changes and new Turbo test tasks
  do not require building unchanged apps. Required CI jobs report explicit
  successful skips; see [verification scope](testing.md#verification-scope).

- **An embedded desktop build is a verification artifact and must never be left installed as somebody's daily Nessie.** Embedding freezes the admin at build time and gives it no way to discover that: it serves its own `index.html` from `tauri.localhost`, so `admin/src/lib/build-freshness.ts` can never observe a changed asset signature, and the direct updater is a CI-only Cargo feature. Against a continuously deployed API, the first additive field the control plane projects is refused by the frozen bundle's strict response schemas and takes a whole screen down — which is exactly how the executor access-management surface disappeared when `workspaceFolders` began arriving on descriptor revisions. Daily use installs the CI release, which loads the hosted admin and self-updates. When an embedded build is handed to somebody, say in the same breath that it is temporary and what to reinstall afterwards.
- Desktop installable builds that embed local admin changes must build admin with `VITE_API_BASE_URL=https://api.nessie.works`, `VITE_ADMIN_PUBLIC_URL=https://app.nessie.works` for portable debug login codes, and Tauri with `--config '{"build":{"frontendDist":"../../admin/dist"}}'`. `https://app.nessie.works` is the admin web origin, not the API origin; using it as `VITE_API_BASE_URL` leaves login stuck at "Loading providers...". Executor invitations use `NESSIE_API_PUBLIC_URL` or `VITE_API_PUBLIC_URL` when set, otherwise this API base; Vite serve alone defaults them to the local API. See [docs/running-the-apps/overview.md](../running-the-apps/overview.md).
- Mac App Store/TestFlight builds use `pnpm --dir desktop run tauri:build:appstore`, a Mac App Store Connect provisioning profile supplied through `NESSIE_DESKTOP_APPSTORE_PROFILE`, `NESSIE_DESKTOP_SIGNING_TEAM_ID`, and an `APPLE_SIGNING_IDENTITY`. The store configuration is sandboxed and deliberately excludes the packaged executor runtime; the Developer ID build remains the executor-capable distribution. See [docs/running-the-apps/overview.md](../running-the-apps/overview.md).
- **The Nessie Computer menu bar DMG and Desktop DMG must be installable with no bypass at all.** `executor/packaging/macos/build-dmg.mjs` signs it with the `Developer ID Application` identity in `NESSIE_EXECUTOR_SIGNING_IDENTITY` for the team in `NESSIE_DESKTOP_SIGNING_TEAM_ID`, notarizes app and image with `notarytool` (an App Store Connect key — `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_PATH` — or `APPLE_ID` with `APPLE_APP_SPECIFIC_PASSWORD`), staples both, and proves the result with `spctl`. A host with no certificate may build only the `UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL` image, which the release workflow can neither produce nor publish; there is no degrading in between. Desktop and executor share the inside-out signer in `executor/packaging/macos/sign-app.mjs`. Recipes, every environment variable, and the refusals: [docs/running-the-apps/executor-menu-bar-macos.md](../running-the-apps/executor-menu-bar-macos.md).
- **Nessie Desktop's Developer ID build nests the executor menu bar app** at `Contents/Library/LoginItems/Nessie Executor.app`, so a Mac with Desktop installs nothing extra to become an executor. `bundle.macOS.files` resolves its keys against the bundle's `Contents` directory, and the entry lives in `desktop/src-tauri/tauri.executor-menubar.conf.json`, which only `tauri:build:executor` passes. **Signing is inside-out:** `desktop/scripts/prepare-executor-menubar.mjs` seals the nested app with its own entitlements *before* Tauri seals the enclosing bundle, and the whole thing is notarized once as Desktop. Never `codesign --deep` the outer app to cover it — that applies Desktop's entitlements to the helper. The sandboxed Mac App Store build keeps `bundle.resources: []` and is never handed the nesting configuration, so it cannot gain the executor through a config merge; `desktop/src-tauri/src/lib.rs` asserts that split. The signed direct-download Desktop DMG packages its executor runtime and uses the separate menu bar installer for that console; the dedicated `tauri:build:executor` recipe nests the helper.
- **Downloads are released per component, only when the component changed.** `scripts/release-components.mjs` says what each component (desktop, executor) is built from and numbers builds `MAJOR.MINOR.<main first-parent count>`; `windows-edge.yml` republishes a component's rolling `-edge` pre-release only when its inputs changed. When the executor starts bundling another workspace package, its inputs grow in the same change — the script's test fails until they do. The model and the stable half still to build: [docs/plans/2026-09-26-component-releases.md](../plans/2026-09-26-component-releases.md).
- **macOS release-signing policy:** Never build, sign, install, or present an ad-hoc-signed macOS bundle unless Ondrej explicitly asks for an ad-hoc build. A distributable build or any build intended to test executor controls must use the configured `Developer ID Application` identity, `--options runtime`, and the matching `NESSIE_DESKTOP_SIGNING_TEAM_ID`. Before installing it, verify `codesign --verify --deep --strict` and confirm both `Authority=Developer ID Application:` and the expected `TeamIdentifier`. If that certificate or private key is unavailable, report the blocker and leave the currently installed app intact; a Mac App Store/TestFlight certificate is not a substitute because it deliberately omits the executor runtime.
- **Windows release signing is keyless and profile-pinned.** GitHub Actions impersonates `nessie-github-signing` through an environment's immutable OIDC subject: a `vX.Y.Z` release tag signs in `direct-download-release`, behind a release owner's approval, and `main` itself signs in `windows-signing`, which deploys only from `main` and needs no approval, so every merge that changes a Windows download is signed and published by `windows-edge.yml`; no other source joins either environment, and no client secret exists. Azure renews Artifact Signing leaf certificates daily, so runtime provenance and CI pin the durable profile-specific EKU plus the legal subject, never a leaf thumbprint. Never pin the shared Public Trust marker `1.3.6.1.4.1.311.97.1.0` — every Artifact Signing customer carries it, Node's own `node.exe` included — and `nessie-windows-provenance` refuses it as a pin. The command, variables, and verification flow live in [Windows Desktop](../running-the-apps/windows-desktop.md).
- **The executor MSI seals its signed launch consumers into the runtime manifest.** After signing and staging the service and tray, `launch-consumers.mjs` records their final SHA-256 values in `windowsLaunchConsumers` with protocol version 2. Windows personal activation pins those exact executable bytes as well as the signed native helper and protected runtime; an older signed launcher or a manifest without this consumer evidence refuses. Unsigned development packages remain ineligible. See [runtime custody](../executor-protocol/managed-runtime-custody.md).
- **The packaged Node runtime ships as `nessie-executor-runtime` (`nessie-executor-runtime.exe` on Windows), never as `node`.** People clear a loaded machine by stopping every `node` process (`taskkill /IM node.exe`, `Stop-Process -Name node`, `pkill node`), and an executor daemon called `node` died with the dev servers and stayed down. The name is the runtime manifest's `nodeExecutable`: `executor/scripts/prepare-runtime.mjs` is its only producer, and every reader — the CLI's `runtime-integrity.ts`, the Windows service and tray (`windows-common`), the desktop companion and the menu bar app — accepts exactly these two names and refuses `node`. The daemon's own children start from `process.execPath`, so they carry the name too, and the daemon launches its built-in coding-sessions bridge on the runtime that is serving (`withBridgeOnRuntime`), because a pairing stores the runtime path it was configured with and an update or a moved app replaces it. On Windows the file keeps Node's upstream Authenticode signature, so the release signature gate exempts it from Nessie's publisher pin by this name and checks its upstream signature instead.
- **Windows desktop installer languages follow supported Nessie UI locales.** WiX emits one MSI for each supported culture (`en-US`, `cs-CZ`, `de-DE`, `fr-FR`, `it-IT`, `es-ES`) using `desktop/src-tauri/windows/wix/locales/*.wxl`. Tauri's WiX bundler does not support an `en-GB` culture, so the `en-US` MSI is the English installer for both English app locales. NSIS emits one multilingual setup executable with English, Czech, German, French, Italian and Spanish, and a language selector; its single English installer language likewise serves both English app locales. The generic `Nessie-Windows.msi` release and edge download is explicitly the `en-US` MSI; both stable and edge releases also publish five named MSI assets for Czech, German, French, Italian, and Spanish. Tauri has no per-culture override for Windows binary version metadata: its Windows resource build writes one neutral-language version resource, and the app's `productName`/descriptions are scalar configuration values. The generated NSIS version resource uses the stable product name, while WiX's stock product and shortcut names also use that identity. These fields are not localized; changing the product name per locale would alter install identity and upgrade behavior. Keep new installer UI copy in the locale files, and update the Czech NSIS custom language file when Tauri adds message identifiers. Windows desktop CI validates all six WiX/MSI cultures and builds the unsigned NSIS artifact; release signing remains confined to the existing protected workflows.

Mac dictation hosts embed a distribution profile authorizing
`iCloud.com.unlikeotherai.dictation` and production CloudDocuments. Tauri's macOS
bundle hooks validate the app ID, team, expiry and capabilities before copying
the profile into the bundle. Direct Nessie takes `NESSIE_DESKTOP_ICLOUD_PROFILE`;
standalone Dictation takes `NESSIE_DICTATION_ICLOUD_PROFILE`; the store variant
retains `NESSIE_DESKTOP_APPSTORE_PROFILE`. The shared preflight is
`native/dictation/scripts/prepare-apple-profile.mjs`. Missing or incompatible
profiles stop packaging. Cargo compile-only checks and non-Apple bundles do not
run this preflight.
Nessie desktop profiles also authorize Associated Domains for
`app.nessie.works` and `*.nessie.works`. Enable Associated Domains on the
work iOS App ID and the two desktop distribution App IDs, then refresh their
profiles before packaging builds with [native links](../navigation/native-shell.md#native-links-and-account-consent).
The direct Mac release workflow decodes the protected
`MACOS_DESKTOP_ICLOUD_PROFILE_BASE64` secret into a runner-only profile.
On dictator, set `NESSIE_DESKTOP_ICLOUD_PROFILE` to
`$HOME/.config/unlikeotherai/signing/nessie/Nessie-Desktop-Developer-ID.provisionprofile`.
Apple lists it as **Nessie Desktop Developer ID** under `com.unlikeotherai.nessie.desktop`.
When renewing it, use the existing Developer ID Application certificate and
`iCloud.com.unlikeotherai.dictation` container. Update the local copy and the
`direct-download-release` environment secret after the profile passes preflight.
The desktop passes its own entitlements to the shared inside-out signer;
executor helpers retain their narrower entitlements. Final bundle signing must
not replace the desktop's iCloud or microphone capabilities with helper policy.

## Hosted admin diagnostics

The hosted admin's `VITE_SENTRY_DSN` is baked into its image at build time from
the `NESSIE_SENTRY_DSN` GitHub Actions secret. The same argument is supplied to
both CI's image build and Deploy's legacy fallback, so an exact-SHA image keeps
the same error-reporting destination. A manual Compose build reads
`NESSIE_SENTRY_DSN` from its host-only `.env`; when absent, browser error
reporting is off. The DSN is a public ingestion key, never an API access token.
Sentry source maps upload during the admin build using a BuildKit-mounted
`NESSIE_SENTRY_AUTH_TOKEN`; hidden maps are removed after upload. Native
release jobs upload their debug files separately. See
[error reporting](error-reporting.md).
The admin nginx `connect-src` allows only the UnlikeOtherAI project's exact EU
Sentry ingestion origin. Keep it aligned with the DSN when rotating the project;
after deployment, send a synthetic browser error and confirm Sentry
accepted it, since a successful bundle build does not prove CSP delivery.

The public web workflow uses an optional `NESSIE_WEB_SENTRY_DSN` for its own
Sentry destination. The browser bundles use their source revisions and the
production environment. See [deployment configuration](../deployment/configuration.md#fault-reporting).

### Private source maps and native symbols

Source map upload is an optional release operation. Hosted admin image
builds use the BuildKit-mounted credential when configured. Use a trusted runner with both
`SENTRY_AUTH_TOKEN` and `SENTRY_ORG` configured and choose the correct
`SENTRY_PROJECT` for each surface. Keep the token in the release runner's
secret store and out of Vite variables, Docker build arguments, logs and files
published with the release.

1. Use hidden source maps from the same admin or web build as the shipped
   JavaScript. The Dockerfiles retain the complete bundle in the private
   `builder` stage. For a separate export, use the same target source revision,
   lockfile, toolchain and Vite arguments, then compare the JavaScript hashes
   with the image being released.
2. Upload the JavaScript and matching maps to the bundle's Sentry project.
   Match the reported release and asset paths for release-based lookup.
   When using debug IDs, inject them before shipping the JavaScript and upload
   the files with those same IDs. Skip upload if the build produced no maps.
   See [Sentry CLI source map upload](https://docs.sentry.io/platforms/javascript/sourcemaps/uploading/cli/)
   and [release-based upload](https://docs.sentry.io/platforms/javascript/sourcemaps/troubleshooting_js/legacy-uploading-methods/).
3. Each Dockerfile deletes every `*.map` before the bundle enters nginx. CI
   and Deploy export the admin and web build caches with `mode=min` so the
   private builder layers stay out of GitHub Actions cache.
   Check the runtime image for map files and confirm a synthetic event
   resolves to the expected source location in Sentry before reporting
   symbolication as verified.

For native Sentry reports with debug images, upload matching debug files
from the signed release build to that surface's project. Use the original
dSYM on Apple platforms, the matching PDB on Windows, and debug information
from the same binary on Linux. Match by debug ID and verify on a synthetic
report. Keep native symbols private as well. Firebase's iOS dSYM and Android
mapping uploads are covered in [mobile crash reporting](../running-the-apps/mobile.md#native-crash-reporting-prerequisite).

## Hosted admin across a deploy

Native wrappers use the complete accepted-release cache and explicit Update/Cancel
flow described in [native admin caching](native-admin-cache.md). The automatic
freshness recovery below applies to ordinary browser tabs.

Each admin image serves only its own build's fingerprinted `/admin-assets/`, and a
blue-green swap removes the previous build's files. A tab left open across a
deploy keeps running the old build until `admin/src/lib/build-freshness.ts`
notices the new asset signature (on focus, visibility and a five-minute
interval). The first lazy screen it opens before then gets a 404 page back
instead of its chunk. That listener therefore also handles Vite's
`vite:preloadError` for these missing-chunk failures and reloads into the
current build, at most once a minute so a build that really lacks the file
cannot loop. The router's eager `RouteErrorPage` explains the reload, or offers
Reload when the guard held it back. Keep that page eager (the code-splitting
test pins it) and never replace it with React Router's default screen.
`pnpm --filter @nessie/admin test:e2e:stale-build` proves both paths against a
production build (`pnpm --filter @nessie/admin build` first).

## Hosted admin delivery and the bundle budget

The browser downloads and parses everything the entry script holds before
the first render, so the entry carries only what every screen needs:

- **Languages load one at a time.** Each locale catalog is a lazy chunk; see
  [localization](localization.md#loading-one-language-at-a-time).
- **Section-only tools load with their section.** The tenant gate loads the
  organisation portal when it needs to show the team chooser. Program authorization
  links load the app handoff screen when they match. The team switcher loads its
  team, organisation and family creation dialog only after Add a team or a family
  is pressed. Dev's sidebar loads its shared
  session catalog and retained-import tools on entry to Dev, following the same
  lazy boundary as Finance. The Channels and Clients sidebars load their mail
  folders and navigation models when the shell renders the corresponding sidebar. Its background notification listener loads without
  blocking the shell, then loads its task lookup when an event needs it. The
  composer loads the Computer run dialog only after its launcher is pressed.
  The conversation feed loads the table card, and the Tables hooks behind it,
  only for a message that carries one. `@nessie/schemas`,
  `@nessie/executor-protocol` and `@nessie/client-core` are marked free of
  side effects in `admin/vite.config.ts` (`DEFINITION_ONLY_PACKAGES`), so each
  of their modules rides with the chunks that use it and the entry keeps only
  what the shell reads. A module in those packages stays a definition: no
  registry filled at import, no global zod setting, no polyfill. One that
  needs an import-time effect is excluded from the pattern by path, with the
  reason beside it; otherwise the build drops it wherever nothing reads one of
  its exports.
  A message loads the provider permission card (with its product marks and
  both permission catalogs) only when it carries a card, and Connect a mailbox
  loads Google's sign-in and permission picker only when Gmail is chosen.
  Server-only `@nessie/schemas` modules, such as the owned catalogue wire and
  remote addresses, and the labelled Google and Microsoft capability catalogs
  (`@nessie/schemas/google-capabilities`, `@nessie/schemas/microsoft-capabilities`)
  are subpath exports outside the index the entry reads; the index keeps only
  the capability ids (`google-capability-ids.ts`, `microsoft-capability-ids.ts`).
  The agent package and template shapes are `@nessie/schemas/agent-packages` for
  the same reason: only the Agent templates pages and an agent's download
  dialog read them, and the index keeps only a package's key.
  Rollup keeps a module in one chunk, so a catalog reachable from the index
  would sit in the entry even when only a lazy page uses it.
- **Shared libraries are a stable `vendor` chunk.** `admin/vite.config.ts`
  puts React, React DOM, React Router, React Query, i18next/react-i18next and
  zod (with their small dependencies and Rollup's CommonJS helpers) into
  `admin-assets/vendor-<hash>.js`, which `index.html` preloads. It imports no
  other chunk, so its hash changes only when those packages change or the
  admin starts using a part of them it did not use before; an ordinary merge
  leaves it cached. Add a package there only if the entry already loads it.
- **The same source builds the same scripts everywhere.** A build on your
  machine, CI's Build check and the hosted image produce the same
  `admin-assets` scripts for the same source and the same `VITE_API_BASE_URL`,
  so there is one size to measure. On 23 November 2026 the image's entry was
  83,943 bytes larger than the one the Build check had passed (4,325,445
  against 4,241,502): 83,487 for the DSN, 415 for the Sentry plugin's stamp
  and 41 for the API address. `admin/vite.build-plugins.ts` removes the first
  two causes, and the Build check is given the image's API address:
  - *The DSN and the release are on the entry document, not in the scripts.*
    The build writes `VITE_SENTRY_DSN` and `VITE_SENTRY_RELEASE` onto
    `index.html` (`<html data-nessie-sentry-dsn="…" data-nessie-sentry-release="…">`)
    and compiles `import.meta.env.VITE_SENTRY_DSN` and `…_RELEASE` to reads of
    those attributes. A build with no DSN used to see an empty constant, and
    the bundler dropped 135 modules of the reporting SDK from the entry; every
    build now carries the SDK, and a document with no DSN turns reporting off
    when the page starts. Two builds of one commit, with and without a DSN,
    now write the same 490 scripts byte for byte and differ only in
    `index.html`.
  - *Every production build is stamped.* The Sentry plugin writes each chunk's
    debug ID, a hash of that chunk, into it. It used to run only with the
    upload token, so only the image's chunks had the stamp. It now runs in
    every production build; without the token it creates no release, uploads
    nothing and sends no telemetry.
  - *The release is not injected.* The plugin also wrote the commit into every
    first-load chunk, the vendor chunk included, which therefore changed on
    every deploy. The SDK takes the release from the entry document instead,
    so a deploy that changes no admin code leaves every cached script valid.

  `VITE_API_BASE_URL` remains a constant in the scripts. CI's Build check
  builds with the address the image bakes in (`https://api.nessie.works`;
  `scripts/admin-size.test.mjs` fails if the two drift apart). On the first
  commit built this way the Build check and the image, which had the real
  DSN, commit and upload token, both wrote `index-DPZ3h_kL.js`: 4,325,341
  bytes raw, 1,317,503 gzip, 1,036,802 Brotli. A build without the variable,
  as on your machine, has an entry 96 bytes larger and different chunk names;
  set the variable to reproduce CI's number. A Windows build then measures
  the same raw bytes, and its compressed entry differs by about ten bytes
  because a few lazy chunks are named differently there. Stamping adds about
  ten seconds to a build.
- **Text assets are compressed once, at build time.**
  `admin/scripts/precompress-dist.mjs` writes a Brotli (quality 11) and a gzip
  (level 9) copy of every `.js`, `.mjs`, `.css`, `.svg`, `.json` and `.wasm`
  file in `admin-assets/`, named `<name>.br.<ext>` and `<name>.gz.<ext>` so the
  real extension stays last. The official `nginx:alpine` image has no Brotli
  module, so `infrastructure/docker/admin-nginx.conf` picks the copy itself:
  one regex location maps `Accept-Encoding` to a suffix, `try_files` serves that
  copy or falls back to the original, a map over the served URI sets
  `Content-Encoding`, and the location's own `types` table keeps the
  Content-Type (including `.mjs` and `.wasm`). It sends `Vary: Accept-Encoding`
  and one `Cache-Control: public, max-age=31536000, immutable`; an `expires`
  directive beside `add_header` used to send that header twice. The Caddy edge
  passes an already encoded response through unchanged.
- **Three sizes are measured, and a change fails only for the weight it
  adds.** `admin/scripts/check-bundle-budget.mjs` measures the files as they
  are served (raw, gzip and Brotli) and prints them on every build:

  | Size | What it counts |
  | --- | --- |
  | `entry` | The script `index.html` loads. |
  | `initial` | The entry and every chunk `index.html` preloads beside it. |
  | `landing` | Everything a conversation needs to appear: `initial`, and the chunk that holds `src/pages/ChannelsPage.tsx` with that chunk's static imports, read from Vite's manifest. |

  The starting language's catalog and every page loaded on demand are not
  counted. The check writes its measurement to
  `admin/build/dist/bundle-size.json`, beside Vite's manifest
  (`vite-manifest.json`). Neither file is in `dist`, where everything is
  served and enters the native release inventory.

  What an over-budget size does depends on where the build runs:

  | Build | Over budget |
  | --- | --- |
  | `pnpm --filter @nessie/admin build` on your machine | Fails. There is no measurement of `main` to compare with, so the budget applies as it stands. |
  | CI's Build check on a branch | Fails only when the size is also larger than `main`'s by more than the tolerance: 1,024 raw bytes or 512 gzip bytes. Over budget but no larger than `main` passes and says `main` is over. With no measurement of `main` to be had, the budget applies as it stands, and the check says so. |
  | CI's Build check on `main` | Never fails. The run saves its measurement and reports the overage in one GitHub issue. |
  | The admin image | Never fails. It builds with `build:image`, which prints the sizes. |

  A size can therefore not stop a deploy, and a pull request is not failed for
  weight it did not add: on 23 November 2026 every branch failed
  `Production Image admin` for 15 kB that two earlier merges had added between
  them.

  CI's Build check decides in a step of its own, `Check the admin's size`,
  after `pnpm build`; under CI the build's own run of the script only reports.
  On a branch the step compares with the newest `main` commit at or before the
  branch's merge-base whose run saved a measurement (the `admin-bundle-size`
  artifact, fetched by `scripts/admin-size-baseline.mjs`). A `main` run that
  did not build the admin saves none; the commit before it has the same
  scripts. The hourly artifact purge keeps a `main` measurement for its whole
  30-day retention (`scripts/purge-artifacts.mjs`), so a branch that left
  `main` longer ago than that is judged against the budget as it stands.

  On `main` the `Admin Size Report` job (`scripts/admin-size-issue.mjs`) keeps
  one issue, "Admin bundle is over its size budget on main": a run over a
  budget opens it or rewrites it with the current sizes and commit, and the
  run that measures `main` back under closes it. A run does nothing once a
  newer `main` run has saved a measurement, because runs finish out of order.
  The job alone holds `issues: write`, and it cannot fail the run.

  One check fails everywhere, the image and `main` included: a
  `locale-<code>` chunk that imports the entry. `main.tsx` awaits the starting
  language before rendering, so that import is a deadlock and a blank page,
  not a slow one. Vite's chunking keeps en-GB namespaces that helpers import
  directly in `i18n-en-GB-<namespace>` chunks for that reason.

  Raise a budget only in the change that needs the room, saying why; never to
  make a build pass unseen.

## Android signing

Expo prebuild pins Android to SHA-256-verified Gradle 8.14.3 through
`mobile/plugins/with-android-gradle-version.js`. The current React Native
0.83.10 Foojay resolver uses `IBM_SEMERU`, which Gradle 9 removed. Keep the
wrapper pin until that upstream plugin is compatible; do not patch installed
dependencies to make a build pass. Windows native compilation needs a short
checkout path; local candidate procedures live in the
[tablet verification guide](../testing/tablet-sidebar-navigation.md).

- Android uses `com.unlikeotherai.nessie`. Expo prebuild generates the native project locally; Gradle signs the release APK with the dedicated Nessie app signing key. The prebuild plugin refuses a release build without all four `NESSIE_ANDROID_*` signing variables. Never use Expo Cloud for Android builds or commit a keystore.
- Android FCM needs the ignored `mobile/google-services.json` at prebuild time. The `direct-download-release` environment supplies its base64 form through `NESSIE_ANDROID_GOOGLE_SERVICES_JSON_BASE64`; the release runner decodes it before building. The Firebase service-account private key belongs only in Nessie's encrypted production push credential store, not in GitHub's client-build secret. See [mobile push setup](../running-the-apps/mobile.md#android-fcm-prerequisite).
- Native Crashlytics uses the same Android Firebase client file and the ignored `mobile/GoogleService-Info.plist` for iOS. EAS must supply the latter as the `NESSIE_IOS_GOOGLE_SERVICES_PLIST` file environment variable; the dynamic Expo config reads that path. Release builds must upload symbols and prove a test crash in the Firebase dashboard before reporting crash coverage. See [mobile crash reporting](../running-the-apps/mobile.md#native-crash-reporting-prerequisite).
- GitHub Actions reads the app signing key from the `direct-download-release` environment, builds the APK on its own runner, and checks its SHA-256 certificate fingerprint before the emulator install. The app signing certificate is `B6:23:2D:20:5D:9B:19:1F:6A:94:74:CF:89:91:83:AA:31:3D:18:73:E8:9C:1D:DC:27:3A:13:06:FF:08:88:70`. Keep an owner-controlled backup of the keystore and password outside the repository; losing this key breaks updates to direct installs.
- A separate Play upload key is reserved for future `.aab` uploads. The Play Console app exists, but no release has been uploaded. Before the first Play release, transfer an encrypted copy of the app signing key to Play App Signing, verify its displayed certificate matches the direct APK, then upload an AAB signed with the upload key. This keeps direct and Play installs update-compatible. See [mobile builds](../running-the-apps/mobile.md#android).

## Private Git dependencies

Two packages install from pinned commits of private repositories: `@deep/agent`
(`UnlikeOtherAI/deep.agent`, in `@nessie/worker`) and
`@remember-ninja/learning` (`UnlikeOtherAI/remember.ninja`, in `@nessie/worker`
and `@nessie/memory`). Both build their `dist` in their own `prepare` script
during the install. Locally your own SSH access fetches them. CI and Docker
fetch them over HTTPS with the repository-specific credentials below.

A lifecycle-disabled local install leaves those packages source-only. Use the
[scoped pinned-source preparation](../testing/private-git-preparation.md) to
produce their legitimate exports without enabling unrelated lifecycle hooks.

| Repository secret | Recommended token | Install path |
| --- | --- | --- |
| `DEEP_AGENT_READ_TOKEN` | fine-grained, Contents: Read-only | `UnlikeOtherAI/deep.agent` only |
| `REMEMBER_READ_TOKEN` | fine-grained, Contents: Read-only | `UnlikeOtherAI/remember.ninja` only |

For a new read-only credential, select resource owner `UnlikeOtherAI`, "Only select
repositories" and a 90-day expiry. Rotate it before expiry. Store it in the
Forgejo repository Actions secrets for `UnlikeOtherAI/Nessie` on
`build1.unlikeotherai.com`.
Never widen the deep.agent token, and never commit, log, persist
in an image layer or expose a token at runtime.

On 4 November 2026, the owner authorized reusing Nessie's existing server GitHub
credential for `REMEMBER_READ_TOKEN`. That credential has broader permissions
than the recommended read-only token. The pinned Remember commit was readable
with it and the CI install succeeded. `DEEP_AGENT_READ_TOKEN` was unchanged.
Deploy keys are disabled by the organization's GitHub policy.

`scripts/with-private-package-tokens.sh` is the only place either token is
used. It rewrites each repository's SSH URL to HTTPS and answers Git's password
prompt per repository path (`credential.useHttpPath`), so each token reaches
only its own repository; `scripts/with-private-package-tokens.test.sh` checks
that. The `install-dependencies` action runs every CI install through it, and
the three Dockerfiles mount both tokens as BuildKit secrets
(`deep_agent_read_token`, `remember_read_token`) for the install step only;
the CI image builds and Deploy pass both.

A missing secret stops the install before any fetch: the action reports
`Missing <NAME> secret` on the run summary, and the script exits naming the
variable. A frozen install resolves every pinned Git entry in the lockfile, so
every image needs both tokens even when its filter skips the packages.

Remember's learning package has its own workspace boundary and lockfile.
Git preparation installs that package's dependencies without installing sibling
workspaces, including Remember's SQLite-backed CLI. Keep this package-local
boundary when advancing the pin; production image installs do not need Python,
make or g++ to compile that unrelated CLI dependency. Remember's
`pnpm --filter @remember-ninja/learning test:install` checks a clean Git consumer
and frozen reinstall with a sibling that fails if prepared.

The Dev coding-session engine's executor-local SQLite state is independent of
Remember's CLI. Removing the CLI build dependency does not change session
storage or the built-in `node:sqlite` reader for uploaded task-set sources.

The API’s pinned `geoip-country` database builder uses the native BigInt accessor
from `ip-address` 10 to write IPv4 range endpoints.

Frozen installs also read every registered `patchedDependencies` file before
applying workspace filters. Keep `api/patches/`, `packages/knowledge/patches/` and
`mobile/patches/` in Docker contexts and copy them before `pnpm install`, including
the standalone gateway image. Mobile source and dependencies remain excluded
from server images; the patch files are install inputs even when mobile is not.

The Claude Agent SDK uses Zod 4 for its published types. The workspace gives
SDK 0.3.316 the patched Zod 4.6.7 as a direct dependency and removes its
Zod peer requirement for this install. This keeps the executor on Zod 3 while
both NodeNext and Bundler consumers can compile the SDK declarations. Run
`pnpm --filter @nessie/executor-protocol test:t3-session-contracts` after
building the protocol when changing this dependency resolution.

Dependency patching and lifecycle builds use `childConcurrency: 1` in
`pnpm-workspace.yaml`. The pinned pnpm 10 installer passes relative hoisted-copy
paths to worker threads while patch application temporarily changes the process
working directory. Concurrent patching and copying can fail with
`ERR_PNPM_ENOENT` when renaming a package such as `mobile/node_modules/esbuild`.
Serializing dependency builds prevents that overlap; dependency downloads and
Turbo task concurrency keep their separate settings. This is the race described
in [pnpm #13627](https://github.com/pnpm/pnpm/issues/13627), whose
[upstream fix](https://github.com/pnpm/pnpm/pull/13646) resolves copy destinations
before handing them to workers. Retain serialization while using the affected
pnpm version.

## Lint gates and generation ordering

The backend image pins Node 22's Debian Trixie slim variant for the local
document reader's glibc/C++ ABI. After compiling, it runs
`node scripts/check-document-readers.mjs` inside that same image against Word,
iWork and OpenDocument fixtures. Keep this runtime check: a native package can
install and typecheck on Bookworm while failing to load at extraction time.
See [document extraction](document-extraction.md).

The executor macOS native build runs strict SwiftLint on its source and tests
before runtime preparation or compilation. Both the direct app script and DMG
producer use this gate; the release runner installs SwiftLint alongside XcodeGen.

The Windows executor tray and macOS executor app package the same
`executor/packages/executor-console` assets. Keep that directory in both native bundle
inputs and the Windows CI scope. Shared Windows runtime and lease verification
live in `executor/windows-common`; run its tests as well as each native host.
Run the Windows service crate with `cargo test --manifest-path executor/service-windows/Cargo.toml -- --test-threads=1`.
Its custody tests watch the shared parent of their temporary directories and can reject
the test setup when another case changes an ACL there.

- Root `pnpm build`, `make build`, and production Dockerfiles are lint-gated. Do not replace them with raw build commands unless the replacement keeps an equivalent lint gate. Partial Docker build contexts must copy the root build/lint config files they invoke, including `eslint.config.js`, **and the root scripts those configs import** — `Dockerfile.admin` copies all of `scripts/` for that reason. A config that cannot load is not a lint failure but an unresolved import: it cannot be caught by any check that compiles on the runner, where the whole repo is on disk. CI's `Production Image` matrix builds each Deploy Dockerfile when its inputs change on branches or main, unpushed. Main reuses unchanged images from its verified baseline and saves all three exact-SHA artifacts; see [redeploying](../deployment/redeploying.md). A partial context that has gone wrong in a changed image now fails before merge rather than taking production promotion down after it — which is what a root-script import added to `admin/vite.config.ts` once did.
- Root `pnpm build` and `pnpm typecheck` generate the Prisma client once, run
  Turbo with `@nessie/cli` excluded, then compile/typecheck the CLI through its
  prepared task. This keeps every generator outside the concurrent phase:
  concurrent generators can temporarily erase Prisma exports while sibling
  packages compile. The standalone `@nessie/cli` build/typecheck stays
  self-contained and may generate before its own compilation. CI must call the
  lint-gated root build; container flows that call Turbo directly must generate
  once in an earlier serialized step.
- Tagged direct-download preflight checks the full source on a cold runner.
  Its root typecheck passes `--concurrency=2` through `TURBO_SCOPE` so parallel
  TypeScript workers do not exhaust runner memory; keep the full package scope
  and the main CI gate.
- Every first-party workspace TypeScript compiler command, plus admin Vite bundling,
  uses a compiler-only 5 GiB Node heap allowance (`--max-old-space-size=5120`).
  Cold Linux compilation exceeded its default 2 GiB even in packages that load
  Prisma types only transitively. Keep this allowance on compiler processes;
  tests and application runtime processes retain their own ordinary budgets.
  No package gets a larger one. When a compiler nears it, measure what its
  program checks (`tsc --extendedDiagnostics`, and `--generateTrace` for where
  the check time goes) and reduce that. The admin imports JSON through its
  default export. Vite serializes each catalogue as one JSON string so Rollup
  can generate hidden source maps within the same heap allowance.
  The API's cold build passed 5 GiB on
  2026-10-14, failing Build, the app Production Image and Multi-Instance Smoke
  with `JavaScript heap out of memory` and no TypeScript error. It ran at 6 GiB
  for a day, until the two causes below were measured and removed.
  CI typecheck/build, test prerequisite builds, smoke dependency builds and
  production image dependency builds allow at most two concurrent compilers.
  The app image compiles one package at a time and the admin and web images two,
  unless the build passes `--build-arg TURBO_CONCURRENCY=<n>`; build-1, with
  60 GiB, passes 6 for the app and 3 for each of the others. All three images
  accept `TURBO_API`, `TURBO_TEAM` and a `turbo_token` secret for a remote Turbo
  cache; build-1 points them at its own cache server.
  The root Turbo wrapper also defaults compile tasks to two outside CI (one when explicitly requested).
  The checksum-verified vendored billing protocol retains its upstream commands.
  Dependency generation and Turbo cache ordering remain unchanged.
  - **API and worker compilers use their dependencies' declarations.** Workspace
  packages publish their `src` as `types`. A consumer that resolves them that
  way therefore type-checks every dependency's implementation again inside its
    own program. The shared `worker/tsconfig.workspace-declarations.json` maps
    every workspace package, and each
  subpath export, to the declarations in that package's `dist`, which Turbo's
  normal `^build` prerequisite produces first. Measured cold on Node 22 on
  2026-10-14, the build went from 4,602 files, 2.79 M types and 4.6 GiB of heap
  used to 2,747 files, 0.73 M types and 2.5 GiB, in about a third of the time. Each
  dependency is still type-checked once, by its own `build` and `typecheck`.
  A package or subpath export that the `paths` miss falls back silently to its
  source. `api/test/build-declaration-boundary.test.ts` resolves every export
    of every package either server reaches and fails when one does not land in that
  package's `dist`, so a new package or subpath export needs its mapping. Keep
  explicit mappings for executor packages under `executor/packages/`; the
  private `packages/*` wildcard cannot locate them. Wildcard type exports are
  checked through every matching concrete source module, never a literal `*`.
  The original T3 contracts, settings and relay subpaths resolve to
  `executor/packages/t3-session-source/dist/types/{index,settings,relay}.d.ts`.
  The engine subpath resolves to that package's `dist/engine-types/index.d.ts`.
  The browser client subpath resolves to `dist/engine-types/client.d.ts`;
  the Claude SDK subpath resolves to `dist/claude-sdk/runtime.d.ts`;
  the vendored billing protocol has its own explicit declaration mapping.
  These explicit entries precede the general workspace wildcard.
  Admin, executor-manage, team-admin, dashboard and mcp-manage use the same
  declaration map. Checking their transitive dependency implementations
  exhausted the 5 GiB cap.
  Their typechecks retain `^typecheck` and require `^build`; the declaration
  boundary gate also checks the four shared server packages.
  The worker's focused tool-group harness also inherits the map through its
  separate `tsconfig.typecheck.json`; its gate builds dependencies first and
  the declaration regression resolves that harness's full dependency closure.
  Declaration paths live only in `tsconfig.build.json` and
  `tsconfig.typecheck.json`. Their ordinary `tsconfig.json` retains runtime
  package resolution: `tsx` must load real exports rather than execute `.d.ts`.
    The worker build and typecheck both inherit this map; the API build inherits
    the same file. Both typechecks retain `^typecheck` and require `^build` first.
    Run `turbo run test:build-declarations --filter=@nessie/api --concurrency=1`
    with the isolated `DATABASE_URL` exported to verify both dependency boundaries.
  Admin/web image contexts include the full frozen session producer, ordered T3
  patch families, `executor/src/t3-session/requests/` and executor licence because
  contracts and engine share one generation. The CI-scope regression checks every
  authored input in the engine/client manifests against both partial Docker contexts.
  Producer, request-validator, patch and executor licence changes select the
  corresponding image checks; the licence also participates in the producer's
  build cache inputs.
  After integrating lock records, the metadata-only
  `corepack pnpm install --lockfile-only --frozen-lockfile --ignore-scripts --ignore-pnpmfile --offline`
  checks the workspace lock with the pinned package manager, without fetching
  dependencies or running hooks. Inspect any rewritten records and verify
  complete snapshot references and resolution metadata before committing.
  The focused `test:build-declarations` Turbo gate builds prerequisites and runs
  this declaration-resolution check without connecting to Postgres. Keep
  the source-based package exports and the `^typecheck` chain: this boundary
  changes neither a package's public types nor runtime module resolution.
  Nothing imports the API. Its published build contains JavaScript and
  static assets.
- **The API typecheck also uses dependency declarations.** The supported Turbo
  task derives its projects from `api/tsconfig.build.json` after both `^typecheck`
  and `^build`. Dependencies retain their own source checks and their typecheck
  hashes; their builds provide the declarations before the API check starts.
  `api/tsconfig.json` remains the source-based editor configuration. Checking
  every dependency's source again in the API program, including the embedded
  worker, exceeded the 5 GiB compiler allowance in CI on 2026-11-04. The
  declaration boundary avoids that duplicate work without raising the limit.
  Run API typechecks through Turbo so both prerequisites are satisfied.
- **The API typecheck checks services and contracts in a referenced project; API builds emit directly with `esbuild`.** `@nessie/api#typecheck` plans the API-local dependencies of services and contracts, emits temporary declarations in `.artifacts/compile-cache/typecheck/**`, and checks the full project with `noEmit` in separate compiler processes so the full API stays within the 5 GiB heap limit. `@nessie/api#build` emits unbundled ESM directly to `dist/**` via `esbuild` and verifies every expected JavaScript and static asset output path under `outputs: ["dist/**"]`, removing stale paths atomically on rebuild.
- **The T3 transport compiles separately from the API.**
  `@nessie/t3-session-gateway` owns dispatch, the typed Effect RPC handlers and
  socket framing. Checking that descriptor graph inside the full API exhausted
  Node 22's 5 GiB heap. The package checks its own implementation and emits
  declarations; the API retains Fastify registration and credential/broker
  composition. Its build and typecheck use the shared declaration map, and
  Turbo typecheck retains both `^build` and `^typecheck`. The gateway's ordinary
  `tsconfig.json` remains source-based for runtime tools. The declaration gate
  covers this package, and `test:t3-session-wire` exercises the compiled gateway
  through the API's real HTTP/WebSocket entry points. A cold Node 22.23.5 check
  on Maxis measured 2,096,492 KiB for the gateway and 4,804,149 KiB for the API
  with `--incremental false --extendedDiagnostics`, within the 5 GiB limit.
- **`getPrismaClient` constructs the client at its default type.** It used to
  pass an object literal to `new PrismaClient(…)`. The constructor inferred a
  narrower options type, and assigning that `PrismaClient<{ log: … }>` to the
  default `PrismaClient` made the compiler compare every model delegate of the
  two instantiations. That cost 17 s and over a million types in every program
  that checks `@nessie/db`'s source, which is every package that loads Prisma.
  Typing the options as `Prisma.PrismaClientOptions` keeps one instantiation.
  `@nessie/db`'s own check fell from 1.8 M to 0.59 M types, the worker
  typecheck from 4.2 to 3.3 GiB, and the API typecheck by about a fifth.
  Keep every `PrismaClient` at its default type arguments.
- Measure compiler headroom on a cold compile, not a warm incremental pass.
  Under Node 24 the same programs report 2–4% less heap than under CI's
  Node 22.

- **Cross-worktree local Turbo cache, parallel root lint gates & incremental compiler outputs.** Root
  `lint`, `typecheck` and `build` run workspace tasks through
  `scripts/with-turbo-cache.mjs`, which appends `TURBO_SCOPE` (split on
  whitespace) and defaults `TURBO_CACHE_DIR` to `~/.nessie/turbo-cache` outside
  CI when neither `TURBO_CACHE_DIR` nor `TURBO_API` is set, without setting
  `TURBO_FORCE`. Root `pnpm lint` runs the three git-history / tracked-index
  checks uncached first (`lint:release-notes`, `lint:migrations`,
  `lint-no-screenshots.mjs`), then runs the 15 deterministic root `//#lint:*`
  gates in parallel through `scripts/lint-repo-gates.mjs` (each declaring explicit
  repo-root `inputs` and `outputs: []`, and ignoring `TURBO_SCOPE=--affected` so
  package-only diffs never drop root gates) before `with-turbo-cache.mjs run lint`.
  Worktrees on the same machine therefore share cached builds, typechecks, and
  root + workspace lints (`FULL TURBO` on warm runs — `@nessie/t3-session-source#build`
  and `#typecheck` invoke `prepare:engine` internally only on cache misses rather
  than depending on an uncached `prepare:engine` task). Portable incremental
  compiler caches live in `@nessie/api#build` (`dist/**`), `@nessie/api#typecheck`
  (`.artifacts/compile-cache/typecheck/**`, excluding `*.lock`), and
  `.artifacts/typecheck.tsbuildinfo` across base `typecheck`, `@nessie/admin`,
  `@nessie/worker`, `@nessie/team-admin`, `@nessie/mcp-manage`, `@nessie/dashboard`,
  and workspace packages (with `!e2e/**` excluded from `@nessie/admin`
  `build`/`typecheck`/`lint`/`test` inputs). Root `pnpm test`
  runs through `scripts/turbo-scoped.mjs`, which shares `~/.nessie/turbo-cache`
  for `^build` prerequisites while keeping `TURBO_FORCE='true'` outside CI on
  `test` tasks so mutable local-Postgres passes never replay stale greens. Root
  `pnpm lint` checks the 10-component API, 8-component Worker, and 6-component Admin
  test partitions via `pnpm lint:component-partitions` (replacing the retired
  `lint:finance-mock-source`). Root scripts never rely on the shell to expand a
  variable: pnpm runs them through cmd.exe on Windows, which passes `$NAME` on
  literally (`scripts/turbo-scoped.test.mjs`).

## Database incremental build cache

`@nessie/db` keeps its build metadata at
`packages/db/dist/tsconfig.build.tsbuildinfo`, inside Turbo's existing `dist/**`
output. Its normal `tsc -p tsconfig.build.json` build therefore restores emitted
JavaScript, declarations and the source fingerprints that describe them together.
The source-only `tsconfig.json` typecheck retains its separate default metadata
path, `packages/db/tsconfig.tsbuildinfo`; it cannot mark the build outputs current.

Keeping build metadata outside the cached output allowed a cache hit to restore
older JavaScript while leaving newer source fingerprints in the worktree. A later
cache miss then emitted the changed index but skipped an unchanged helper whose
restored JavaScript lacked the index's named export. The compiler exited zero;
the real route consumers failed during module loading. Preserve failed artifacts
when diagnosing this state. The changed metadata path lets the next normal build
emit from its own state without deleting old metadata or editing generated code.
See [route size boundaries](route-size-boundaries.md#retained-runtime-failure-and-repair)
for the captured failure and outstanding consumer verification.

## Migrations are immutable

Prisma migration folders under `api/prisma/migrations/` are immutable once committed: never rename, renumber, delete, or edit one. `pnpm lint:migrations` (part of root `pnpm lint`) enforces this against the merge-base and warns on non-`CONCURRENTLY` index creation on `messages`/`task_events`/`runs`/`audit_logs`. The `upgrade-path` CI job restores the checked-in baseline fixture (`api/prisma/upgrade-fixtures/baseline.sql.gz`, regenerable via `scripts/generate-upgrade-fixture.mjs`) and proves `prisma migrate deploy` from HEAD converges it; see [docs/deployment.md](../deployment.md) "Supported upgrade paths".

## Package-manager distribution

Homebrew CLI and app casks, signed APT/RPM repositories and WinGet use immutable, publisher-verified artifacts. Build candidates separately from publication; see [package distribution](../releasing-executor-packages.md).

## Embedded Kelpie SDK inputs

Nessie pins Kelpie under vendor/kelpie. The Mac Cargo build invokes
scripts/prepare-kelpie-apple.sh, verifies the exact checked-out source pin, and
consumes the SDK's complete WebKit browser, six C++ libraries and Metal inference.
It builds NessieKelpie.framework with the shared Apple provider and desktop ABI.
KelpieBrowserResources.bundle belongs inside that framework's Resources directory,
where the linked browser resource anchor resolves it. Tauri bundles and signs the
framework in both Developer ID and Store apps; it contains no CEF helper or
standalone launcher. The Store build continues to carry no executor.

Apple builds need CMake, Ninja, SwiftLint and the Tuist version in Kelpie's
.mise.toml. The setup-kelpie-apple action installs those inputs for the existing
Mac release workflows. SDK and adapter compilation run with an explicit
environment allowlist. Signing remains with the containing app's established
identity and publishing workflow. Generated frameworks live under Cargo output
and ignored desktop staging paths, and never enter Git. Cargo watches tracked
SDK source and its Git revision, excluding generated build trees.

Windows SDK compilation uses the short, ignored `.artifacts/k` directory inside
the owning worktree. Cargo debug and release builds reuse that tree instead of
nesting CEF below their hashed `OUT_DIR`: a pinned CEF wrapper source reached
260 characters in the CI release path and MSVC could not open it.

Complete SDK logs stay in `.artifacts/k/build.log` on Windows and
`OUT_DIR/kelpie/build.log` on Apple. If preparation fails, Cargo also prints the
last 80 lines, exposing the underlying toolchain, download or compilation error.

This integration is still being verified; these build inputs do not establish
installed native browser flows or App Store acceptance.

Windows Cargo invokes scripts/prepare-kelpie-windows.ps1 with PowerShell 7,
CMake, Ninja and the Visual Studio x64 toolchain. It verifies the SDK pin,
reuses the pinned sandboxed CEF SDK/wrapper and builds a Nessie-owned browser DLL
and matching bootstrap. Generated PE files, CEF data/locales and licenses stage
under the ignored resources/kelpie-windows directory and bundle as kelpie/.
Trusted releases reuse NESSIE_WINDOWS_SIGN_COMMAND to sign the staged PE files
before Tauri bundles them. The helper refuses to advertise without valid signatures
from the compiled Artifact Signing profile; CEF also requires matching leaf
certificates on its bootstrap, client DLL and chrome_elf.dll. Unsigned CI bundles
are compilation/installer inputs, not authenticated browser acceptance evidence.

The Windows helper uses inherited private pipes and an app-owned kill-on-close
job. It accepts no launch arguments or arbitrary network endpoints. Its verified
UOA subject selects a separate profile; the containing app owns grant renewal
and retirement. Windows SDK/pipeline inputs select Windows CI and desktop edge
publication without selecting the standalone executor or Linux browser.

Android consumes core/android as a Gradle included build. Its AGP matches the
Expo host (8.12), while Kotlin/Compose compilation remains scoped to the SDK.
The Expo module and private browser Activity are under mobile/modules/nessie-kelpie.
The host must verify the UOA owner before configuring that process’s SDK profile.
Physical displays, installed app flows and Store review remain separate checks.
The containing Android app must resolve transitive Java resources itself; the
SDK AAR cannot propagate packaging rules. The Expo Kelpie plugin excludes the
JAR-only META-INF/INDEX.LIST and merges Netty version/dependency metadata and
LICENSE.md/NOTICE.md, retaining their contents in the final APK.
The Expo adapter selects Compose BOM 2025.09.01 for its Kotlin 2.1 host classpath;
the SDK included build keeps its own Kotlin/Compose compiler pins. Older Compose
lint jars cannot read Expo’s Kotlin 2.1 metadata. Keep the lint checks enabled
and use a compatible host runtime, rather than suppressing that analysis.

Windows source paths passed to shell build tools use ordinary drive paths after
canonical resolution; cmd.exe/pnpm.cmd cannot use the verbatim UNC spelling as
a working directory. The native resource replacement checks still resolve and
validate the fixed generated directory inside the owning worktree.

iOS Prebuild adds the pinned core/apple/KelpieBrowser.podspec and the shared
native/kelpie/apple/NessieKelpieHost.podspec. The local Expo module depends on that
provider; it does not copy or reimplement browser UI. The SDK builds its six C++
libraries and portable CPU inference during Pods compilation with an empty
credential environment, and bundles browser resources and third-party licenses.
This source path needs no Git metadata or checked-in framework binaries.

EAS iOS profiles pin macos-tahoe-26.6-xcode-27.2 for UIKit scene accessories and
the iPhone Duo hinge API, which requires the iOS 27.1 SDK or later.
mobile/scripts/prepare-kelpie-ios.mjs installs missing CMake/Ninja/SwiftLint before Prebuild,
lints the shared provider, Expo module and scene template, and verifies the SDK floor. Expo documents this image in its
[build infrastructure](https://docs.expo.dev/build-reference/infrastructure/).
The main scene retains one React root, routes links/lifecycle into the existing
AppDelegate, and hosts the browser in a modal or connected-display scene. iOS 27
registers a scene accessory; older iOS uses the noninteractive external role.
The cache conflict and unclaimed native verification remain recorded in the
[integration plan](../plans/2026-11-08-embedded-kelpie.md).

The Windows embedded-browser preparation explicitly disables its CMake test
targets and stages only the browser bootstrap EXE plus runtime resources. Native
contract-test executables left in a reused build directory are verification
artifacts and must not enter the app package.
