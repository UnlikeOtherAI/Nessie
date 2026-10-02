# Team isolation deployment boundary

Product data belongs to one real team. UOA organisation access and typed policy
can govern teams, but organisation membership never grants an organisation-wide
content connection. The [approved implementation plan](../plans/2026-09-30-team-isolation/plan.md)
specifies ownership migration, quarantine, signed transaction proofs and live
verification. This runbook covers credential provisioning and deployment.

## Private deployment state

`prepare-team-isolation.py` reads the host-only Compose `.env` without executing
or interpolating values. Require mode 0600 for that file. It generates five
distinct restricted login URLs, a deployment audience and a 32-byte scope signing
key in `/var/lib/nessie/team-isolation` (directory 0700, files 0600). This durable
directory is outside the rsynced checkout and must be retained with backups.
Ordinary redeploys preserve the audience, key and passwords. A partial or
permissive state fails closed; it never silently replaces credentials.

The preflight regenerates three private files next to the host `.env`:

| File | Recipients and authority |
| --- | --- |
| `.env.runtime` | API, worker and restricted maintenance process: runtime URL plus fixed auth, policy, dispatch and descriptor broker URLs; approved product configuration; scope audience/key ID and container key path. |
| `.env.migration` | One-shot migrator only: the same restricted URLs plus `MIGRATION_DATABASE_URL`. Only the explicit Prisma DDL process substitutes that URL into `DATABASE_URL`. |
| `.env.gateway` | Push gateway only: its bearer credential and APNs/FCM configuration. No database, model or UOA credentials. |

The deployment host requires Python 3 and Docker Compose 2.30+. Python runs the
private environment preflight; Compose's `env_file.format: raw` preserves dollar
signs, quotes and backslashes literally. The checked-in runtime allowlist is
closed. A new product environment key requires an explicit allowlist update.
Bootstrap passwords, migrator URLs, libpq password overrides and vault bootstrap
material are excluded from every serving environment. The signing key mounts
read-only at `/run/secrets/nessie_scope_signing_key`. Infisical's separate service
token remains mounted only into the API.

The migrator creates missing restricted logins, enrolls their exact verified
class and independently tests every supplied URL. Existing credentials are never
silently rotated. Serving logins must be nonowners, `NOSUPERUSER`, `NOBYPASSRLS`
and `NOCREATEROLE`, without cross-class or broker-owner membership. Their
approved classes are `nessie_runtime`, `nessie_auth_control`,
`nessie_policy_control`, `nessie_dispatch_control` and
`nessie_descriptor_control`. Fixed broker owners are distinct `NOLOGIN` roles;
login classes receive execution authority, never owner membership.

## Ordered cutover

Use `redeploy.sh` through the exact-SHA deployment gate described in
[redeploying](redeploying.md). The script performs these phases:

1. Validate host prerequisites and encryption configuration, prepare private isolation environments and
   check Compose support before any service starts.
2. Pull the verified images and establish Postgres health.
3. For a pending deploy-incompatible migration, drain all current and legacy API
   and worker replicas and verify no old writer remains. Save a private custom
   `pg_dump` archive under `/var/lib/nessie/upgrade-backups`; incomplete archives
   retain the `.incomplete` suffix and cannot count as a successful backup.
4. At the first isolation cutover, stop the dedicated MinIO service to close
   existing direct transfers and wait 60 seconds after the old issuers stop.
   Previously issued download URLs can no longer start a transfer. Preserve the
   existing named object-storage volume.
5. Run immutable Prisma migrations only in `nessie-migrate`, then the fixed
   `pnpm --filter @nessie/db install:team-isolation` installer with the migration
   URL, the five restricted URLs and the private scope-key reference. Run
   `pnpm --filter @nessie/api attest:product-webhook-keys` in that same offline
   service. It authenticates only active, verified real-Team DeepSignal webhook
   pointers, re-encrypts retired envelopes under the configured active ring and
   seals a purpose-derived equality fingerprint against the exact encrypted row.
   An unknown owner, missing key or corrupt envelope cannot become serving data.
6. Install the curated public connectors through `nessie-maintenance`
   (`seed:connectors`, the genuine compiled-descriptor tick), which receives
   restricted credentials only. There is no global reconcile or unscoped app
   seed: policy defaults arrive through the admitted original-administrator
   sign-in paths, assistant and protected-MCP grants through their owning
   requests, and catalogue presentation through immutable migrations and the
   compiled descriptor manifest.
7. Restore healthy object storage, start the compatible serving generation and
   verify public endpoints through the edge proxy.

An incompatible migration accepts a maintenance gap. On failure, keep old
writers stopped and repair forward. Do not start an unrestricted previous image
against the isolated schema, disable RLS or introduce an organisation fallback.
The Postgres and MinIO volume names and Compose project namespace stay unchanged.

## Evidence and recovery

Fresh installations with no identity provider have a separate offline preparation
step: `pnpm --filter @nessie/api prepare:local-bootstrap`. Run it only in the
offline migration environment with exact `NESSIE_MODE=local`, explicit database
no-IdP mode, no enabled external identity provider and the protected signing-key
reference. It refuses a serving connection or any existing identity, structure,
content or readiness receipt. Its only descriptor exception is source-attested
immutable bundled MCP/product metadata and untouched registration-generation
zero. Historical Team assignment receipts never authorize
first-owner setup, password login or adoption of an existing local user.

Preparation, original-process challenge issuance, the first-owner consumer and
the distinct bootstrap-only audit genesis are implemented by the
[original local installation contract](../standards/local-bootstrap-authority.md).
The [five pristine bootstrap profiles](../plans/2026-09-30-team-isolation/api-pristine-build-proof.md)
passed 27 native assertions on October 1. This bounded checkpoint does not
authorize backend promotion; the complete local application and release gates
remain required. The existing local startup doorway receives only a challenge
from the genuine registered runtime, never a global User count. Running offline
preparation alone does not establish a usable setup flow.

Environment/unit tests and real Compose rendering verify credential separation;
they do not prove PostgreSQL enforcement. Release evidence additionally requires
live role/grant/catalogue checks, signed-scope replay/revocation tests with actual
restricted connections, migration/quarantine fixtures, API source/sink tests and
headless rendered team-switch flows. Health and green CI alone do not establish
that a sibling sentinel cannot leak.

Restoring or cloning a database requires a new deployment audience and signing
key before serving starts, invalidating old transaction and delivery proofs.
Do not copy a fixture's credentials into production. Inspect and preserve legacy
ownership/quarantine reports privately; logs and deployment summaries contain
structural identifiers and counts only, never historical content or credentials.

Webhook equality metadata lives in a private FORCE-RLS table. Its key is derived
with a fixed domain from the protected deployment scope key; neither key leaves
the signer. Normal writes attest the final encrypted pointer in their original
scoped transaction. The fixed startup purpose returns one Boolean and rejects
missing, stale or matching fingerprints; it cannot return credential rows or
decrypt every Team's vault. A signer rotation requires offline re-attestation
before serving starts. The command emits counts only and requires an explicit
migration login distinct from all five serving logins.
