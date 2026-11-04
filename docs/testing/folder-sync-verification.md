# Folder sync: real-data verification

The acceptance check for folder sync against the real app: every document the
owner can read in the UnlikeOtherAI team is present and byte-correct under
`~/Documents/Nessie` on a Windows computer, and edits on either side converge,
including a simultaneous-edit conflict. The automated gates are below;
the rules being checked are in
[the folder sync standard](../standards/folder-sync.md).

Steps marked **[person]** need the signed-in owner; an agent cannot sign in
for them.

## Focused gates

Run `pnpm exec turbo run test:folder-sync --concurrency=2` (or narrow with
`--filter`) with an exclusive migrated `DATABASE_URL` and `TZ=UTC` exported.
Without the URL, Postgres suites skip and provide no database coverage.

For move-order debugging, `pnpm exec turbo run test:folder-sync-moves
--filter=@nessie/executor --concurrency=1` runs the parent-copy and rename-cycle
regressions against the signed fake server. Their only compiled workspace
dependency is the schemas package. They remain in the full gate too.

- `@nessie/executor`: path mapping, ignore rules, reconciler and properties,
  merge, brake, index store, local filesystem, engine, daemon wiring, CLI,
  conflict matrix C1–C36, A1 and R1–R7, and the simulator in four shards.
  Windows-specific cases run on Windows. Every seed in
  `executor/test/support/folder-sync-sim/known-seeds.json` is replayed too.
  Test-file concurrency is capped at four, as in the ordinary executor suite.
- `@nessie/schemas`: signed wire, archive descendant-revision guard and
  conflict-choice contracts. The archive hash is required, not a best-effort hint.
- `@nessie/knowledge`: change-journal writes, rollback, concurrent commit
  order, pruning and floor against Postgres; document/Markdown fidelity,
  renditions and stable hashes.
- `@nessie/executor-manage`: admission, snapshot, changes, conditional writes
  including a two-writer race, uploads, reports and retention against Postgres.
- `@nessie/runtime`: `FileService` multipart storage, assembly and digests
  against Postgres.
- `@nessie/admin`: pure state, visibility and navigation decisions, including
  resolving rows that outlive a settled report. UI execution stays outside CI.
  `test:live-directory` covers exact document-body refresh on a new version
  while metadata-only updates retain the editor's contents.
- `@nessie/api`: daemon/person routes, owner/admin permissions, transitions,
  stale refusals and bell alerts against Postgres, plus existing executor-route
  registration (including the existing lease, session, review and promotion
  fixtures), space provisioning and human-publication/transfer CAS compatibility.

The engine regressions also cover unreadable directory scans, a save during
the install journal flush, conflict choices arriving before a canonical edit
was scanned, and a child edited between the pull and its folder's archive.

Simulator switches pass through Turbo: `SEED=<n>` replays one seed (use one
shard file); `SIM_STEPS` and `SIM_RUNS` default to 12 and 8 per shard;
`SIM_LONG=1` selects 40 and 60. `SIM_START=<n|random>` explores another range,
`SIM_KEEP=1` preserves failing temp folders, `SIM_TRACE=<n>` prints more trace
lines, and `SIM_KNOWN=0` skips known seeds during exploration.
`SIM_SERIAL=1` makes replays deterministic; known seeds always run serially.
A failure prints its seed and step count. For a direct replay:

```sh
cd executor
SEED=1234 SIM_STEPS=12 node --test --import tsx test/folder-sync-sim.test.ts
```

Check the console locally and headless with
`node executor/tray-windows/test/renderer-harness.mjs --sync-only`: all seven
locales at 390/1280 px, with actions and dialogs at 390×844 and 1280×800 on
both native hosts. Run the
admin journey with an exclusive migrated `DATABASE_URL` and
`pnpm --filter @nessie/admin test:e2e:folder-sync`, headless and outside CI.
It allows a cold source API up to ten minutes to start, with five-second
health probes; readiness returns immediately when it responds. It starts its
own API/admin on the worktree's dev ports (5454/5455 unless
`NESSIE_API_PORT`/`NESSIE_ADMIN_PORT` or
`NAV_E2E_API_PORT`/`NAV_E2E_ADMIN_PORT` move them). It signs a private
computer's handshake/reports and walks request → banner/chip → allow →
conflicts → resolve → stale refusal → held deletions → resolution acknowledgment
→ pause/resume → turn
off at 1280 and 390 px. Screenshots go to `.artifacts/folder-sync/`.
Local-mode alert reads return 503 without UOA authority. In that mode the
journey renders a schema-checked projection of its persisted alert, checks
its privacy-safe text and opens Sync from the row on both viewports. The
Postgres API gate verifies real alert authorization and lifecycle. Exit codes: 0 passed, 1 failed, 2 missing prerequisite.

Set `FOLDER_SYNC_ARTIFACTS_DIR` outside a disposable worktree to preserve the
screenshots. For PR comparisons, serve the actual base admin source on its own
port against this same isolated fixture API and pass its URL as
`FOLDER_SYNC_BASE_ADMIN_URL`. The journey captures matched before/after
Overview, desktop Documents footer, and desktop/phone Computers-list images.
The Sync tab and its dialogs are new states with no base equivalent.

## Preconditions

Confirm each; do not assume them.

