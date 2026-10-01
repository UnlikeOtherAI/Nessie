# Original local installation authority

This lane serves a genuinely new local install with no identity provider. Its
home is the existing `/bootstrap` screen, reached through the setup URL printed
by local startup and the limited unauthenticated `GET /api/auth/me` response.
UOA deployments never create a local password or duplicate SSO identity here.

## Offline preparation and process phases

The migrator first installs explicit no-IdP mode and the protected deployment
signer. `prepare:local-bootstrap` attests only the exact immutable three MCP
seeds, six IntegratedProduct seeds and zero-only generation singleton. It seals
the complete public/private empty origin inventory, including queues, grants,
history and pending writers. Historical ownership is not installation readiness.
The source-approved preparation cannot be reconstructed from User counts,
unowned rows, an arbitrary public-descriptor flag or a current administrator.

Control318 issues a hash-only, fifteen-minute challenge from a genuine current
process BOOT. The private runtime closure retains the opaque token; a caller
cannot supply BOOT, signer, SID, organization or Team selectors. `buildApp`
alone creates no process authority or available setup state.

The process recognizes `setup`, `installed`, `unprepared` and `invalidated`.
Unprepared or invalidated local installs refuse startup. Setup holds DeepSignal
validation, embedded worker and maintenance until the actual first-owner
consumption commits. Only the actual BOOT and source-typed compiled
`api.public.ip`, `auth.me.ip` and `auth.bootstrap.ip` windows are permitted while
setup is pending. Every window and control nonce has an exact producer receipt,
original BOOT, frame digest, backend PID and full transaction ID.

Complete origin guards serialize changes with the readiness lock. An unsupported
committed origin mutation permanently invalidates the seal; rollback commits
neither the mutation nor invalidation. Deleting or clearing readiness cannot
rearm it. The AUTH owner receives no global content or inventory SELECT grant.
Once invalidation is permanent, unrelated source writers retire setup locking;
the seal itself remains immutable and no first-owner consumption can proceed.

## Actual first-owner consumption

`POST /api/auth/bootstrap` uses the existing form's token, email, display name
and password. The fixed AUTH operation locks that challenge's original issuing
BOOT and readiness, retains its one-use nonce/backend/xid, and rechecks the
original source and native clock after waits and at deferred COMMIT. A receiver
process can present the opaque token but cannot replace its retired source with
the receiver's own BOOT.

The transaction inserts new UUIDs for exactly one unbound Organization, canonical
non-system Team, local owner and original SID/generation zero. It creates actual
immutable User/Organization/Team birth receipts. The Team INSERT installs a
distinct `nessie.audit.local-bootstrap-genesis.v1` anchor from that same birth
receipt. This never adopts an existing Team, resets history or invokes the
historical1800 or new-UOA-Team319 genesis paths.

Six literal same-`CACHE 1` ALTERs hold initial sequence allocation through COMMIT.
The private data-owner function accepts no sequence name or value. It verifies
the exact type, start, increment, min/max, cycle, owner and original `OWNED BY`
dependencies. The locks preserve ACLs and values; they never reset, restart or
allocate values.
The six sequences are platform news, realtime events, document chunks, thinking
chunks, pending-message sequence and thread-stream events. Both lock orders
must be observed in native PostgreSQL: an earlier allocation makes consume
refuse, and a successful consume blocks a competing allocation through COMMIT.

After committed identity creation, the genuine original human admission creates
the same-Team channel root and private Personal Assistant, initializes compiled
policy defaults under fresh owner authority, issues the actual JWT and AUTH215
cookie, and returns admitted `/me`. The process then activates operational
services. Post-commit product bootstrap can still fail independently; this does
not rearm the identity challenge or manufacture a second owner.

## Completed installation and restarts

`security.local_bootstrap_operational_ready()` is a private zero-input Boolean.
It checks the current caller's genuine BOOT against actual installed deployment
mode. Configured IdP mode is the offline authentication installation record,
never an environment-only flag. Local mode requires complete consumed320
lineage, three exact birth receipts and their distinct audit genesis. The old
issuing BOOT, SID or signing key may retire after COMMIT without undoing the
installed state. Their retained lineage is evidence, never current admission.

Only AUTH and DESCRIPTOR NOLOGIN owners can execute this Boolean. It returns no
IDs, counts, profile or Team content and grants no product access. A descriptor
producer must separately prove its own current fixed tick. The literal AUTH
`operational_installation_state` purpose returns only `{ready: boolean}` through
the genuine runtime closure, with original source checks at native COMMIT.

## Verification and delivery limits

Each bootstrap profile needs a separate fresh protected lexical fixture with
explicit `--local-identity`, all five restricted URLs, migration URL and private
signer references. The dedicated Turbo targets are
`test:local-bootstrap-owner-isolation`, `test:local-bootstrap-sequence-isolation`,
`test:local-bootstrap-origin-isolation`, `test:local-bootstrap-boot-isolation`
and `test:local-bootstrap-mode-isolation`, with `--filter=@nessie/api`.
They refuse occupied or missing fixtures and never skip database coverage.
Process-control validation also consumes an actual first-owner challenge before
creating its queue fixture. The 205-assertion AUTH task remains separate.

HTTP/controller, source, race and ACL evidence does not establish full API
compilation, the full index/embedded worker/provider flow or backend deployment.
Actual descriptor/registry/membership bodies, remaining API source families and
native enrollment/rotation stay separate cutover requirements.
