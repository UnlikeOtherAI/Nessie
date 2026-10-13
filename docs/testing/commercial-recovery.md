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
or pending payment without another scan, using the separate UOA storage mandate.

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
pnpm exec turbo run test:commercial-recovery --filter=@nessie/worker --concurrency=1
```

The gate refuses an absent database and uses fake UOA/provider transports.
It covers real transaction/concurrency deduplication, private own-PA placement,
revoked-recipient delivery, lost acknowledgements, retained daily snapshots,
stable block expansion and exact phone release recovery. It never mutates a
live payment or provider number. Also run the runtime commercial-access gate
and runtime/worker typecheck/build through Turbo. Actual host/results belong
in the delivery record; an unexecuted test is not verified coverage.
