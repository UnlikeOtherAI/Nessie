# Machine-first code pairing

Back to the [executor protocol overview](overview.md#42-machine-first-pairing).
The person-facing guide is [executor pairing](../executor-pairing.md).

1. The machine enters pairing mode in Nessie Computer (**Connect a team**) or
   its interactive CLI.
   It prepares an Ed25519 key and signed descriptor in owner-only local state
   before asking for a code. The private key and selected workspace stay local.
2. A signed start request registers the machine before any organisation is
   chosen. The server returns **eight digits**, including any leading zero,
   with a ten-minute lifetime. The code locates this attempt; it cannot
   authenticate a daemon or replace the registered public key.
3. In **Admin › Computers › Add a computer**, a signed-in person enters the
   code, or arrives with it: the app's **Open Nessie to finish** opens
   `/admin/computers?create=1&code=<code>`, a one-shot intent the page strips
   on capture, so the code never stays in history. Nessie looks the code up
   (`POST /api/executor-pairing/preview`), shows the computer's name and system and
   asks **Connect**; nothing is claimed before that press. No fingerprint is
   shown: the claim still sends the previewed fingerprint, which binds it to
   the key the person was shown. The computer is added to the selected team as
   the person's own private computer.
4. **The claim is the pairing.** In one transaction it consumes the code,
   takes the machine key's lock and refuses a key already bound to another
   executor row, creates the executor with the code's public key and
   fingerprint bound, sets it `offline`, and records `confirmedAt`. Audit
   records `executor.pairing.claimed` (the person) and
   `executor.pairing.confirmed` (the activation). The claimant's authority is
   resolved live before the transaction, so a revoked membership or a team the
   person no longer belongs to refuses the claim. Private scope initially
   assigns the claimant as its human administrator. Project and organisation
   scopes keep their existing entitlement rules. Team selection does not
   invent a new team access scope. There is no confirmation on the machine.
5. Signed machine polling answers `waiting`, `confirmed`, `expired`,
   `rejected` or `reused`. `confirmed` carries the claiming organisation and team, resolved
   live through the claimant's identity; the machine then durably saves paired
   state before discarding its preparation record, starts its daemon, and shows
   **Connected to** that organisation and team with a one-click **Remove**. A
   lost answer is simply the next poll.
   Starting again resumes a waiting attempt or completes a confirmed claim.
   Only a signed poll returning `expired` retires the preparation and creates
   a fresh request and key. Local clock expiry or a failed poll cannot discard
   a possibly claimed attempt, and retry never sends a cancellation.
6. The executor stays `offline` until normal signed daemon presence succeeds;
   only then is it online. The website waits for that.

The machine's decision endpoints remain for clients released before the claim
activated pairings. `POST /confirm` answers an already activated claim with a
matching digest by repeating `confirmed`, idempotently, and changes nothing.
`reject` and `cancel` close the attempt: before a claim they retire the code;
after one they revoke the executor the claim created with the same fence as a
sign-off (sessions stop, leases and standing policies end, the holders are
told) and audit `executor.pairing.rejected`. From the person's side both mean
"this computer said no to that team".

Cancellation is a durable local intent, written with its signing key before
the request is sent. Closing the dialog does not discard it. Normal background
polling and startup recovery retry cancellation until the server acknowledges
the exact attempt, without activating a claim that arrived in the meantime.
If cancellation precedes a lost mint, the server records a rejected tombstone
under the same request/key locks. A late mint cannot reopen that attempt.
Creating a tombstone uses the mint rate limit; acknowledged retries do not.
A missing legacy receipt can revoke its exact machine key but never reconstructs
accepted pairing authority. These rejected-only rows retain no executor or
claim reference and follow the ordinary disposable-code retention window.

## Reusing a connected team

Local activation is serialized across the person's connection folders. A fresh
signed `/connection` read compares server origin, organisation ID and team ID;
display labels never establish identity. A correctly signed read of a revoked
connection returns HTTP 410 with `EXECUTOR_PAIRING_CONNECTION_INACTIVE`, without
names. It does not block another team. Transport failures remain unknown and
cannot authorize another connection.

When the team already exists locally, `/reuse` requires both machine keys to
sign the same pairing ID, original accepted executor and claim digest, retained
executor ID and fresh timestamp. Under the pairing and executor locks, the
server checks both connections' organisation, team and pairing owner. It revokes
only the redundant connection and records `reusedAt` and `retainedExecutorId`.
The original accepted `executorId`, `confirmedAt` and `claimDigest` remain intact;
the retained computer's keys, grants and owner evidence do not change. Explicit
cancellation cannot be changed into reuse.

An attempt that ends before any daemon was heard from (`lastSeenAt` is null)
leaves no computer behind: reuse, cancellation and code expiry set `removedAt`
as well as revoking the row, so the Computers list never shows a disconnected
twin beside the real computer. The row itself stays for its receipt and audit
trail. A computer that connected even once stays listed as disconnected.
Migration `20261116112000_executor_unseen_pairing_cleanup` applies the same
rule once to attempts that ended before it existed.

The machine's next signed poll recovers `reused` with a separate
`reusedConnection` display reference after a lost response. It checks its local
retained connection again before clearing the pending key. This is not a claim
that lets the new key authenticate as the retained computer.

The browser reads its attempt at `GET /api/executor-pairing/:pairingId/outcome`.
That read requires the original claimant's current access in the selected team
and separately checks access to the retained computer. It is the one human read
that looks past the attempt's removal, so the dialog still learns how its own
attempt ended. The existing Add a
computer dialog follows that computer automatically. Reuse adds no human
authentication, permission or confirmation step. Explicit cancellation still
shows the existing cancelled state.

The `test:executor-pairing` Turbo gate includes real PostgreSQL proof, competing
reuse, retention and cancellation regressions. The local
`@nessie/admin test:e2e:executor-pairing` journey covers reuse and cancellation
through the real dialog on desktop and mobile. Public client tests cover a
restart after lost reuse/cancel responses; the native-console renderer checks
that a cancelled dialog stays closed while background recovery continues.

**Security trade-off.** With no confirmation on the machine, anyone who learns
a live code within its ten minutes can attach that machine to their own team:
the code is the only thing that ties the person to the machine. What bounds
it: a code lives ten minutes and works once; one key has at most one live
code; preview and claim are limited per account and per source address, and
the limiter fails closed; the claimant must be a current member with authority
over the scope they choose; and the machine says which organisation and team
took it, selects that team, and offers **Remove**, which signs off and revokes
the executor at once. What it does not bound: a code read over someone's
shoulder or copied from a shared screen during those ten minutes. Show the code
only to the person pairing.

**Retention.** Unaccepted or unlinked code rows live until expiry plus 24 hours,
so a late poll still hears its outcome. A confirmed code linked to a computer
is its durable pairing receipt and remains until that computer is removed.
Authenticated reconnects use its original ID and machine key to establish
session-source provenance; the receipt never grants current human authority.
The ten-minute code expiry and single-use claim checks still apply.
The API maintenance loop (`sweepExecutorPairingCodes`, every five minutes under
its own lock) deletes only disposable rows in bounded batches and rechecks
acceptance when deleting. It never reconstructs a receipt removed by an older
release from current ownership. Such a computer needs a new explicit pairing. The same sweep
revokes, in every organisation, any executor left in `pending_pairing` by a
code claimed before claims activated pairings, once that code has expired.

Current clients include the original `machinePublicKey` in their signed poll.
If the code row has been swept, the server verifies that proof before taking
the same pairing-id/key locks as minting and claiming. It recovers only the
canonical executor with that exact key and fingerprint, resolves its claiming
organisation/team live, and returns `confirmed` without changing any state.
A revoked or never-activated executor returns `rejected` without a claim.
When neither an executor nor a live attempt has that key, the result is
`expired`. An unrelated live attempt, wrong proof or unavailable identity
service refuses recovery and leaves the local key intact. Older polls without
the optional key retain their existing behavior while the code row exists.

Minting is rate-limited by source (twenty codes in ten minutes: Nessie Computer
asks for one each time its Add dialog opens, and an office shares one address),
and preview/claim share per-account and
per-source limits backed by the distributed rate limiter. Codes are single-use;
concurrent claims cannot produce two executors, and a second claim of the same
code by anyone but the same person repeating the same claim is refused.
Polling and decisions require
fresh domain-separated machine proofs. See the authoritative request/response
schemas in `executor/packages/protocol/src/executor-pairing-code.ts`.

Creating a cancellation tombstone after a lost mint uses that same mint
budget; retrying an existing cancellation uses the machine budget. The focused
`test:executor-pairing` Turbo task covers the database and API packages. Its
route regression checks cross-replica cancellation limits, duplicate reuse,
the browser's retained-computer outcome and proof-gated inactive responses.
Run it with an isolated `DATABASE_URL`; a run without one is not database evidence.

An existing local pairing is shown by its organisation and team before a
replacement is offered. Replacement requires explicit local agreement and a
proof from the old machine key; it revokes the old executor instead of leaving
an abandoned active row. Different teams keep separate local connections and
permissions; adding the same team reuses its existing connection.

Organisation and team names on a claim are display-only projections resolved
without a person: UOA's public team lookup for SSO-bound installs, the local
names otherwise ([team names](team-names.md)). Only stable references are
retained; pairing creates no duplicate identity, membership, or organisation
hierarchy store. The claimant's authority is decided live when they claim.

The older enrollment endpoints remain an operator/older-client protocol;
the current website, tray and menu bar no longer present invitations or shell
commands. Legacy confirmation cannot activate a code claim because it has no
`ExecutorEnrollment` record.

