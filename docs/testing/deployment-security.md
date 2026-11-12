# Deployment security verification

Scope: Docker secret exclusions, pinned SSH, durable promotion state and the
shared source/configuration lock. No product UI, browser journey, database schema
or native app changed. The operator doorway remains Actions → Deploy → Run
workflow. Do not dispatch production to test this candidate.

## Portable gate checks

Run from the candidate's owning worktree. These are root-script checks, not
package tests, and require no compilation:

```sh
node --test scripts/deploy-gate.test.mjs scripts/deploy-live-state.test.mjs scripts/github-board-credentials.test.mjs
git diff --check
node scripts/lint-release-notes.mjs
node scripts/lint-markdown-structure.mjs
```

`deploy-gate.test.mjs` needs the workspace's `yaml` dependency and includes the
metadata deadline suite. Without installed dependencies, the lightweight subset
is `node --test scripts/deploy-live-state.test.mjs scripts/deploy-gate-request.test.mjs`.
It invokes the real gate CLI against a local synthetic metadata server and checks
unknown-state refusal, preserved live identity after repeated no-ops, manual
bootstrap, ancestry and recovery. This is not a GitHub Actions execution.

## Linux transaction and SSH fixtures

Use Maxis's available Linux-container engine for these Linux-specific process
semantics, after checking its load and reserving resources. If unavailable, the
coordinator can arrange the bounded Linux verification on the designated Linux
test host. All source transfer is by Git; do not copy an uncommitted checkout.

On Maxis in PowerShell, from the candidate worktree:

```powershell
$fixtureTag = 'nessie-deployment-security:' + (git rev-parse --short=12 HEAD).Trim()
docker build -f scripts/fixtures/deployment-security/Dockerfile -t $fixtureTag .
docker run --rm --network none $fixtureTag
```

The container contains the tested source and runs as root only in its isolated
namespace. It mounts no host filesystem or Docker socket. Its SSH daemon listens
only on container loopback with generated fixture keys; the private port is not
published. `--network none` permits that loopback exchange but no external calls.
The deployment inventory and authority rejection boundary are synthetic;
`flock`, descriptor inheritance, rsync, SSH host authentication, credential
installers, atomic renames and state sync use their real supported interfaces.

The suites cover a concurrent manual lock, blocked workflow sync, concurrent
credential updates, stale baseline rejection, authority rejection before writes,
equal-size/equal-timestamp source replacement, exact protected-helper bytes,
rollout failure, failure after activation but before the durable record, explicit
retry, mismatched runtime metadata, invalid inherited descriptors, and missing,
unrelated, wrong and correct SSH pins. Require zero skips on this target.
These checks do not establish a real Compose rollout or production host trust.

## Docker contexts, layers and filesystem

On Maxis with Docker available:

```powershell
$env:NESSIE_DOCKER_CONTEXT_TEST = '1'
try { node --test scripts/docker-secret-context.test.mjs }
finally { Remove-Item Env:NESSIE_DOCKER_CONTEXT_TEST }
```

This builds isolated scratch images with each actual ignore policy and the
manual backend's broad `COPY .` operation. It checks nested synthetic secret
sentinels in exported layers and the final filesystem, while retaining source,
example templates and the Keynote fixture. It creates and removes only its own
randomly named images/containers. It does not compile the application or inspect
previously published images.

Before final integration, also exercise the supported Compose backend build with
synthetic host environment files in an isolated verification checkout, inspect
the resulting image layers/filesystem for the sentinels, and verify the gateway
image with its separate ignore file. Use the documented private dependency
preparation; never introduce real credentials as sentinel files or build args.
The normal scoped production image build checks remain required.

## Existing preflight and credential regressions

Run the API package tests through Turbo on the coordinator's prepared Linux
verification checkout with `DATABASE_URL` exported, as required by the testing
standard. The changed focused files are:

- `api/test/deployment-credential-installers.test.ts`
- `api/test/deployment-encryption-preflight.test.ts`
- `api/test/deployment-internal-service-secret.test.ts`

The isolated fixtures copy the shared lock/writer and use a temporary lock inode;
they never use `/var/lock/nessie-redeploy.lock`. The full supported invocation is
`pnpm exec turbo run test --filter=@nessie/api --concurrency=2`; a coordinator may
register a focused `test:deployment-security` task containing only the three
files above with `node --test --test-concurrency=1 --import tsx`. Those three use
only Node builtins and shell commands, so the focused task needs no build or
database prerequisite and must remain uncached.

Run applicable repository lint and the focused TypeScript fixture lint on Maxis.
No standalone application typecheck/build, database behavior or browser/native
verification is implied by passing the root fixture suites. Report the exact
revision, target, passes, skips and remaining checks before integration.

## Credential conversion restart

Run `node --test scripts/deployment-secret-conversions.test.mjs` on the bounded
Linux test target. It uses the actual deployment state writer and conversion
functions with synthetic Compose responses: migration-complete retry after a
failed converter, retained marker, live-holder refusal, fresh installation, and
malformed-history refusal. The main deployment gate imports these tests.
On Windows they explicitly skip; that is not Linux acceptance.

The root trigger command delegates to its API-owned script so workspace package
resolution uses API dependencies. Exercise both converters against the migrated
isolated database and its test encryption ring before any real rollout.