1. The server side is live where the team's documents are: the change journal
   migration, the daemon and person sync routes and the admin's Sync tab are
   promoted by Deploy (`https://api.nessie.works`, admin at
   `https://<organisation>.nessie.works/<team>/…`). Until they are, rehearse
   every step against the local stack (`pnpm dev`, a local Postgres per
   [local state](../standards/local-state.md)) with a seeded team of the same
   name. The admin half can be rehearsed alone with the headless
   `test:e2e:folder-sync` journey ([focused gates](focused-gates.md#folder-sync)).
2. The owner is signed in to Nessie in their browser as a member of the
   UnlikeOtherAI team.
3. The executor's `pairingTeamId` after pairing names that team (a local
   `Team.id` or its UOA team id under the organisation whose
   `externalOrgId` is the UOA organisation).
4. The computer is the owner's alone. Sync refuses a shared computer.

## Steps

1. **Build** the executor on the Windows computer as the signed-in user (no
   elevation needed for a user-session connection):

   ```powershell
   pnpm install --frozen-lockfile
   pnpm --filter @nessie/executor build
   ```

   The CLI is `node executor/dist/index.js`; the steps below write it as
   `nessie-executor`.

2. **Pair** with `nessie-executor login --api https://api.nessie.works` (or
   the tray's **Add team**). **[person]** enters the eight-digit code under
   Computers › Pair a computer for the UnlikeOtherAI team and chooses
   **private**. Check that `nessie-executor teams --json` lists the pairing
   and that Nessie shows the computer online. Start its daemon if it is not
   running (`nessie-executor daemon --executor <id>`).

3. **Turn sync on** with
   `nessie-executor sync --executor <id> --root "$env:USERPROFILE\Documents\Nessie" on`
   (or the tray's Sync tab). The status shows `waiting_for_confirmation`.
   **[person]** opens the computer's Sync tab in Nessie — the console's **Open
   Nessie**, the notice on the computer's Overview, or the "Sync requested …
   Allow" chip under Documents all go there — and allows sync; the step states
   that the documents will be stored unencrypted on this computer's disk.
   Nessie's Documents chip then reads "Synced to <computer>".

4. **Wait for the first sync.** Poll `nessie-executor sync --executor <id>
   status --json` until `state` is `up_to_date` (minutes for large spaces).
   Save the last output as `status.json`.

5. **Prove presence and bytes:**

   ```powershell
   nessie-executor sync --executor <id> verify --json > verify.json
   echo $LASTEXITCODE
   ```

   The gate is exit code `0`, `missing: []` and `mismatched: []`. Every
   `skipped` entry must be a documented exclusion: `restricted_space`,
   `agent_private_space`, `sensitive_excluded`, `no_content_yet` or `link`.
   Exit code `3` means the gate failed. `extra` lists local files Nessie does
   not hold yet (new files still uploading, conflicted copies); note any that
   remain after the folder settles. Spot-check three documents against the
   Finder: a file's bytes with `Get-FileHash -Algorithm SHA256`, a document by
   reading its Markdown beside the page.

6. **Two-way edits.** Check each within about ten seconds:

   - Append a line to a document's `.md` here: Nessie shows a new version by
     the owner with the comment `Synced from <computer>`.
   - Edit another document in the Nessie editor: the file here updates.
   - Create a folder and a file here: both appear in Nessie.
   - Delete a file here: the page is archived in Nessie and the file is under
     **Deleted files** (`nessie-executor sync --executor <id> trash`).
   - Restore it from Deleted files: it comes back here and in Nessie.

7. **Simultaneous edit.** Open one document in the Nessie editor and in a
   local editor. Save an overlapping change in Nessie, then save a different
   change to the same lines here within a few seconds. Expect:

   - a file `<name> (conflicted copy – <computer> – <yyyy-mm-dd HHmm>).md`
     beside the original, which holds Nessie's text;
   - a sibling page of that name in the Finder;
   - one conflict row (`edited_on_both_sides`) in Nessie's Sync tab and in the
     console, and one bell row for the owner that names neither the computer
     nor the file and opens the Sync tab;
   - resolving it from the console (Use my version, Use Nessie's version or
     Keep both) closes the row in both places and the bell row stops showing.
     Repeat once resolving from Nessie's Sync tab (Keep mine, Keep Nessie's or
     Dismiss); the daemon applies it on its next report.

   Repeat with changes to different lines: one merged version (`Merged edits
   from <computer>`), no conflicted copy, no row.

8. **Re-run `verify`** after the edits settle; the gate still holds.

## Evidence

Implementation verification is recorded in [delivery evidence](../evidence/2026-11-04-folder-sync/README.md).
The [local hands-on run](../evidence/2026-11-04-folder-sync/hands-on.md)
records browser clicks against a real daemon and filesystem, including the
failures found and their recovery. When testing Turn off, check the computer's
CLI or native status as well as the server screen: both must settle Off without
waiting for a full reconcile, the files must remain, and sync must not ask for
approval again until a person turns it back on locally.
The table below is for the signed-in owner’s production run. This change did
not enable a mirror of real documents or supply that owner approval.

Record for the final run: the commit SHAs of the server and the executor, the
computer, `status.json`, `verify.json` (with its exit code), screenshots of
Nessie's Sync tab and the console's Sync tab after step 7, and the daemon log
lines for the conflict. Note anything skipped and why.

| Item | Result |
|---|---|
| Server revision | |
| Executor revision | |
| Computer | |
| `verify` exit code, `missing`, `mismatched` | |
| `skipped` reasons | |
| Two-way edits (step 6) | |
| Simultaneous edit: conflict and resolution | |
| Simultaneous edit: clean merge | |
| Screenshots | |
