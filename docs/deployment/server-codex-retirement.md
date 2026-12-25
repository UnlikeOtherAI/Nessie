# Server Codex credential-authority retirement

Legacy worker selections preserve the computer connection repair action before
active-adapter lookup, including after their grant or pointer is removed. Original
continuation/restart funding pins remain intact; retirement never chooses Ledger.

`20261013120000_retire_server_codex` is an incompatible credential-authority
migration, even though it preserves the account and selection schema. It must
never run with a legacy token holder alive. An old refresh writes its vault
bundle before the database epoch CAS, and a pending confirmation can publish a
grant. A new binary's epoch check cannot constrain either old process.

## Supported promotion boundary

The Forgejo production reader holds the deployment lock from the source and
image checks through the rollout. Its protected `promote-compatible-v3.sh`
launcher validates the inherited lock descriptor and calls the same version-two
authority guard. See [automatic deployment](../standards/forgejo.md#deploying-production).

Automatic and manual GitHub promotion use the **current** Deploy workflow on
`main`, including when its gate selects an older verified ancestor. Before
rsync, that workflow consults the protected host guard. Do not dispatch a
historical version of the workflow to roll back. Supported manual and rollback
promotion uses `/var/lib/nessie-deployment/promote-compatible-v2.sh /srv/nessie`
with `NESSIE_IMAGE_TAG` and `NESSIE_IMAGE_REPO` set to the verified candidate.
The launcher checks the release marker and the actual image label before
calling that release's own script, so an old script cannot bypass the floor.
The persistent launcher holds `/var/lock/nessie-redeploy.lock` across those
checks and dispatch. A candidate queued before first cutover rechecks after
the floor is armed. Compatible release scripts advertise
`deployment-lock-protocol=1`, verify the inherited fd's device/inode against the
host lock and retain it. Path aliases such as `/var/lock` → `/run/lock` identify
the same lock; a missing, different or replaced lock file is refused. The lock
is never reopened while inherited;
older scripts lacking that protocol are never dispatched by the protected
launcher, avoiding nested-lock deadlock and stale pre-lock decisions.

The current Deploy workflow installs the guard and launcher from its own
trusted workflow revision before syncing a candidate. For a first manual
compatible deploy, `redeploy.sh` installs them
in `/var/lib/nessie-deployment`, outside rsync and release backup trees, mode
0700. It never overwrites an existing guard. The host-owned
`compatibility-floor` file is atomically written and fsynced before the first
retirement mutation. An unknown floor, missing guard beside an existing floor,
or incompatible image fails closed. App images carry the code-owned
`works.nessie.server-codex-retired=1` capability label only in releases whose
adapter, device flow and compiled connector categorically refuse server Codex.
The current trusted CI gate still supplies provenance; the label does not make
an arbitrary image trusted. The floor is a capability requirement, not a
monotonic release-number gate, so compatible fixes and verified compatible
rollback builds can start.

This protects product-supported deployment entrypoints. Independent root/admin
Docker commands and deliberately executing obsolete workflow code are outside
that boundary; they must not be used as recovery procedures. The guard does
not claim to sandbox the host administrator.

## UOA identity and original-authority floor

Capability floor `2` also excludes binaries that retain local UOA profile or
membership authority or replace an original assurance proof during refresh.
The app image must carry both `works.nessie.server-codex-retired=1` and
`works.nessie.uoa-authority=1`; the release's `deployment-compatibility` is `2`.
The current trusted workflow installs the reviewed helper under the new protected
names `credential-authority-guard-v2.sh` and `promote-compatible-v2.sh`. Existing
version-one helpers remain unchanged. They refuse the unknown floor `2`, so a
historical launcher cannot start an older mirror writer after cutover. The new
guard also refuses capability-one sources or images missing either requirement.
Never lower either floor to roll back; select a verified capability-two release.

Upgrading a floor-one host requires its existing protected guard. A missing
version-two guard beside floor two is a failure, not permission to reinstall it
from a candidate release. Helpers are installed once under the deployment lock;
release sync never replaces them. First promotion durably arms floor two before
stopping every credential holder. Only a successful full reinventory writes the
protected `uoa-holder-stop-complete` marker. A failed stop retains the floor and
retries the proof, including when the schema was already current. Pending
original-source migration `20261018080000_capture_deepwater_run_authority`
repeats the full stop on a partial migration retry. Subsequent compatible
promotions keep the ordinary health-gated rollout after this proof and schema
completion. This marker records a deployment boundary, never current entitlement
or authority for a saved source.

The same non-rolling procedure below applies before reviewed UOA mirror cleanup.
The guard and schema do not authorize cleanup: inventory, explicit legacy-team
mappings and an unchanged conflict-free reviewed digest remain separate gates.

## Non-rolling cutover and stop proof

1. Serialize on the existing host deployment lock; pull and verify the candidate.
   Persist the external compatibility floor before touching grants or secrets.
2. Close admission by disabling restart and stopping **every** credential-capable
   container. Inventory spans Compose projects, current `nessie-api` and
   `nessie-worker` service labels, pre-rename `compose` API/worker labels, the
   Nessie app image family, explicit `works.nessie.credential-runtime=true`
   labels and containers carrying `NESSIE_SUBSCRIPTION_VAULT_*` configuration.
   This includes embedded workers, device pollers, refresh holders, old replicas
   and separately launched supported workers. Only these Nessie runtimes are
   stopped; unrelated products are excluded.
3. Supported standalone host runtimes must be systemd services, with exact
   `nessie-*.service` unit names in the protected
   `/var/lib/nessie-deployment/credential-runtime-units` inventory. The guard
   masks/stops each before migration. A surviving unit or unmanaged Nessie
   API/worker/poller Node process prevents the proof. Host-process inventory also
   checks Nessie vault configuration without emitting environment contents, so
   a poller outside a Nessie-named checkout cannot escape the stop proof.
   Migrate such a runtime to
   a verified compatible generation before deliberately unmasking its unit.
   Do not hand-launch untracked pollers or alternate container images: give
   supported containers the explicit credential-runtime label.
4. Reinventory and prove every holder stopped with restart disabled. Failure
   stops deployment before migration and keeps the floor. The guard deliberately
   provides no "ignore survivor" control. Fix the runtime inventory/control
   problem and retry the same deployment; do not remove live queue items.
5. Apply the immutable migration. It increments Codex epochs, disconnects the
   rows with `provider_rejected` and a computer-repair reason, consumes/scrubs
   pending states, tombstones both published and derived vault names, removes
   credential pointers, and installs database resurrection fences. Account IDs,
   selected models, funding-grant metadata and run history stay intact. Tokens
   never move to an executor.
6. Run the replacement binary's `reconcile` job before any API/worker starts.
   Retired secrets are deleted idempotently through the original vault. Missing
   vault access or deletion failure retains tombstones, increments durable
   attempts, emits no provider/secret diagnostic and fails the admission gate.
   Retry with the same disabled authority. API boot checks this gate in every
   deployment mode as well. Recheck the floor, then start compatible containers
   and verify worker/public health through the ordinary deployment gates.

The same sequence applies to self-hosted Compose. Use the compatible launcher
and protected host state directory; direct `compose up` or running migration
over old holders is not a supported upgrade. Mixed credential generations are
unsupported. Containers that survived a failed stop or unmanaged host runtimes
must be resolved before migration, never ignored. Local development upgrades
must stop all old local API/worker processes before migrating and restarting.

## Recovery is roll-forward

This is an explicit exception to normal health-gated blue-green rollout and
"restore a database backup, then boot the old release" advice. Once the floor
is armed, **never lower it or restore old credential authority**. A failed
migration, cleanup or boot leaves old holders stopped. Repair and roll forward,
or select another CI-verified server-Codex-disabled build. A data backup can be
restored only offline, with the floor retained, and must replay retirement and
complete vault cleanup before any admission. It must never re-enable a legacy
grant. A previously admitted run or continuation receives the retired-provider
reason; it cannot silently switch to organisation Ledger credits.

The hosted product still does not gain local ChatGPT activation from this
retirement. Executor SIWC availability and authority follow the approved
[personal model subscriptions](../standards/personal-model-subscriptions.md).

## Focused evidence

`node --test scripts/credential-authority-cutover.test.mjs` executes the shell
guard against a deterministic Docker fixture, covering paused refresh/confirm
holders, a separate poller, restart disabling, surviving-poller refusal, durable
floor and historical-source/image rollback refusal. It is an inventory/control
test, not a claim that a real old provider refresh was run.
The launcher/lock tests cover regular and symlinked lock directories, closed or
wrong descriptors, replaced lock files and competing locks. They require Linux
`flock`; Windows Git Bash reports
them as explicit skips. They run in the Linux root CI regression gate and must
be run on a suitable Linux verification host before delivery.

Export a migrated disposable `DATABASE_URL`, then run
`pnpm exec turbo run test:server-codex-retirement
--filter=@nessie/model-subscriptions --filter=@nessie/runtime --filter=@nessie/api
--filter=@nessie/worker
--concurrency=2`. The PostgreSQL fixture clones table shapes in a transaction,
seeds active and pending legacy states, runs the exact immutable SQL, verifies
tombstones/epoch/selection preservation and resumed old database writes failing,
and rolls the fixture back. Unit gates cover pre-vault/pre-network retirement,
readable legacy metadata, cleanup failure/retry and working provider adapters.
Grok wire tests remain on the shared Responses transport. Worker fixtures cover
admitted, continued and restarted legacy pins refusing without Ledger fallback. The ordinary upgrade
job also asserts no active/pending server-Codex authority after migration.
