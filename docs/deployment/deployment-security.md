# Deployment trust, serialization and recovery

Deployment is an operator capability. Its home is GitHub Actions → Deploy;
**Run workflow** on `main` is the recovery doorway. Product screens and keyboard
controls do not change. The [redeployment guide](redeploying.md) describes CI
eligibility and the rollout; this page covers the trust and mutation boundaries.

## Establish SSH trust before enabling deployment

Configure the protected Actions secret `DEPLOY_SSH_KNOWN_HOSTS` with a complete
OpenSSH known_hosts entry for the exact `DEPLOY_HOST`. Obtain the public host key
through an independently authenticated console or an existing pin with documented
provenance. A new network scan is not provenance. Verify the fingerprint against
that independent source before storing the entry. Rotation follows the same
process; never accept a changed key merely to make deployment pass.

`scripts/setup-deploy-ssh.sh` requires a matching, parseable entry, writes a
private runner-local config, and checks an authenticated `true` command before
any application payload. It disables unknown-host acceptance, automatic key
updates, ambient global pins and password prompts. Gate reads, source rsync and
activation all use that config. Missing, malformed, unrelated or wrong keys stop
the workflow. The change does not install a production pin: independent provenance
and protected secret setup remain an external prerequisite.

## One transaction on the host

Each workflow attempt stages source and policy beneath
`/var/lib/nessie-deployment/staging/<run>-<attempt>-<sha>.incoming`, then renames it
to `.ready`. No subsequent step rewrites that directory. Candidate source is
separate from the trusted workflow policy. The active root stays `/srv/nessie`,
so Compose project names, volumes and existing manual entrypoints stay stable.

`activate-deployment.sh` holds `/var/lock/nessie-redeploy.lock` from its final
live-state check through source sync, credentials, rollout and completion. It
checks the candidate's authority capability and inherited-lock protocol before
active writes. Source sync compares file checksums, so equal sizes and timestamps
cannot retain older content. Protected helper installation preserves the exact
source bytes, including trailing newlines. Automatic activation requires the live SHA still to match the
gate's baseline. A concurrent manual deployment therefore cannot be overwritten
by a stale automatic decision. The UOA compatibility floor and holder-stop proof
remain independent requirements; see [authority cutover](server-codex-retirement.md).

Every credential installer and configuration preflight uses the same lock and
atomic environment writer. The lock covers reads as well as rename, so concurrent
updates preserve unrelated settings. Inherited custody requires the actual open
descriptor and matching lock inode, not just an environment flag. Node children
explicitly preserve that descriptor. Credentials travel on SSH stdin; temporary
registry login state is private and removed when activation ends.

An interruption leaves the sealed stage available for diagnosis. A new workflow
attempt uses a different stage. Operators may remove old stages only after no
activation can use them; automated stage retention is outside this change.

## Durable live state

Trigger signing-secret and MCP private-transport conversion runs after schema
migration and before API/worker intake. The existing deployment lock protects
`credential-conversion-pending` outside the checkout. It is synced before the
drain and removed only after both converters succeed. A crash after Prisma has
finished therefore repeats the stop proof and conversion on the next attempt.
Do not remove this marker to bypass an incomplete conversion. Converters use
the existing deployment encryption ring; trigger conversion requires zero
plaintext rows and zero conflicts. Grant workers also drain for the new lease
protocol. See [data lifecycle](../standards/data-lifecycle-recovery.md) and
[MCP connection verification](../testing/mcp-connection-boundaries.md).

`/var/lib/nessie-deployment/live-revision` contains
`v1 <promoted-main-sha> <ci-image-source-sha>`. It is recorded only after rollout
checks pass and the running API, worker, admin and web image tags and revision
labels agree. The main SHA is the ordering baseline; the second SHA preserves
identical-tree provenance. No workflow-run history lookup supplies live state.

Before any active mutation, `promotion-pending` is written and synced to disk.
Completion syncs the new live record before removing that marker. A crash after
activation but before the record update cannot expose the older success as live.
The record and marker are outside the synchronized source tree.

Automatic publication stops when state is absent, pending, malformed, inconsistent
with running containers, or outside the bounded main history. A failed metadata
read grants no permission. After a transient read failure, the next ordinary
wake-up can proceed when the record and metadata are available. A successful
no-op does not change state, however many no-ops follow a tree-verified promotion.

For the first installation of this protocol, or an interrupted activation, use
**Actions → Deploy → Run workflow** on `main`. Manual dispatch still selects a
trusted CI-verified main revision and enforces the authority floor. A successful
transaction establishes the record and clears its own pending marker. Never
delete that marker, write a guessed SHA, or lower the authority floor to recover.
Unlabelled local builds remain available through the existing manual path, but
cannot establish an automatic-promotion baseline.

## Docker build contexts

Root and gateway-specific ignore policies exclude active `.env` files, nested
environment files, temporary environment rewrites, local credential directories
and private-key containers. Intentional `.env.example`/`.env.*.example` templates
remain. The synthetic Keynote `sample.key` document fixture also remains; its
extension is not private-key material. Host configuration stays a runtime input.

Use the [focused verification commands](../testing/deployment-security.md) to
check synthetic secrets in Docker layers and the final filesystem. This does not
establish whether an older image contains secrets; deployed artifacts have not
been inspected as part of this change.
