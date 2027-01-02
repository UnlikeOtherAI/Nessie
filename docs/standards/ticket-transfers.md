# Settling the source of a transfer

A transfer starts a separate T3 thread on the destination and moves the controlling link.
The previous thread can remain unsettled even after T3 archives it. The owning agent sees
`checkTransfers` in its session inventory. Shared references confer no authority. This is a
machine-only operation inside the existing ticket tools. It gives the agent no new access
to the person's T3 transcript or general session controls.

**Check earlier Computers after a transfer.** Keep every source on the hourly checklist after the destination takes over. After a verified merge and destination settlement, when `checkTransfers` is present, make a separate `dev_thread_read` call with just the owning `sessionId` and `transfers: true`. Require a complete check. For each verified idle source without other work, a hold or a confirmed receipt, call `dev_thread_organize` with that `sessionId`, the current `transferRef`, `action: settle` and `retire: true`. Repeat the separate read after each action. Require `incomplete: false` and `confirmed: true` for every source before Done. Read again after a lost reply. Never repeat an ambiguous action or undo a reopening. If tools are unavailable or proof is incomplete, keep the ticket in Review, record the blocker and responsible owner or rollout dependency once, and recheck within an hour. Never infer settlement from archival or use a shared reference to control a session.

Require a live assignment, current grants on every Computer, the original repository and branch,
the exact merged head on the base branch and a settled, archived destination. Block cleanup on
a hold, delivery policy, competing writer, open PR, pending request or changed turn. Check the
source against its saved departure and the recorded binding. For a legacy move without a departure,
require exactly one direct transfer, both actual bindings, the original MCP launch and the ticket's
recorded last source turn with project lineage. If the first heartbeat missed the source,
look up its exact recorded fingerprint among the authorised project's visible roots, including
settled sessions. An inaccessible archive, a title, a matching branch or a manually entered
association cannot qualify. Separate team grants may belong to different people for a transfer.
Native imports still require the same owner.

Moving back to a previous Computer does not erase its earlier sessions. Require a separate
recorded departure for each additional visible writer on that branch, even on the destination.
If any earlier Computer is unreachable, any source is reopened after confirmation or a sibling
has other work, withhold all actions until every source is verified.
An exact departure stamp can verify a recorded turn without reading its contents. A placement pin
or platform preference applies to new work. Settlement still respects the Computer owner's pause,
the live grant, the ticket assignment, goal pauses and pending delivery decisions.

For each action reserve the exact step before dispatch. Recheck the source and destination under
lock. Temporarily unarchive an archived source to settle it, then restore the archive. Leave a
visible source visible. Read back the result before recording confirmation. After an ambiguous
reply or post-dispatch transaction timeout, continue only from a proven later step; if the
immediate re-read still shows the same unconfirmed step, report an unconfirmed T3 change (keeping
the one-shot reservation intact) instead of falsely claiming a human reversal. Never repeat the
same action or undo a reopening. T3 organize calls allow 15 seconds per single action (6 seconds
per group-move step) and pre/post-change reads in organize paths allow 8 seconds (transfer source
verification reads stay 4 seconds, with the transfer dispatch lock window scaled to the source
count) so busy hosts do not abort mid-commit inside their lock transactions.

## Settling archived predecessors after a verified PR transfer

When a replacement writer takes over a ticket's PR via `dev_thread_start` (`verifiedTransfer`),
the superseded predecessor may already have been archived by reconciliation without T3 settlement,
including after a trigger-authority rotation or with a stale `organizeState.archived` flag (when
no newer observation exists after `releasedAt`, proven instead by a non-missing `shutdown.archived`
receipt). Archive-only settlement via `dev_thread_organize` (`action: settle`, `retire: true`)
requires current launch authority on the successor, the same assignment, branch, repository and PR,
and an unchanged descriptor grant on the predecessor Computer. When the destination restarted
under a new rule, follow each verified PR transfer on that same destination to a current writer.
Every intermediate writer must be released and archived, with its own delivered launch and unchanged
grant. A fork, changed route or credential, mismatched head or original marker stops the check.
Nessie verifies that GitHub closed all linked PRs, including the recorded PR, and that the branch
has no open PR. Only idle sessions without holds can settle. Transcript reads and all other actions
remain refused. If the superseded session itself had earlier transfer sources without confirmed
settlement receipts, both `dev_thread_read({ references: true })` and settlement return an explicit
`unconfirmedEarlierTransfers` notice so those sources are checked with the owner before Done.
If one-shot retirement hits the reversal guard (`saved.step >= current step`), `settleArchived`
records `ownerCheckAt` on `intent.archiveRetirement` before refusing, so session checks and
digests stop re-prompting `dev_thread_organize`, `dev_thread_read({ references: true })`
surfaces `retirementOwnerCheck: true`, and `Review` tickets can back off to 12-hour checks
until a human reply wakes the ticket or a later settle check observes that the owner updated or
settled the thread in T3 Code (advancing past the saved step clears `ownerCheckAt`, completing
settlement removes `archiveRetirement`, and a link observed `working`/`waiting` stays hourly).

