# Backfill ticket session history

See [ticket coding sessions](ticket-writers.md#backfill-an-existing-ticket-inventory)
for the automatic checks that run before an operator needs to fill a gap.

An older worker may have missed a delegation when T3 returned only the newest part of a
continuation. During its ordinary history check Nessie can recover a reference from a visible
checkpoint followed by consecutive runs started by notifications. It checks each position,
the exact delegation item and the child's parent and project. Missing positions or a person's
message stop recovery. This machine-only check never changes a turn's audience, opens the
reviewer's conversation, grants approval or settles a session.

Before replacing a verified Computer binding, Nessie records the original and destination
in the same transaction. Later moves keep the earlier parent. The operator import below fills
older gaps and is machine-only. Read the selected project's active, settled and archived T3 sessions.
Match the Computer, remote project and thread to the original ticket writer. Follow exact move receipts
and direct delegation parents, including cross-Computer delegations. Check completed standalone work
against its original brief or the PRs it actually handled. A shared review can have several references.
Do not infer a link from a name or branch. Hold out any uncertain match.

Build the workspace packages and set `DATABASE_URL` for the migrated database.
Feed one JSON object on stdin to `pnpm --filter @nessie/worker exec tsx scripts/backfill-ticket-sessions.ts`
with `organizationId`, `teamId`, `projectId`, `boardId` and up to 5,000 `observations`.
Each observation contains the Nessie `taskId`, the T3 `environmentId`, `projectId` and `threadId`,
`source` (writer, import, child or historical), `writerId` (nullable Nessie writer UUID), `pr`
(nullable number), `settled` (boolean) and `parent` (null or the immediate T3 environmentId and threadId).
Include all ancestors per ticket. A session with no writer must already be settled.
A verified move records the prior binding and the destination before updating the live link.
A later inventory can start at that destination, even after another move. Nessie keeps the
first parent. Only an actual binding can establish such a root or confirm a same-Computer move.
For writer-backed entries, a changed PR number does not change the session's identity.
Independent historical links still require their original PR evidence.

Review the dry-run counts, then add `--apply` to record the same input. Repeat the dry run and verify
zero remaining. Conflicts roll back the batch. Keep the input private. Only scoped fingerprints and
relationships survive. A freshly authorized import lookup can label a matching prior link. The inventory
cannot start a writer, release one, certify a settlement or reveal any private turns.
