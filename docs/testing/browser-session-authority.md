# Personal browser, cookie import and coding-session authority

The Browser column and worker choose a personal store from the canonical private
home and the original prepared human authority. An implicit personal destination
fails closed when that authority is absent, revoked or unavailable; it never
changes into the team store. UOA-bound installs read no local membership mirrors.

Cookie offers bind the selected destination team, source computer pairing team
and stable original human custody reference. Upload prepares that original before
locking the source connection, consumes it while claiming the offer, and rechecks
it before provider work and immediately before writing cookies. Current sign-in
state cannot replace the captured original. Offers created before this capture
was available are refused and expire normally.

Pending offers expire to failed. Import claims expire after at most 120 seconds
and become unknown, including claims created before leases existed. Status
reads, signed daemon polls/uploads and the existing browser reaper reconcile
these states. Completion requires the same unexpired claim ID; stale success or
failure cannot overwrite recovery. No recovery path replays cookies.

Browser release also has a 120-second claim. The reaper takes over an expired
release even before the browser TTL, retries the same remote session stop and
requires terminal provider evidence. A rejected repeated stop can succeed only
if a provider read proves the session terminal. Every completion/failure write
is fenced by claim ID and deadline.

Coding-session reads, mutations and delivery use the same exact-team authority
and product grant predicate. Event and alert producers enumerate product
candidates only; their scopes never establish human authority. Bound share
recipients come from a fresh exact-team UOA roster; names and email addresses
are display-only reads. External sessions remain owner-only.

## Focused checks

Run on Maxis with dependencies installed, Prisma generated, a migrated isolated
database, and DATABASE_URL exported. Use bounded Turbo concurrency.

- `pnpm exec turbo run test:finance-browser --filter=@nessie/browser-cloud --filter=@nessie/worker --filter=@nessie/api --concurrency=2`
- `pnpm exec turbo run test:computer-data --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=2`
- `pnpm exec turbo run test --filter=@nessie/executor-manage --concurrency=2`
  also covers session start, pagination and cross-team placement affected by the
  shared session-access predicate.
- Scoped lint, typecheck and build for browser-cloud, executor-manage, API, worker
  and the changed website docs; rebuild the worker before running the local API.
- `pnpm lint:translations`, migration validation and the upgrade-path gate.

The new database regressions cover private-agent and PA homes without mirrors;
signed cross-team import refusal, expiry, original-credential revocation and late
completion; session email share/read/revoke and delivery; and concurrent browser
release takeover with both late success and late failure. Endpoint unit tests
reject suffix lookalikes before any dial. These do not prove live provider behavior.

## Hands-on verification

Use the real Browser column in a private agent/PA conversation: choose Personal,
check unavailable/revoked access never selects Team, then request a Chrome import
from the same-team computer. Check a timed-out offer, interrupted upload and
unknown outcome without replay. Interrupt a browser release in an isolated
fixture and confirm restart/reaping ends the same provider session and permits
reopening/resetting the saved store.

Use Dev → session → Share session → Add viewer; open it as the recipient, remove
the viewer, and check REST plus an already-open realtime connection stop showing
the session. Repeat with team removal, revoked original custody and unavailable
UOA. A session started outside Nessie stays owner-only.

Check `/docs/browsers` and `/docs/development` at 1280 and 390 pixels, also under
a non-English header. Capture only their changed states for the integration PR.
No native component source is changed; resolve native input scope on the final
integrated diff before scheduling any native work.
