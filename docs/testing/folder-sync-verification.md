# Folder sync: real-data verification

The acceptance check for folder sync against the real app: every document the
owner can read in the UnlikeOtherAI team is present and byte-correct under
`~/Documents/Nessie` on a Windows computer, and edits on either side converge,
including a simultaneous-edit conflict. The automated gates are in
[focused gates](focused-gates.md#folder-sync); the rules being checked are in
[the folder sync standard](../standards/folder-sync.md).

Steps marked **[person]** need the signed-in owner; an agent cannot sign in
for them.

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
