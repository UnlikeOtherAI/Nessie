# Admin release versions and native updates

Run `pnpm lint:release-notes` for format, immutable-history, mandatory-PR and
10,000-entry scale checks. Run `pnpm exec turbo run test:native-admin-cache --filter=@nessie/admin
--concurrency=2` with `DATABASE_URL` exported. It covers bundle identity,
archive publication, API error classification and deployment allocation. The
allocator test requires Linux/POSIX `flock` (Windows explicitly skips that test).
It checks concurrent replicas, patch/minor/major sequencing, restarts, rollback,
interrupted metadata publication and corrupt-state refusal. Root scope checks
include `node --test scripts/ci-scope.test.mjs`.

For the rendered app, build the production fixture with normal admin build
prerequisites, then run local headless `@nessie/admin test:e2e:admin-release-versions`
with `NATIVE_ADMIN_CACHE_DIST` and an external `NATIVE_ADMIN_CACHE_EVIDENCE`
directory. The real HTTP fixture covers desktop/phone version labels,
API-failure recovery, Update/Not now, integrity-failure retry and process restart.
Release-note coverage includes lazy reads, combined PR entries, paging, failure
and retry, English content with translated controls, and the centred 80% viewport
cap with scrollable content and reachable decision buttons.
Browser suites remain outside CI. See [admin release versions](../../standards/admin-releases.md).

Run `node --test scripts/native-admin-update-menu.test.mjs` for update discovery,
dismissal, restart, offline reopening and install retry. The test uses the actual
cache client with an isolated worker transport. Run `pnpm --filter @nessie/admin test:e2e:update-menu` with the same environment
variables for current-version hiding, dismissal, restart, menu reopening, failed
installation and retry at desktop and phone widths. `NATIVE_ADMIN_CACHE_BEFORE=1`
captures the base menu. The release-version journey also checks menu reopening.
