# Builds & releases — desktop bundles, signing, lint gates, migrations

**Scope:** Native signing/packaging, hosted admin diagnostics/freshness/bundle budget, Android signing, public Git deps, lint gates/generation ordering, `@nessie/db` build cache, immutable migrations, package distribution, embedded Kelpie SDK.
**Gate:** `pnpm lint`; `pnpm typecheck`; `pnpm build`; `pnpm lint:migrations`; `pnpm lint:component-partitions`; `pnpm --filter @nessie/admin test:e2e:stale-build`; `turbo run test:build-declarations --filter=@nessie/api --concurrency=1`; `pnpm --filter @nessie/executor-protocol test:t3-session-contracts`; `scripts/admin-size.test.mjs`; `node scripts/check-document-readers.mjs`.

## Invariants

- Native CI and automatic Windows publication share the component input filter (`scripts/release-components.mjs`, version `MAJOR.MINOR.<main first-parent count>`); server/admin/docs/unrelated-lockfile/test-command changes skip unchanged native builds ([verification scope](testing.md#verification-scope)).

## Windows signing from Minis through SSH

- Public executor uses UnlikeOtherAI's Azure Artifact Signing publisher/profile variables (no copied Azure token or Nessie federated credential).
- WAM rejects SSH logons with `ERROR_NO_TOKEN` even when desktop Azure CLI is signed in: run signing in the interactive Minis session (hidden process, dedicated ignored artifacts dir, one-shot task as that local person removed only after result recorded). Preserve unsigned input; verify source SHA + digest before signing a copy. Use real PowerShell exe path if WindowsApps alias fails over SSH. Native compilation stays on Maxis.
- Signed output requires exact legal publisher, timestamp, profile-specific EKU, `signtool verify /pa /all /tw`, and verified SHA-256 after transfer.

## Desktop bundles

- **Embedded builds are temporary verification artifacts only:** Freeze admin at build time (`tauri.localhost`, disabling `admin/src/lib/build-freshness.ts`; direct updater is CI-only Cargo feature), so additive API fields break strict schemas. Always tell recipients to reinstall the CI release afterwards.
- **Local embedded env:** Build admin with `VITE_API_BASE_URL=https://api.nessie.works`, `VITE_ADMIN_PUBLIC_URL=https://app.nessie.works` (never put `app.nessie.works` in `VITE_API_BASE_URL`), Tauri `--config '{"build":{"frontendDist":"../../admin/dist"}}'`. Executor invites read `NESSIE_API_PUBLIC_URL` / `VITE_API_PUBLIC_URL` (fallback: API base). See [running-the-apps/overview.md](../running-the-apps/overview.md).
- **Mac App Store/TestFlight:** `pnpm --dir desktop run tauri:build:appstore` (`NESSIE_DESKTOP_APPSTORE_PROFILE`, `NESSIE_DESKTOP_SIGNING_TEAM_ID`, `APPLE_SIGNING_IDENTITY`); sandboxed, `bundle.resources: []`, omits executor runtime.
- **macOS Developer ID & inside-out signing:** `executor/packaging/macos/build-dmg.mjs` signs with `NESSIE_EXECUTOR_SIGNING_IDENTITY` + `NESSIE_DESKTOP_SIGNING_TEAM_ID`, notarizes via `notarytool` (`APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_PATH`, or `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD`), staples, and proves with `spctl`.
- No cert → `UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL` only (release forbids). Shared signer: `executor/packaging/macos/sign-app.mjs`. Never ad-hoc sign unless Ondrej explicitly asks; verify `codesign --verify --deep --strict`, `Authority=Developer ID Application:`, and `TeamIdentifier` ([executor-menu-bar-macos.md](../running-the-apps/executor-menu-bar-macos.md)).
- **Nested executor menu bar:** `tauri:build:executor` passes `desktop/src-tauri/tauri.executor-menubar.conf.json` nesting `Contents/Library/LoginItems/Nessie Executor.app`. `desktop/scripts/prepare-executor-menubar.mjs` signs nested helper inside-out with its own entitlements before Tauri seals enclosing app; never `codesign --deep` outer app. `desktop/src-tauri/src/lib.rs` asserts Store/executor split. Direct-download Desktop DMG bundles executor runtime with separate menu bar installer.
- **Component inputs:** When executor bundles another workspace package, extend `scripts/release-components.mjs` inputs in the same change (its test enforces it). `windows-edge.yml` republishes `-edge` only when inputs changed.
- **Windows keyless OIDC signing:** Actions impersonates `nessie-github-signing`: `vX.Y.Z` tag → `direct-download-release` (approval required); `main` → `windows-signing` (no approval; `windows-edge.yml`). No client secret exists. Pin durable profile-specific EKU + legal subject (never daily leaf thumbprint, never shared Public Trust marker `1.3.6.1.4.1.311.97.1.0` — `nessie-windows-provenance` rejects it) ([windows-desktop.md](../running-the-apps/windows-desktop.md)).
- **Executor MSI runtime manifest:** `launch-consumers.mjs` records signed service + tray SHA-256 in `windowsLaunchConsumers` (protocol v2); Windows personal activation pins exact exe bytes, native helper, and protected runtime ([managed-runtime-custody.md](../executor-protocol/managed-runtime-custody.md)).
- **Packaged Node runtime name:** Must be `nessie-executor-runtime` (`nessie-executor-runtime.exe` on Windows), never `node`. `executor/scripts/prepare-runtime.mjs` produces it; `runtime-integrity.ts`, `windows-common`, companion, and menu bar accept only those names; daemon launches coding-sessions bridge on `process.execPath` (`withBridgeOnRuntime`). Windows release signature gate checks upstream Node Authenticode signature by this name.
- **Windows installer locales:** WiX emits 6 MSIs (`en-US`, `cs-CZ`, `de-DE`, `fr-FR`, `it-IT`, `es-ES`) via `desktop/src-tauri/windows/wix/locales/*.wxl` (`en-US` serves both English locales; `Nessie-Windows.msi` = `en-US`). NSIS emits one multilingual setup exe (same 6 languages; keep Czech custom language file synced). Binary version metadata/product name stay neutral/unlocalized (preserves install/upgrade identity). CI builds all 6 MSIs + unsigned NSIS; signing stays in protected workflows.
- **Apple dictation & Associated Domains profiles:** `native/dictation/scripts/prepare-apple-profile.mjs` validates app ID, team, expiry, `iCloud.com.unlikeotherai.dictation`, production CloudDocuments, and Associated Domains (`app.nessie.works`, `*.nessie.works`) before packaging (not Cargo compile-only or non-Apple).
- Profile vars: `NESSIE_DESKTOP_ICLOUD_PROFILE` (dictator: `$HOME/.config/unlikeotherai/signing/nessie/Nessie-Desktop-Developer-ID.provisionprofile`, secret `MACOS_DESKTOP_ICLOUD_PROFILE_BASE64`), `NESSIE_DICTATION_ICLOUD_PROFILE`, `NESSIE_DESKTOP_APPSTORE_PROFILE`. Desktop signing preserves iCloud/microphone entitlements (never helper policy) ([native links](../navigation/native-shell.md#native-links-and-account-consent)).

## Hosted admin diagnostics

- `VITE_SENTRY_DSN` baked from `NESSIE_SENTRY_DSN` secret (CI image + Deploy fallback; manual Compose `.env`; absent = off; public ingestion key). Public web uses optional `NESSIE_WEB_SENTRY_DSN`. Release/environment set per build ([error-reporting.md](error-reporting.md), [configuration.md](../deployment/configuration.md#fault-reporting)).
- Admin nginx `connect-src` allows only the exact EU Sentry ingestion origin; keep aligned on project rotation and verify with a synthetic browser error post-deploy.
- Admin builds upload source maps via BuildKit-mounted `NESSIE_SENTRY_AUTH_TOKEN`, then delete hidden maps.

### Private source maps and native symbols

- Trusted runner uses `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, per-surface `SENTRY_PROJECT` (never in Vite vars, Docker build args, logs, or shipped artifacts).
- 1) Use hidden source maps from the exact shipped build (private `builder` stage; match source rev, lockfile, toolchain, Vite args, JS hashes). 2) Upload JS + matching maps (release-based or injected debug IDs; skip if no maps). 3) Delete every `*.map` before nginx; CI/Deploy export Docker build cache with `mode=min`. Verify runtime image contains no maps and synthetic event symbolicates in Sentry.
- Native symbols (private): matching dSYM (Apple), PDB (Windows), binary debug info (Linux) by debug ID; Firebase dSYM/mapping in [mobile.md](../running-the-apps/mobile.md#native-crash-reporting-prerequisite).

## Hosted admin across a deploy

- Desktop/older phones use accepted-release cache ([native-admin-cache.md](native-admin-cache.md)). Browsers run `admin/src/lib/build-freshness.ts` (focus, visibility, 5m interval) + Vite `vite:preloadError` reload (max 1/min to avoid loops). Keep `RouteErrorPage` eager (code-splitting test pins it). Gate: `pnpm --filter @nessie/admin test:e2e:stale-build` (after `build`).

## Hosted admin delivery and the bundle budget

- **Lazy loading & side-effect-free packages:** Locale catalogs load one at a time ([localization.md](localization.md#loading-one-language-at-a-time)). Tenant gate lazy-loads org portal, app handoff, team/org/family dialog, Dev/Channels/Clients sidebars, background task lookup, Computer run dialog, table card/hooks, provider permission card, and Google Gmail picker.
- `DEFINITION_ONLY_PACKAGES` (`admin/vite.config.ts`: `@nessie/schemas`, `@nessie/executor-protocol`, `@nessie/client-core`): definition-only (no import-time registry/zod/polyfill; exclude exceptions by path with reason). Server-only catalogs live on subpaths: `@nessie/schemas/google-capabilities`, `@nessie/schemas/microsoft-capabilities` (index keeps `google-capability-ids.ts`, `microsoft-capability-ids.ts`), `@nessie/schemas/agent-packages`.
- **Stable `vendor` chunk:** `admin-assets/vendor-<hash>.js` (preloaded, zero imports of other chunks) holds React, React DOM, React Router, React Query, i18next/react-i18next, zod. Add only packages already loaded by entry.
- **Deterministic scripts across builds (`admin/vite.build-plugins.ts`):** `VITE_SENTRY_DSN` and `VITE_SENTRY_RELEASE` write onto `index.html` (`<html data-nessie-sentry-dsn="…" data-nessie-sentry-release="…">`), compiled to DOM reads (all builds carry SDK; missing DSN disables at runtime; vendor hash stays stable across deploys). Sentry plugin always stamps chunk debug IDs in production builds (no release/upload/telemetry without token). `VITE_API_BASE_URL` remains constant (`https://api.nessie.works` in CI Build check + image; `scripts/admin-size.test.mjs` enforces parity).
- **Precompression:** `admin/scripts/precompress-dist.mjs` emits `<name>.br.<ext>` (Brotli q11) and `<name>.gz.<ext>` (gzip 9) for `.js`, `.mjs`, `.css`, `.svg`, `.json`, `.wasm` in `admin-assets/`. `infrastructure/docker/admin-nginx.conf` maps `Accept-Encoding` via `try_files`, sets `Content-Encoding` + `types` (incl. `.mjs`, `.wasm`), sends `Vary: Accept-Encoding` and single `Cache-Control: public, max-age=31536000, immutable` (no `expires`).
- **Bundle budgets (`admin/scripts/check-bundle-budget.mjs`):** Writes `admin/build/dist/bundle-size.json` beside `vite-manifest.json` (both outside `dist/`).

| Metric | Definition |
| --- | --- |
| `entry` | Script loaded by `index.html` |
| `initial` | `entry` + every chunk `index.html` preloads |
| `landing` | `initial` + chunk containing `src/pages/ChannelsPage.tsx` + its static imports |

| Where | Over-budget behavior |
| --- | --- |
| Local `pnpm --filter @nessie/admin build` | Fails against budget |
| CI Build check (branch, `Check the admin's size`) | Fails only if > `main` baseline (`admin-bundle-size` artifact via `scripts/admin-size-baseline.mjs`, 30d retention in `scripts/purge-artifacts.mjs`) + tolerance (`1,024` raw or `512` gzip bytes); falls back to budget if no baseline |
| CI Build check (`main`) | Never fails; saves artifact; `Admin Size Report` (`scripts/admin-size-issue.mjs`, `issues: write`) opens/updates/closes single issue |
| Docker image (`build:image`) | Never fails; prints sizes |

- **Universal deadlock guard:** Fails everywhere if any `locale-<code>` chunk imports the entry (`main.tsx` awaits starting locale). Direct-imported en-GB namespaces stay in `i18n-en-GB-<namespace>`. Raise budgets only in the change needing room, with rationale.

## Android signing

- `mobile/plugins/with-android-gradle-version.js` pins SHA-256-verified Gradle `8.14.3` (RN `0.83.10` Foojay resolver uses `IBM_SEMERU`, removed in Gradle 9). Windows native compile needs short checkout path ([tablet-sidebar-navigation.md](../testing/tablet-sidebar-navigation.md)).
- App ID `com.unlikeotherai.nessie`; release plugin refuses without all four `NESSIE_ANDROID_*` vars; never Expo Cloud or committed keystores.
- FCM: ignored `mobile/google-services.json`, supplied in `direct-download-release` as `NESSIE_ANDROID_GOOGLE_SERVICES_JSON_BASE64` (Firebase service-account private key stays in Nessie encrypted push credential store only; [android-fcm-prerequisite](../running-the-apps/mobile.md#android-fcm-prerequisite)).
- Crashlytics: Android `google-services.json` + iOS `mobile/GoogleService-Info.plist` (`NESSIE_IOS_GOOGLE_SERVICES_PLIST` file env var on EAS; [native-crash-reporting-prerequisite](../running-the-apps/mobile.md#native-crash-reporting-prerequisite)).
- Actions builds/checks APK cert SHA-256 fingerprint `B6:23:2D:20:5D:9B:19:1F:6A:94:74:CF:89:91:83:AA:31:3D:18:73:E8:9C:1D:DC:27:3A:13:06:FF:08:88:70`. Keep offline backup of keystore/password. Future Play `.aab` uses separate Play upload key after transferring encrypted app signing key to Play App Signing ([mobile.md#android](../running-the-apps/mobile.md#android)).

## Public Git dependencies

- Full commit SHA pins + root pnpm HTTPS overrides + frozen lockfile (zero tokens/SSH): `@deep/agent`, `@deep/identity`, `@deep/memory` (`UnlikeOtherAI/deep.agent`), `@remember-ninja/learning` (`UnlikeOtherAI/remember.ninja-learning`; server repo never needed). Lifecycle-disabled installs: [private-git-preparation.md](../testing/private-git-preparation.md).
- Dev coding-session SQLite state is independent of Remember CLI; uploaded task-set reader uses built-in `node:sqlite`. API `geoip-country` builder uses `ip-address` 10 native BigInt accessor.
- Frozen installs read all `patchedDependencies` before workspace filters: keep `api/patches/`, `packages/knowledge/patches/`, `mobile/patches/` in every Docker context (incl. standalone gateway) and copy before `pnpm install`.
- The app, admin, and web images mount the BuildKit pnpm store and per-image BuildKit Turbo cache (`TURBO_CACHE_DIR=/root/.cache/turbo`, IDs `turbo-cache-app` / `turbo-cache-admin` / `turbo-cache-web`) during the Turbo build so unchanged workspace packages and T3 engine downloads reuse cached outputs on persistent build hosts when a source change invalidates the build layer.
- `@prisma/client` `6.19.3` is patched: looking up `prisma.<model>.findUnique|findFirst|create|update|upsert|delete` rebuilt the model's field map with one object copy per field (1.8 ms of CPU for Organization), which kept the production API's thread busy. The patch keeps one map per model. On a Prisma upgrade regenerate or drop it; `packages/db/test/prisma-delegate-lookup.test.ts` fails when it is missing.
- Claude Agent SDK `0.3.316` pins patched Zod `4.6.7` directly (peer removed) so executor stays on Zod 3; verify with `pnpm --filter @nessie/executor-protocol test:t3-session-contracts` after building protocol.
- Retain `childConcurrency: 1` in `pnpm-workspace.yaml` while on affected pnpm 10 (prevents `ERR_PNPM_ENOENT` rename race from concurrent patching + hoisted copy, pnpm #13627 / #13646).
- Builderella recipes that share `pnpm-hoisted-modules-fixed` use `scripts/builderella-install.mjs` for the full frozen workspace install. The fixed slot holds a directory named `node_modules` so hoisted packages can resolve their dependencies. Windows pnpm records the absolute virtual-store path inside that directory. Keep filtered installs in a separate cache.

## Lint gates and generation ordering

- Backend image pins Node 22 Debian Trixie slim (document reader glibc/C++ ABI) and runs `node scripts/check-document-readers.mjs` post-compile ([document-extraction.md](document-extraction.md)).
- Executor macOS native build runs strict SwiftLint before runtime prep/compile (CI installs SwiftLint + XcodeGen).
- Windows tray and macOS executor share `executor/packages/executor-console` (include in both bundle inputs + Windows CI scope). Test `executor/windows-common` + both hosts; Windows service crate: `cargo test --manifest-path executor/service-windows/Cargo.toml -- --test-threads=1` (shared temp parent ACL watcher).
- Root `pnpm build`, `make build`, and Dockerfiles are lint-gated. Partial Docker contexts must copy `eslint.config.js` + imported root scripts (`Dockerfile.admin` copies all of `scripts/`). CI `Production Image` matrix builds changed Deploy Dockerfiles unpushed; main reuses unchanged images ([redeploying.md](../deployment/redeploying.md)).
- Root `pnpm build` / `pnpm typecheck` generate Prisma client once before Turbo (with `@nessie/cli` excluded), then build/typecheck CLI separately (concurrent generators race and erase Prisma exports). Cold tagged preflight passes `TURBO_SCOPE=--concurrency=2`.
- **5 GiB compiler heap cap (`--max-old-space-size=5120`):** Applies to every TS compiler + admin Vite build (never raised; runtime/tests keep normal budgets; JSON imported via default export so Rollup builds hidden source maps within cap). Max 2 concurrent compilers in CI/smoke/image builds (app image 1, admin/web 2; override `--build-arg TURBO_CONCURRENCY=<n>`; remote cache args `TURBO_API`, `TURBO_TEAM`, `turbo_token` secret). Check headroom cold (`tsc --extendedDiagnostics`, `--generateTrace`).
- **Worker production build** excludes colocated `src/**/*.test.ts` suites from declaration and source map emission to stay within the 5 GiB compiler heap. `worker/tsconfig.typecheck.json` still checks them, and the test runner executes their TypeScript sources.
- **Workspace declaration boundary:** `worker/tsconfig.workspace-declarations.json` maps workspace packages + subpaths to `dist/*.d.ts` (only in `tsconfig.build.json` / `tsconfig.typecheck.json`; keep `tsconfig.json` source-based for `tsx`). Used by API, worker, admin, executor-manage, team-admin, dashboard, mcp-manage, `@nessie/t3-session-gateway`, and worker tool-group harness.
- Explicit mappings precede the wildcard: `executor/packages/*`, T3 `dist/types/{index,settings,relay}.d.ts`, engine `dist/engine-types/index.d.ts`, client `dist/engine-types/client.d.ts`, Claude SDK `dist/claude-sdk/runtime.d.ts`, vendored billing protocol. Verify: `turbo run test:build-declarations --filter=@nessie/api --concurrency=1` (with `DATABASE_URL` exported; `api/test/build-declaration-boundary.test.ts` needs no Postgres) + `test:t3-session-wire`.
- Admin/web contexts include full frozen session producer, ordered T3 patch families, `executor/src/t3-session/requests/`, and executor licence. Metadata-only lock check: `corepack pnpm install --lockfile-only --frozen-lockfile --ignore-scripts --ignore-pnpmfile --offline`.
- **`@nessie/api` & `getPrismaClient`:** `@nessie/api#typecheck` checks services/contracts in a referenced project (temp decls in `.artifacts/compile-cache/typecheck/**`), then checks full project `noEmit`. `@nessie/api#build` emits unbundled ESM to `dist/**` via `esbuild` and verifies expected paths (removes stale paths atomically). `@nessie/t3-session-gateway` compiles separately from API. Keep every `PrismaClient` at default type arguments (`Prisma.PrismaClientOptions` annotation).
- **Local Turbo cache & parallel lint gates:** `scripts/with-turbo-cache.mjs` appends `TURBO_SCOPE` and defaults `TURBO_CACHE_DIR` to `~/.nessie/turbo-cache` outside CI (when `TURBO_CACHE_DIR`/`TURBO_API` unset; no `TURBO_FORCE`).
- Root `pnpm lint` runs 3 uncached git/index checks (`lint:release-notes`, `lint:migrations`, `lint-no-screenshots.mjs`), then 15 parallel `//#lint:*` gates via `scripts/lint-repo-gates.mjs` (explicit `inputs`, `outputs: []`, ignores `TURBO_SCOPE=--affected`), then `with-turbo-cache.mjs run lint`. `@nessie/t3-session-source#build`/`#typecheck` invoke `prepare:engine` internally only on cache miss.
- Incremental metadata: `.artifacts/typecheck.tsbuildinfo` (`!e2e/**` excluded from admin inputs). `pnpm test` via `scripts/turbo-scoped.mjs` shares `~/.nessie/turbo-cache` for `^build` while setting `TURBO_FORCE='true'` outside CI on `test` tasks. `pnpm lint:component-partitions` checks 10 API / 8 Worker / 6 Admin partitions. Root scripts never rely on shell `$NAME` expansion (`cmd.exe` on Windows; `scripts/turbo-scoped.test.mjs`).

## Database incremental build cache

- `@nessie/db` stores build metadata at `packages/db/dist/tsconfig.build.tsbuildinfo` (inside Turbo's `dist/**` output) so JS, declarations, and fingerprints cache/restore atomically. Source-only `tsconfig.json` keeps `packages/db/tsconfig.tsbuildinfo` separately. Preserve failed artifacts when diagnosing stale-export load failures ([route-size-boundaries.md](route-size-boundaries.md#retained-runtime-failure-and-repair)).

## Migrations are immutable

- Never rename, renumber, delete, or edit committed folders under `api/prisma/migrations/`. `pnpm lint:migrations` enforces against merge-base and warns on non-`CONCURRENTLY` indexes on `messages`/`task_events`/`runs`/`audit_logs`. `upgrade-path` CI replays `api/prisma/upgrade-fixtures/baseline.sql.gz` (regenerate via `scripts/generate-upgrade-fixture.mjs`) with `prisma migrate deploy` ([deployment.md](../deployment.md)).

## Package-manager distribution

- Homebrew CLI/casks, signed APT/RPM repos, and WinGet use immutable publisher-verified artifacts; build candidates separately from publication ([releasing-executor-packages.md](../releasing-executor-packages.md)).

## Embedded Kelpie SDK inputs

| Platform | Inputs & packaging invariants |
| --- | --- |
| macOS (`vendor/kelpie`) | `scripts/prepare-kelpie-apple.sh` verifies pin, builds `NessieKelpie.framework` (WebKit, 6 C++ libs, Metal inference, `Resources/KelpieBrowserResources.bundle`; no CEF/standalone launcher; Store keeps no executor). Needs CMake, Ninja, SwiftLint, Tuist (`.mise.toml`; `setup-kelpie-apple`). Explicit env allowlist; signed by containing app. Log: `OUT_DIR/kelpie/build.log`. |
| Windows | `scripts/prepare-kelpie-windows.ps1` (PS7, CMake, Ninja, VS x64) builds in short ignored `.artifacts/k` (avoids 260-char CEF path limit; disables CMake test targets; ordinary drive paths, never UNC for `cmd.exe`/`pnpm.cmd`). Stages PE/CEF/locales/licenses under `resources/kelpie-windows` → `kelpie/`. `NESSIE_WINDOWS_SIGN_COMMAND` signs PE files; helper checks Artifact Signing profile + matching CEF leaf certs (bootstrap, client DLL, `chrome_elf.dll`). Inherited private pipes + kill-on-close job; no arbitrary endpoints/args; UOA subject selects profile. Log: `.artifacts/k/build.log`. |
| Android | `core/android` Gradle included build (AGP `8.12`, own Kotlin/Compose pins); Expo module/private Activity in `mobile/modules/nessie-kelpie` (Compose BOM `2025.09.01` for Kotlin `2.1` lint compat; keep lint enabled). Plugin excludes `META-INF/INDEX.LIST`, merges Netty metadata + `LICENSE.md`/`NOTICE.md`. Host verifies UOA owner before setting profile. |
| iOS | Prebuild adds `core/apple/KelpieBrowser.podspec` + `native/kelpie/apple/NessieKelpieHost.podspec` (6 C++ libs + portable CPU inference, empty credential env, no Git metadata). EAS pins `macos-tahoe-26.6-xcode-27.2` (iOS 27.1+ SDK for scene accessories & iPhone Duo hinge). `mobile/scripts/prepare-kelpie-ios.mjs` installs CMake/Ninja/SwiftLint, lints, checks SDK floor. Single React root; modal/connected-display scene (iOS 27 scene accessory, older noninteractive external role). |

- Cargo prints last 80 log lines on prep failure; generated frameworks/trees stay ignored outside Git.
