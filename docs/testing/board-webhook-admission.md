# Board webhook admission

This is a machine-only correction to the existing provider callback routes.
Board settings, connected tickets and their interactions do not change.

## Admission and authority

Intake parses the original UTF-8 bytes once. Invalid JSON, invalid UTF-8 and
adapter parse failures never become a provider-wide lookup. Tokenless callbacks
must pass the provider adapter's deployment-secret verification before any
source or queue access. Per-source registrations carry the existing random
callback token; its indexed SHA-256 hash narrows lookup before source secrets
are opened. Jira legitimately has no container key and authenticates by that
token. A tokenless Jira callback cannot verify.

Every selected source must pass the same adapter's verification with the shared
`boardSourceWebhookSecrets` context before its epoch or delivery receipt enters
the queue. GitHub and Linear receive their registration secret; Linear retains
its timestamp window. Trello receives the exact configured public callback URL,
including the original token. No decrypted secret enters jobs, logs or a new
store. The worker repeats verification and consumes the original authority epoch
before provider calls or writes, retaining pause, revocation and reconnect gates.

Shared callbacks authenticate with the configured app secret; intake does not
search registration secrets to authenticate a tokenless caller. Nessie's own
registrations already use token URLs. Each matching source is still verified
individually, so an app signature cannot override its registration secret.

## Fan-out, retries and compatibility

Verified sources are captured in pages of at most 100 in one repeatable-read
transaction. All pages commit together; no page is silently truncated. The
transaction has a 30-second deadline. An insert failure, contention or deadline
returns a server error for provider retry and rolls back every page and receipt.
This bounds one request's work; repeated timeout means the transaction capacity
needs investigation, not that the event was accepted. Committed jobs use the
existing queue's retries and captured epochs. A duplicate authenticated receipt
prevents a later request from capturing a reconnected epoch or new sources.

The payload and worker topic remain compatible with already queued jobs. New
receipts use a hashed, authenticated namespace, so an old unverified delivery ID
cannot suppress a valid delivery. Legacy jobs are neither deleted nor rewritten.
For identical provider/token/body bytes, intake reads the legacy page receipts
and carries forward only their captured epochs, including missing captures.
It never substitutes a connection's current epoch for an original capture.
A legacy job and the new authenticated receipt may both run once during upgrade;
existing item fingerprints and original-authority gates retain projection
idempotency. This may repeat provider reads, but does not grant new authority.
Malformed legacy jobs remain subject to the existing queue failure/retry policy.
No schema migration is added; the prerequisite's token lookup index is retained.

## Required verification on Maxis

After the coordinator prepares dependencies, generated Prisma and a dedicated
migrated test database, export `DATABASE_URL`, `TZ=UTC` and the test encryption
ring. Run the existing `test:board-source-authority` Turbo gate sequentially for
`@nessie/team-admin`, `@nessie/worker` and `@nessie/api`, with `--concurrency=1`.
The API gate includes webhook admission, idempotency and routing database tests.
Run scoped lint, typecheck and build for those packages, including the worker
build before any embedded-runtime HTTP check. No native build is in scope.

Coverage added here uses real provider adapters with synthetic signatures:
malformed/unsigned/bad-signature requests, invalid then valid delivery IDs,
Jira token isolation and body-hash identities, GitHub/Linear registration-secret
precedence, Linear expiry, Trello callback URL binding, exact raw bytes, 105-source
fan-out, duplicate receipts, legacy epoch retention, and second-page insertion
failure followed by ordinary retry. Fault injection wraps actual PostgreSQL
transactions; failed fixtures are retained for diagnosis.
The fan-out fixture places the shared container in separate projects of one team,
preserving the unique project/provider/container constraint.

For manual machine-interface verification, start the test API on coordinator-
reserved Maxis ports, check its health, send signed synthetic HTTP callbacks to
the actual public route and inspect this fixture's queue rows. Exercise invalid
then valid same-ID delivery, 105 targets, duplicate delivery and rollback/retry.
Use no live provider endpoints. Record the exact revision and observed rows.

Minis source checks do not establish package, PostgreSQL or HTTP verification.
This candidate remains NOT VERIFIED until those Maxis gates pass.
