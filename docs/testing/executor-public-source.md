# Public executor source verification

These gates cover extraction, source-pin expansion, native input selection and
the private consumers of the public protocol and shared transport. They do
not establish installed update or credential-custody eligibility.

In the private Nessie worktree, initialize the pinned public source and run:

```sh
git submodule update --init --recursive
node scripts/verify-executor-source.mjs
node --test scripts/executor-source.test.mjs scripts/native-build-inputs.test.mjs scripts/release-components.test.mjs scripts/executor-menu-bar-release.test.mjs scripts/executor-windows-packaging.test.mjs
pnpm exec turbo run typecheck --filter=@nessie/schemas --filter=@nessie/runtime --concurrency=1
pnpm exec turbo run test:build-declarations --filter=@nessie/api --concurrency=1
```

These typechecks and the declaration-resolution gate do not connect to Postgres.
The gate verifies every concrete export of the API's transitive workspace
dependencies, including wildcard exports from the pinned public packages.
Database-backed tests require the
isolated database and exported `DATABASE_URL` in the testing standard.

In a separate public executor checkout, run `pnpm install --frozen-lockfile`
and `pnpm verify`. Public verification requires no private Git dependency,
Nessie database or production signing credential. The public CI also runs
native Windows, macOS and Linux checks. Portable installer-plan tests run on
all hosts; they do not compile, install or sign an operating-system package.

Windows owner-only state tests require the native ACL helper beside their Node
runtime. An unsigned development helper cannot establish signed runtime custody
or authorize personal execution. A source-only Windows MCP run that cannot
prove managed process-tree clearance remains a failed/unverified journey;
do not relax the production guard to make that fixture pass. Use the actual
signed package for the separate installed acceptance gate.

The [migration and update plan](../plans/2026-11-05-executor-public-repository.md)
owns the remaining real pairing, sandbox, personal-inference, native install,
upgrade, active-work and recovery journeys. Do not report those as covered by
source compilation or unit tests.
