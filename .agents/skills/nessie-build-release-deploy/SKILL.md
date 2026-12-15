---
name: nessie-build-release-deploy
description: >-
  Nessie production deployment (Hetzner, exact-SHA promotion, credential-authority
  cutover), Docker/admin bundle budgets, desktop/macOS/Windows/Android/iOS builds
  and signing, Executor package distribution & managed runtime custody, private Git
  dependencies, Sentry error reporting, local state, and dev ports. Use before
  touching builds, Dockerfiles, deployment, signing, mobile/desktop releases,
  migrations, or local state paths.
---

# Nessie Build, Release & Production Deployment

## Production deployment (Hetzner)

- Production is **self-hosted on Hetzner** (`178.105.82.46`) as Docker containers behind the host's shared Caddy edge proxy — **not** GCP Cloud Run ([docs/phase2-gcp-deployment-spec.md](../../../docs/phase2-gcp-deployment-spec.md) is retired).
- URLs: public web `https://nessie.works`, browser sign-in `https://nessie.works/login`, admin `https://<organisation>.nessie.works/<team>/…`, API `https://api.nessie.works`.
- Authoritative guide: [docs/deployment.md](../../../docs/deployment.md) (first deploy, redeploy, compose files, proxy trust, config reference, MCP secret store, SSO).
- `infrastructure/terraform/` and `.github/workflows/deploy-gcloud.yml` are the unapplied planned Cloud Run topology (no push trigger); runbook: [docs/deployment/gcloud.md](../../../docs/deployment/gcloud.md).
- **Exact-SHA promotion:** The serialized Deploy workflow promotes the newest `main` commit verified by its own trusted main CI run or by a branch run on its identical Git tree (with all three images saved and a verified first parent). Automatic wake-ups never re-ship or roll back live state; a request timeout never grants promotion eligibility. Read [redeploying](../../../docs/deployment/redeploying.md) before changing deployment automation or source-revision metadata.
- **Credential-authority cutover:** Server Codex retirement and UOA identity cutover require the protected external compatibility floor (UOA capability `2`) and non-rolling holder stop proof; follow [server Codex retirement](../../../docs/deployment/server-codex-retirement.md), including its exception to backup rollback.
- **GitHub board OAuth credentials:** Deploy from Actions secrets through SSH stdin; follow [project board sources](../../../docs/deployment/configuration.md#project-board-sources).

## Builds, heaps, caches & dependencies

- **Master build standard:** Read [docs/standards/build-and-release.md](../../../docs/standards/build-and-release.md) before building desktop/App Store bundles, changing build pipelines or Dockerfiles, or touching `api/prisma/migrations/` (migration immutability, lint-gated root builds, Prisma generation ordering, macOS Developer ID signing/notarization — never ad-hoc unless Ondrej explicitly asks — keyless OIDC Windows signing, per-component Windows edge releases, workspace patches in filtered Docker contexts, backend document-reader ABI/smoke checks).
- **Heaps & Turbo boundary:** Heavy Prisma compilers and admin bundling use bounded 5 GiB heaps (never raise past 5 GiB). API/worker builds, typechecks, and the focused tool-group harness share the workspace declaration boundary after Turbo's `^build` prerequisite (including separately compiled T3 transport); typecheck retains `^typecheck`, `getPrismaClient` constructs at default type; unbundled `esbuild` API builds, parallel Turbo-cached root lint gates (`scripts/lint-repo-gates.mjs`), cross-worktree `~/.nessie/turbo-cache` (`scripts/with-turbo-cache.mjs`), and `.artifacts/typecheck.tsbuildinfo` caches are all documented in [lint gates and generation ordering](../../../docs/standards/build-and-release.md#lint-gates-and-generation-ordering).
- **Admin bundle budget:** `pnpm --filter @nessie/admin build` produces `dist/` with Brotli/gzip copies and fails locally over its size budget (CI fails branches only for added weight); `pnpm --filter @nessie/admin preview` serves it (prod/CI only, not the dev loop). See [hosted admin delivery](../../../docs/standards/build-and-release.md#hosted-admin-delivery-and-the-bundle-budget).
- **Backend image & desktop ordering:** Backend image installs `libarchive-tools` for Documents archive browsing/extraction ([knowledge-base requirements](../../../docs/knowledge-base-requirements.md)). Linux desktop workflow generates Prisma, builds `@nessie/executor` with workspace deps, and prepares packaged runtime before Tauri builds — keep aligned with Windows desktop workflow. Both executor and T3 source CI legs run `prepare:engine` after prerequisite builds (including cache hits). Run Windows executor service tests serially per [build and release](../../../docs/standards/build-and-release.md).
- **Builderella captures:** Keep `builderella.toml` in Builderella captures so component submissions can verify their recipes.
- **Native CI scope filter:** Native CI and auto-releases share the resolved dependency and build-input filter (including audited browser-only schema exports); unrelated lockfile records, test commands, docs, artwork generators, and other platforms' packaging do not rebuild native apps.
- **Package manager & private Git deps:** Use **pnpm**; dependency patch/build steps stay serialized via `childConcurrency: 1`. Private Git dependency credentials and isolated preparation follow [private Git dependencies](../../../docs/standards/build-and-release.md#private-git-dependencies) (never widen, commit, or log credentials); lifecycle-disabled local installs use [scoped pinned-source preparation](../../../docs/testing/private-git-preparation.md).

## Native apps, mobile & executor packages

- **Build requests:** Install a release on the named device only when requested; unrelated server/agent edits skip native builds.
- **Native admin caching:** Native wrappers retain accepted admin releases with explicit Update/Cancel; shared cache controller, packaged iOS HTTPS document transport, and probe follow [native admin caching](../../../docs/standards/native-admin-cache.md).
- **Desktop (`desktop/`):** Tauri shell for hosted admin. Developer ID releases bundle the local executor; sandboxed Mac App Store / TestFlight builds omit it.
- **iOS & Mac TestFlight:** Use the UnlikeOtherAI Apple team and [Apple publishing guide](../../../docs/publishing-apple-testflight.md). Mac distribution profiles must authorize the shared iCloud container ([Apple bundle preparation](../../../docs/standards/build-and-release.md)). Direct iOS installs use the [identity-checked installer](../../../docs/testing/ios-device-updates.md) — never silently replace a legacy Nessie sign-in with a separate container.
- **Android:** Local Gradle signing only (including CI); never use Expo Cloud. Keep the signing key outside Git per [mobile builds](../../../docs/running-the-apps/mobile.md#android) and [Android signing](../../../docs/standards/build-and-release.md#android-signing) (tagged release preflight bounds Turbo typecheck concurrency on cold runners). On `dictator`: SDK `$HOME/Library/Android/sdk`, Java `/Applications/Android Studio.app/Contents/jbr/Contents/Home` — export `JAVA_HOME` per [toolchain discovery](../../../docs/running-the-apps/mobile.md#existing-android-toolchain-on-dictator).
- **Mobile connection recovery:** Local headless journey follows [mobile connection recovery](../../../docs/running-the-apps/mobile.md#connection-recovery).
- **Executor packages & custody:**
  - CLI packages, Homebrew casks, and WinGet manifests follow [package distribution](../../../docs/releasing-executor-packages.md) (build candidates separately from publication; installed SIWC verification uses the mock-provider Linux candidate in [build candidates without publishing](../../../docs/releasing-executor-packages.md#build-candidates-without-publishing), never a runtime auth override).
  - Download page, `downloads.nessie.works` bucket/manifest, and Publish Downloads workflow follow [public downloads](../../../docs/releasing.md#public-downloads).
  - macOS personal custody uses the Developer ID signed native helper and immutable release in [menu bar builds](../../../docs/running-the-apps/executor-menu-bar-macos.md) (unsigned candidates never enable credentials; SwiftLint strict warnings-as-errors runs before packaging).
  - Installed Linux fixture (`dev:chatgpt-installed-fixture`): [installed Linux journey](../../../docs/testing/executor-chatgpt-installed-linux.md).
  - Managed native launches, immutable releases, Linux/Windows machine custody barriers, and signed Windows launcher manifests follow [runtime custody](../../../docs/executor-protocol/managed-runtime-custody.md). Executor build/test jobs use Node 24; staging probes SQLite authorization under [runtime requirements](../../../executor/docs/automatic-updates.md#runtime-requirements).

## Error reporting, local state & dev ports

- **Error reporting & Sentry:** Server reporting & symbol uploads follow [error reporting](../../../docs/standards/error-reporting.md); grouped bug tickets & receipt-scoped triage follow [Sentry issue triage](../../../docs/standards/sentry-issue-triage.md). Hosted admin CI/Deploy images take public `NESSIE_SENTRY_DSN` from Actions secrets (manual Compose uses host-only `.env`) per [hosted admin diagnostics](../../../docs/standards/build-and-release.md#hosted-admin-diagnostics) and [mobile crash reporting](../../../docs/running-the-apps/mobile.md#native-crash-reporting-prerequisite).
- **Durable local state:** The dev database and uploaded bytes live outside the checkout, never inside a worktree. Read [local state](../../../docs/standards/local-state.md) before changing `infrastructure/compose/docker-compose.yml`, `packages/config`, `packages/runtime`, or any durable storage path.
- **Dev ports:** Local API/admin defaults (5454/5455), worktree overrides (`NESSIE_API_PORT` / `NESSIE_ADMIN_PORT`), and server ownership follow [local dev ports](../../../docs/standards/dev-ports.md).
