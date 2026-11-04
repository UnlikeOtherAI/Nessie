# Folder sync hands-on verification

On 4 November 2026, an agent operated the real local Nessie app through
headless Edge on Windows Minis, using Playwright for individual clicks,
typing and inspection. This was an interactive user-flow check, separate
from the browser fixture and unit tests. No sync requests or reports were
mocked. Windows filesystem saves supplied the computer side of each edit.

The API/admin ran from `930c20037b` on ports 5754/5755 against an isolated
Postgres database, `nessie_folder_sync_user_20261104`. The computer was a real
paired daemon named Minis, private to the local-mode owner in Default Team.
Its executor JavaScript initially came from `a728181ac2`; the native helper
was reused from `08ac3d1dd9` after verifying its source was unchanged. The
candidate did not enable personal-provider credentials. State, uploaded
bytes, mirrors and private browser traces lived outside the worktrees.

| Flow tried through the product | Observed result |
|---|---|
| Computers → Add a computer → enter pairing code → Only me | The actual daemon paired and appeared Online as a private computer. |
| CLI `sync on` → Overview request → Review and allow → Allow sync | Sync became Up to date; Documents offered its computer status doorway. |
| My Documents → New → Document → Publish | The new document appeared as Markdown under `Nessie/Default Team/My Documents`. Its contents matched the editor. |
| Save an edit in that local Markdown file | Initially failed with HTTP 500: personal-page indexing had no persisted inference actor origin. After the API fix, the same pending operation retried successfully, without recreating the pairing, file, journal or operation. The wording appeared in Documents. |
| Edit document → Done in Nessie | The saved wording reached the local Markdown file. |
| Pause → edit the same paragraph differently in Nessie and locally → Resume | While paused the remote save did not change the local file. After resuming, Sync showed Needs you and a real conflict. Both versions existed on disk, with the local one in a conflicted copy. |
| Keep mine on the 390 px phone layout | The conflict closed, the copy disappeared, and both the canonical file and Documents showed the local wording. |
| Save a new local folder containing `.md` and `.txt` files | The folder and both files appeared in Documents. Opening each showed its actual saved contents. |
| Rename that folder and its text file on disk | Documents updated both names and retained their contents and hierarchy. |
| Move the whole mirrored My Documents folder outside the mirror | No documents were archived. Sync showed Deletions waiting for you with `space_folder_missing`. |
| Put the files back on the phone layout | The main file, renamed folder and both nested files returned to disk with their contents. Sync returned to Up to date. |
| Pause → change the opening in Nessie and the closing locally → Resume | Both paragraph changes merged into the same local file, without a conflict or decision row. |
| Make another overlapping edit → Keep Nessie’s | The canonical file contained the Nessie wording and no conflicted copy remained. |
| Run the supported CLI `sync verify --json` | Exit 0: expected 3, present 3; missing, mismatched, extra and skipped were all empty. |
| Remove the whole space folder again → Delete in Nessie too → confirm | The documents were archived; Documents showed zero items and Sync settled with zero entries. Both out-of-mirror test backups remained available. |
| Create another local Markdown file → Turn off → confirm | Nessie showed Off and kept the local file. This exposed an idle-daemon bug: its local status remained Up to date until the full reconcile because the long-poll stop was treated as an error. The correction is `640118417f`. |
| Rebuild the client at `640118417f`, retain the pairing/state, explicitly turn on locally, approve again, then Turn off | The actual idle computer settled Off with `enabled: false` and `serverStatus: disabled` within 4.4 seconds. The retained file stayed on disk. A later local edit did not appear in the file opened in Documents. |

The inference-origin fix is covered by a real Postgres API regression for
personal-document edits/creation and Markdown file creation/new versions.
The idle-stop regression drives the actual daemon loop for disabled and
reauthorization responses, rather than calling only a syncing pass.
The final executor build and full folder-sync gate passed on Minis: 297 tests,
zero failures and zero skips, including the new idle-loop cases.

## Limits

This local team used synthetic documents. Production mirroring of the owner's
real documents remains unclaimed. Local-mode sign-in was fixture setup;
authentication itself was not under test. Live UOA alert and billing authority
was unavailable locally. Search indexing had no configured inference provider;
file display and sync were checked, not successful semantic indexing.

The native console screenshots exercise mocked host bridges. The Windows
helper and daemon ran for real, but an installed signed Nessie Computer release
was not manually exercised. Notepad's nested file dialog was not reliably
targetable by the Windows automation tool, so local edits used filesystem
saves rather than claiming editor clicks. No existing user document was edited.

Private traces and logs remain under
`C:/Users/ondre/BuildArtifacts/Nessie/finish-folder-sync-live-20261104`.
Only curated Sync screenshots are published; raw traces may contain the
isolated local session and are not committed.

## Review fixes and repeat run

The repeat run used API/admin and executor source `1c45297278`, retaining the
same paired computer and external test state. It published a new document,
paused sync, made overlapping browser/local edits and resumed to a real
conflict. After another pause, a newer canonical edit was saved locally and
the supported CLI queued Keep mine before the next scan. Resuming preserved
that edit in both files and reopened the row. The refreshed choice was then
applied through the phone UI. Verification returned expected/present 2/2 with
no missing, mismatched, extra or skipped files; the conflict copy was gone.

This exposed a separate display problem: Documents retained its previously
cached body until a normal browser refresh, which then showed the newest
wording. The directory cache now invalidates only that document's body and
history when its version changes, retaining bodies for metadata-only changes.

The four data-loss regressions cover unreadable folders, a canonical edit
arriving before a choice, a save during journal flushing and a child edited
after the pull but before folder archive. The archive binds descendant ids
and revisions through a constant-size hash checked under the page/tree locks.
The updated engine gate passed 304 cases without skips; the schema gate
passed 37 and the knowledge journal gate passed 46. Two test harness races
were corrected: the idle-loop check now waits for its writer before reading
Windows status, and the expected long-poll refusal has a rejection handler
attached before the pause can arrive.
