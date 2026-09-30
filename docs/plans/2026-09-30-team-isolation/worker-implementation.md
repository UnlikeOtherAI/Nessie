# Worker isolation implementation

The worker tranche implements the reviewed claim, fresh admission, scoped
hydration and execution protocol. This record distinguishes source closure,
implemented handlers and actual restricted PostgreSQL evidence. A registry
milestone is not evidence that the complete worker can run or be deployed.

## Closed discovery manifest

[`worker/src/sweeps/manifest.json`](../../../../worker/src/sweeps/manifest.json)
contains all 62 operation kinds in the approved control-plane manifest. Each
entry names the actual mapped table and key, approved structural candidate
columns, fixed candidate predicate, source fence columns, authority class and
existing source anchor. The runtime broker consumes only these compiled kinds;
a caller cannot supply a table, columns, predicate, target tuple or authorizer.

Every product target requires its canonical non-null organisation/team pair
and active isolation state. The broker returns opaque target/receipt identifiers,
the pair, revision, fence and lease facts only. It does not return any candidate
column, source configuration, label, body, credential, arbitrary JSON or bytes.
The explicit organisation, identity, descriptor and fixed control operations
remain separate and cannot pass their receipts to content admission.

Candidate predicates may conservatively select a structural superset when
eligibility previously required content. The corresponding named continuation
checks the complete original predicate after exact-team admission. Such
operations use the broker's bounded round-robin cursor so healthy early rows
cannot starve later due rows. In particular, embedding content hashes and model
comparison, DeepWater identity/purpose and delivery block, spreadsheet engine
compatibility and configured mail retention are scoped checks.

Configured human work needs a private, immutable authorizer/source envelope.
`authorizerColumn` alone is not live authority. An absent envelope is refused;
the broker must never read an old config/metadata identity blob and infer an
actor. The API tranche supplies live UOA/source admission. DeepCRM's last
attempt, health and identity revision, and mail retention deadline need explicit
structural envelope columns before those broker predicates are tightened.
Until those columns exist, only the bounded structural superset is discovered
and all eligibility/configuration reads remain scoped.

`pending_thread_batch` has a bigint source key. A database-issued opaque target
UUID maps it internally; a body cannot choose a replacement sequence or thread.
Replay pruning similarly uses a closed storage-lane discriminator, and the
leased identifier is deleted only under its exact team's admitted scope.

Existing multi-source subpasses also have distinct compiled source variants:
ticket work, standing executor policy and dead ticket job for
`ticket_work_reconcile`; browser session and personal grant for
`cloud_browser_expiry`; Gmail action and abandoned SMTP action for
`gmail_send_due`. Each variant needs its own source grant, receipt and fence.
The broker chooses the variant. A caller cannot choose a replacement table,
predicate or authorizer, and one variant's scope cannot run the others.

[`mechanical-graphs.json`](../../../../worker/src/sweeps/mechanical-graphs.json)
records the worker-owned mechanical continuations' target and parent equality
paths, CRUD verbs, lifecycle columns and fixed output sinks. The database
policy compiler must constrain these graphs to the selected receipt and the
canonical team pair; it cannot turn mechanical admission into all-team access.
Root-owned queue expiry, push-claim expiry, replay pruning and runner controls,
and API-owned maintenance graphs, are deliberately owned by those tranches.
Identity references and provider credential resolution use their named control
services. These graphs never grant product handlers access to identity tables.
Receipt revision advances are database AFTER guards in the same content
transaction as the lifecycle update; source configuration changes invalidate
the original grant instead of being blessed by another connection.

The standalone source validator checks exact 62-kind closure against the
approved document, mapped schema table/key/column names, maximum page size,
authority class and absence of JSON/byte projections:

```sh
python3 worker/src/sweeps/validate-manifest.py
```

This check passed against integrated foundation `4c126db455ee8ab257999b60ea113e0f7d7a291b`.
It does not execute broker SQL, exercise RLS, establish source authority or
prove a user flow. Those checks remain required with the integrated broker,
worker handlers and restricted database fixture.

## Remaining worker delivery

The operation lifetime adapters, per-target continuations, detached timers,
fixed runner/descriptor/identity startup operations and side-effect rechecks
are still being implemented. Meaningful claim replacement, expiry/revocation,
two-team sweep, resume/retry and external-delivery tests, worker rebuild and
the parent integrated verification are outstanding. No production or shared
development database has been changed by this tranche.
