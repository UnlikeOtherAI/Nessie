# Commercial recovery worker

Nessie consumes UOA company commercial events with its dedicated
`UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE`, enrolled for the exact company/product.
It sends no fabricated human actor. The background entitlement subject remains
null; payment standing, grace arithmetic, warning stages, recipients, consent
and email receipts remain UOA-owned.

The worker's minute company due positions and expiring leases survive restart.
Storage synchronization, event delivery and phone recovery are independent;
one failed recipient or company does not prevent subsequent due work. The
daily measurement has a separate expiring token fence and five-minute failure
retry. A failed scan retains its last complete bytes and measurement time.

Storage observations combine the current immediate blob counter and latest
complete logical DB snapshot, with its version, time and monotonic revision.
UOA rejects stale revisions. Lost observation acknowledgements resend the same
observation ID. Required whole-block capacity uses a stable company/block
operation ID and identical minimum-capacity body. Every poll can resume setup
or pending payment while the latest daily scan is current, using the separate
UOA storage mandate. Immediately before new capacity requests, the shared
daily-measurement freshness guard pauses expansion if a scan is due. A failed
scan retains its complete bytes and timestamp; observations, authoritative
purchased headroom and existing reads/text remain available. A completed scan
automatically lifts that temporary measurement hold without a billing downgrade.

Each event recipient is revalidated through the existing live `/org/me`
delivery entitlement reader, using only stable linked subject/epoch references
(no upstream credential refresh), then a fresh COMMERCIAL_WORKER event feed
checks the current owner/admin recipient immediately before delivery. A private
home is chosen among that person's live teams. The alert and own PA message
commit with their actual durable acceptance IDs under one incident/recipient/
stage lock. No inference runs and no email acknowledgement is manufactured.
Email belongs to UOA. Interrupted acknowledgements resume those same local
receipts. Typed `commercialNotice` metadata renders in the viewer's language;
phone final-warning deadlines show at least 24 hours from local delivery, even
when the original seven-day deadline has passed.

Phone release matches the UOA resource to its exact successful acquisition
operation, local company, provider account and number SID. Provider reads check
the exact SID and number. A fresh verdict binds company/product/incident/
resource/account/number and expires within ten seconds. Local sends are fenced
before DELETE. The shared SMS number lock and operation claim serialize retries. After a lost
provider response, exact provider absence records durable release proof before
UOA's idempotent number-end endpoint retires billing; that endpoint independently
checks absence. A provider release is never recorded as payment. Pending local
operations remain recoverable even after the original event is retired.
Human and commercial release share `sms-release-operation.ts` and
`sms_operations`. Commercial audit attribution is a service; no fake human
actor is stored. The forward migration adopts any early commercial receipt
into that core without erasing evidence. A failed pre-egress authority check
or definite provider refusal restores the reversible local hold. An uncertain
provider outcome keeps it: provider presence, including after payment, cannot
disprove an in-flight DELETE. Only an exact provider absence/definitive response
settles that outcome. Prepaid retirement occurs after release proof.

These are deliberately machine-only maintenance services. Customer homes and
doors are the existing alert bell, own PA, `/admin/billing`, and phone surface;
no duplicate recovery management screen is introduced.

Export an exclusive migrated `DATABASE_URL` and `TZ=UTC`, then run:

```sh
pnpm exec turbo run test:commercial-recovery --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=1
```

The gate refuses an absent database and uses fake UOA/provider transports.
It covers real transaction/concurrency deduplication, private own-PA placement,
revoked-recipient delivery, lost acknowledgements, retained daily snapshots,
stable block expansion and exact phone release recovery. It never mutates a
live payment or provider number. Also run the runtime commercial-access gate
and runtime/worker typecheck/build through Turbo. Actual host/results belong
in the delivery record; an unexecuted test is not verified coverage.

## Verified checkpoint — 2026-10-13

Portable checks ran on **Maxis**, at concurrency one, against the exclusive
Fedora `nessie_commercial_recovery_sol_20261013` PostgreSQL database through an
owned loopback tunnel. All **554 migrations** applied, including the forward
adoption of initial worker receipts into shared SMS operations and the machine
principal constraint. Prisma generation and focused ESLint passed.

At `ac93f2230`, the scoped runtime/worker/team-admin typecheck and build graph
passed **66/66 tasks**. Runtime `test:commercial-access` passed **19 tests** and
the existing manual SMS release lifecycle passed **4 tests**, with zero skips.
At `a13e6a077`, the worker recovery gate passed **7 tests**, with zero skips,
and its updated typecheck/build graph passed **66/66 tasks** (64 cached).
The worker seed is transactional and the scheduler tests touch only their
explicitly named fixture companies. Daily-measurement tests are likewise scoped.

The worker cases prove concurrent incident/stage deduplication, three distinct
phone warning stages and delayed final delivery, real private own-PA placement,
lost UOA acknowledgement recovery, current-recipient revocation, retained daily
bytes and monotonic observation revisions, stable whole-block requests,
cross-company scheduler fairness and replica claims, exact provider release,
pre-egress expiry/payment, definitive refusal, concurrent endpoint restrictions,
and paid recovery while a provider response remains uncertain. Manual tests
retain the same dispatch fence and exact absence reconciliation.

At `bbda68980`, the daily-measurement expansion correction passed the same
Maxis runtime/worker typecheck and build graph (**66/66 tasks**, 64 cached),
focused ESLint, **20 runtime tests** and **8 worker database tests**, all with
zero skips or failures. The added database case retains the overdue snapshot
and its original bytes/time, sends no new capacity request while measurement
is due, still reads purchased headroom, and resumes a stable whole-block
request after a completed scan. The pure boundary case checks exactly 24 hours,
missing/future measurements and unsupported versions. The first lint run found
one overlong fixture line; the corrected checkpoint passed before database tests
ran. Per-test evidence is `measurement-hold-runtime-tests.log` and
`measurement-hold-worker-tests.log`; the owned tunnel was stopped afterward.

Evidence is outside the disposable checkout at
`C:/Users/ondre/.nessie/testing/pricing-recovery-sol-20261013` on Maxis. The
owned tunnel stops in the verification command's `finally`. No live payment,
phone purchase, email send or provider release was a verification action.
Customer notice rendering and the producer's email/payment contract are part
of the orchestrator's separate combined integration gate.
