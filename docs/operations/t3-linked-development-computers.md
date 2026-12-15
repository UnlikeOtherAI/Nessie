# Linked T3 development computers

Verified on 8 November 2026 at 00:10 UTC: Maxis, Minis and Mac have
**Linked environments enabled and all six directed managed links working**.
Ubuntu and the Fedora test VM are outside this topology.

This is an owner-operated configuration record, not a change to Nessie's
application code or T3's implementation. The owning surface is each server's
Settings → Labs gate and managed peer connections. Agents enter a peer through
the T3 tools' `environmentId`; the supported owner CLI is `t3 environment`.
Saving an environment in a browser alone does not establish these peer links.

## Identities and routes

Each existing server runs T3 0.1.7 and advertises orchestration protocol 2.
Both its loopback descriptor and existing T3 Connect HTTPS descriptor returned
the identity below. Local network exposure remains off.

| Machine | Environment ID | Existing T3 Connect origin | Labs gate |
| --- | --- | --- | --- |
| Maxis | `1de35965-79cc-425f-af08-0e7b70d7b0b7` | `https://prod-13fc6795847f0577.t3coderelay.com` | Enabled |
| Minis | `eb999823-c6c5-421a-9f37-1f940b56989a` | `https://prod-032b3f39364eb385.t3coderelay.com` | Enabled |
| Mac (`dictator`) | `7a17a427-2e71-4c52-871f-57b8dcaf2f4b` | `https://prod-a7f90f4b502a9e78.t3coderelay.com` | Enabled |

The Maxis and Minis gates were already enabled by the coordinator. The Mac
gate was enabled through its existing Settings → Labs page, scoped to
**Ondrej’s Mac mini**, then verified after a page reload and by reading its
persisted gate. All three native settings files report `true`.

## Six directed links

Every primary URL is the target's HTTPS origin above. Every link has
`approval-required` access and reports `reachable`, with no last error,
through the source machine's installed `environment list --json` command.
Expiry times are UTC on 8 December 2026.

| Source → target | Expiry time | Source and target gates | Managed link | Environment read | Project list | Reads after client reconnect |
| --- | --- | --- | --- | --- | --- | --- |
| Maxis → Minis | 00:07:45.920 | Enabled | Reachable | Exact Minis ID | 13 projects | Passed |
| Maxis → Mac | 00:05:35.888 | Enabled | Reachable | Exact Mac ID | 12 projects | Passed |
| Minis → Maxis | 00:02:51.521 | Enabled | Reachable | Exact Maxis ID | 12 projects | Passed |
| Minis → Mac | 00:05:43.347 | Enabled | Reachable | Exact Mac ID | 12 projects | Passed |
| Mac → Maxis | 00:05:46.411 | Enabled | Reachable | Exact Maxis ID | 12 projects | Passed |
| Mac → Minis | 00:05:49.896 | Enabled | Reachable | Exact Minis ID | 13 projects | Passed |

The proof enters the **source** server's authenticated MCP endpoint, then
calls `t3_environment_read` and `t3_project_list` with the target's ID. The
source server forwards using its own managed peer link. This tests both
directions separately; it is not six direct reads made from Maxis to targets.
All project lists finished without another cursor and contained Nessie.

The target Nessie project IDs were:

| Target | Nessie project ID |
| --- | --- |
| Maxis | `ae7eb6e4-7ce2-4209-ba60-bb1ceb319f00` |
| Minis | `b1b1110e-fdec-4d88-83c6-699fcd39a952` |
| Mac | `901c0ed2-0659-4e8d-a4b2-a8cb07e2d2db` |

The coordinator's existing T3 tool interface also read Minis successfully
after the route update and listed its Nessie project at
`C:\Users\ondre\Projects\Nessie`.

## Durability, ownership and recovery

All primary routes use the servers' **existing managed T3 Connect tunnels**.
`t3 connect status` reported each enabled, provisioned and reachable, with
four ready QUIC connections. This task added no tunnel service, startup task,
daemon, LAN listener, firewall rule or installed helper. No connectivity now
depends on this worktree staying on disk. T3 owns its existing managed tunnel
supervision and reconnect behavior.

The original coordinator-owned SSH process on Maxis, PID `119836`, remains
running and listening on `127.0.0.1:57765`, forwarding to Minis loopback port
3773. Its URL remains the second Maxis → Minis address. The supported CLI
atomically renewed that link with the HTTPS origin first, retaining its access
mode and loopback URL; it did not stop the SSH process or revoke the original
coordinator-created target session. Its original resource records remain
coordinator-owned under
`C:\Users\ondre\.t3\worktrees\Nessie\t3-7a4698a9\.artifacts\t3-session-minis-review`.
Do not stop that process as part of this task's cleanup.

Recovery evidence is deliberately bounded: the verifier closed only its own
MCP client session with the supported HTTP DELETE interface, opened a fresh
authenticated client session, and repeated both reads for both peers from
each source. All six passed. No server, existing peer transport or managed
relay was restarted, killed or deliberately disconnected. A forced relay
outage or host reboot recovery was not exercised.