When scanning sibling Computers for matching T3 projects (`dev_thread_read({ imports: true })`,
`dev_machines`, `dev_t3_readiness`, placement, and transfer proof), `DevT3Client` pre-filters
`t3_project_list` internally using `repositoryIdentity.canonicalKey` (skipping only well-formed
`host/owner/repo` keys for a different repository without ever exposing foreign keys outside the
client, while falling back to `t3_project_read` for matching, missing, or unfamiliar keys under
bounded concurrency so full `t3RemoteMatches` verification still applies). Peer import scans run
with bounded concurrency and stay fail-closed when any eligible sibling Computer cannot be fully
verified; `DevT3Client.branchThreads` ignores live delegated subagents (`relationshipToParent: 'subagent'`)
whose ancestor chain resolves to a live non-read-only root in the same project, worktree, and branch
(and when the subagent is busy, only if that root is also busy), keeping orphan subagents, forks,
worktree-isolated subagents, busy subagents under idle roots, duplicate listed IDs in strict mode, and
distinct roots sharing a worktree fail-closed. Released/withdrawn import scans skip the same ticket work
and generation's own unreleased linked non-import sibling writer (`DevTicketWriter`/`DevThreadLink`) on
that branch when no move receipt or import attempt targets it (a released sibling reopened in T3 stays
fail-closed). `dev_thread_read({ imports: true })` surfaces scoped `unavailableSources`
(`{ environmentId, machineId, reason }`, omitting IDs as `null` for `access_unavailable` peers the
agent cannot access) and names the blocking environment(s) in `notice` without leaking raw upstream
errors, secrets, or foreign repository metadata.

When an import read stops at the original session before checking any peer, the ticket tool reports
`deferred: source_open` for an unarchived session with no move, or `source_busy` for pending or uncertain work.
Both results keep `incomplete: true`. Check the original and its settlement policy. Neither result proves
a pairing failure or the absence of imported copies. Existing watches and settlement holds still apply.

On released PR-carrying writers,
recoverable peer outages (`offline`, `turned_off`,
`owner_paused`, `work_paused`, `computer_unavailable`, `t3_unreachable`,
`t3_invalid_response`, `scan_failed`) are snapshot from pre-scan executor state on
`intent.importScanUnavailable` (and cleared on the next complete scan, background
reconciliation, settlement, or relink) so `Review` tickets stay calmly in 12-hour backoff
while the peer stays down, then automatically tighten once inside 60 minutes with an explicit
re-read note (`acknowledgedAt` prevents hourly loops if the wake cannot clear the marker, and
pending automatic or agent-set reminders keep the recovery instruction across subsequent idle
check-back refreshes unless replaced by a reconnect check or explicit `check_back_in`) once
any blocking peer reconnects (`active_connection_epoch` advances) or returns online with a
live heartbeat and T3 Connect endpoint and unpaused (including expired timed `dev_paused_until`
pauses). Restarting T3 Code without a Computer reconnect keeps the same
`active_connection_epoch` and remains on the 12-hour check.

A session whose latest run was cancelled before starting (`status: 'cancelled'`,
`startedAt: null`, `activeRunId: null`, unique latest run entry, and no active or queued runs) is
terminal for `dev_thread_organize` (open or archived sessions), for import scanning of archived or
moved sources (`dev_thread_read imports:true` and replacement-launch guards), and for archive-only
retirement (when the recorded `lastRunId` is either `latestRunId` itself or the `precedingWriter`
behind unstarted cancellations). Verifying a peer copy still requires full import proof (so a
withdrawn writer whose `lastRunId` precedes an unstarted cancellation clears empty peer scans to
`none`, while staying fail-closed if a peer copy exists), and `pendingRun` / `idlePage` stay strict
wherever a started or completed turn is required.

## Verifying merged sessions after a trigger-authority rotation

When a released, withdrawn ticket writer already landed its PR (`lastPrState = 'MERGED'` with
either an exact `writerPullRequestUrl` match or confirmed merged feedback on that writer, and no
later non-unit ticket writer row — including a reservation — superseding it) and the trigger's
launch authority later rotates, the session remains visible as read-only (`statusOnly`,
`archiveOnly`) in `dev_thread_read({ references: true })` and supports GitHub-only read verification
(`mergedEvidence: true`, `pullRequest: true`, and read-only `dev_thread_publish` with `merged: true`)
as long as the assignment stays active (`in_progress`/`review`, no hold or delivery policy), the
delivered launch run is proven on the prior trigger revision, and the Computer's live descriptor grant
has not changed since launch. T3 transcript reads, `imports: true`, `transfers: true`, and all T3
organize or mutation tools remain refused (if still unsettled, the notice tells the agent to ask the
owner to settle it in T3 Code).