If a link stops answering, run the read-only inspection and each affected
machine's `t3 connect status --base-dir <base>`. Check the advertised ID before
sending a new pairing code. An expired or revoked link needs another supported
pairing operation; T3's 30-day grant expiry is not an SSH transport problem.
Do not disable the Labs gate, restart a server, change its network policy, or
replace a working link merely to inspect it.

For deliberate removal, use `t3 environment unlink <target-id>` at the source,
and revoke only that source's corresponding connection at the target. This
task removed no existing link or coordinator session.

## Configuration and credential ownership

The installed runtime and base paths are:

| Hosts | Runtime | Base directory |
| --- | --- | --- |
| Maxis, Minis | `C:\Users\ondre\.t3\runtime\versions\0.1.7\t3.exe` | `C:\Users\ondre\.t3` |
| Mac | `/Users/dictator/.t3/runtime/versions/0.1.7/t3` | `/Users/dictator/.t3` |

The Mac setting changed at `/Users/dictator/.t3/userdata/settings.json` through
T3's supported UI. Managed links, pairing grants and peer credentials changed
through T3's supported CLI under the respective bases' `userdata` state and
native secret store. No database or credential-store file was edited directly,
and no authored operational file was installed outside the checkout.

Pairing codes were scoped to orchestration reads and operations, transferred
in process memory, and not printed or saved. New links use `approval-required`;
the existing Maxis → Minis access mode was preserved. Verification clients use
read-only MCP access and are individually revoked after use. The temporary
Mac Settings session `baa4baca-5d8b-4d5f-8dbe-2238e92236bd` was revoked and its
owned browser tab closed.

## Repeat the bounded checks

From this checkout on **Maxis**, using the existing Node and SSH installations:

```powershell
node scripts/t3-fleet-links.mjs inspect
node scripts/t3-fleet-links.mjs proof
```

The helper refuses to run on a different host. It uses the installed T3 CLI,
SSH with existing keys and host trust, public descriptors, and supported MCP
OAuth pairing. It does not start a provider or coding session. Its outputs
contain IDs, link status and project counts, not credentials or transcripts.
It checks revocation of its exact, uniquely labelled proof clients.

The explicit `link <source> <target>` operation creates a missing managed link
with a five-minute one-use pairing code. It preserves an existing link unless
the operator supplies `--preserve-existing-urls`; that option atomically
renews the link, preserves its access mode and retains existing URLs after the
target's durable HTTPS origin. Native peer credentials remain in T3's store.
Never use this renewal to alter a coordinator's active work without authority.

## Limits relevant to the pending review

Connectivity and read access are verified. The coordinator's earlier
`delegate_task` attempt failed before task creation:
worktree isolation is unsupported for delegated tasks in a linked environment.
A linked task would otherwise run in the selected project's checkout. This
does not meet the dedicated-worktree requirement. The user subsequently
authorized a separate Minis review thread with its own worktree. The
coordinator created it on branch `t3/minis-senior-review-20261108`, from
`origin/t3/executor-backed-t3-sessions`, with `gpt-6.1-sol`, `xhigh` and
`approval-required`. Fleet administration created no review thread or checkout.
Its metadata reported `running` and worktree
`C:\Users\ondre\.t3\worktrees\Nessie\t3-minis-senior-review-20261108` at handoff.
Minis → Maxis is linked and its reads passed, so that direction is available
to the review. No coordinator callback was sent as part of this task.

The coordinator owns review delivery and completion. Preserve the original SSH
tunnel through that completion. A full-access child cannot run through these
`approval-required` links; the separately authorized review matches that cap.

No Nessie source, Prisma, dependencies, native apps or running servers changed.
No application build, installation, heavy test suite or provider-session action
was needed. The live operational checks above and `node --check` cover this
helper; screenshot evidence is not required for existing T3 setting changes.

`git diff --check` and `node --check scripts/t3-fleet-links.mjs` passed. The
repository-wide Markdown structure check reported two existing violations in
the unchanged `docs/plans/2026-11-07-t3-coding-sessions/overview.md`: no Table of
Contents section and no chapter link for `engine-extraction.md`. Those files
have no diff from this task's base `ddb0cd1f381461c10b7fbddc293fac64d3def518`.

## Temporary review access closed

Later on 8 November, the user authorized autonomous execution for the existing
Minis review. Maxis → Minis was renewed through the supported owner CLI with
`auto` access, preserving its HTTPS and loopback routes. A one-time browser
pairing token was transferred through an owner-only temporary file; the file
was erased and the browser bridge memory reset after use. No credential value
was printed or committed.

The pending read command was approved through the existing T3 UI. Selecting
Auto in the composer did not change the active run's supervised mode; another
approval request followed. The user then directed all remaining work to Maxis.
The Minis review was stopped through its visible Stop generation control.
Its final observed state was interrupted, with no active run or pending request,
and its thread runtime remained `approval-required`. No review result is claimed.

Maxis → Minis is restored to `approval-required` and reachable, with both routes
preserved. The temporary managed-link session and browser session were revoked
and their absence verified through the owner CLI; the owned browser tab is
closed. A failed attempt to raise access for stopping the review left the link
at Auto and created no additional managed-link session. No persistent Full
access change was made. The Mac link was unchanged. The original SSH fallback
and review worktree remain preserved; no remote server was restarted.
