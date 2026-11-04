# Folder sync — rehearsal evidence (local stack, 2026-11-03)

The first run of the real executor engine against the real API, Postgres and
`FileService` (plan §8.6, rehearsed locally before the hosted run). Every
earlier test ran the engine against a fake server, or the server against direct
calls. This page records what was run, what passed, and what the rehearsal
found and fixed. The current procedure is the
[verification runbook](folder-sync-verification.md); final automated results
are in [delivery evidence](../evidence/2026-11-04-folder-sync/README.md).

## Stack

Minis (Windows 11, Node 24.17), one worktree on branch
`claude/folder-sync-t11-rehearsal` (from integration `a8dd351d67`).

| Part | How |
|---|---|
| Database | Fresh `nessie_t11_rehearsal_1103` on `nessie-local-postgres` (127.0.0.1:55432), `CREATE EXTENSION vector`, `prisma migrate deploy` from `api/` — both folder-sync migrations applied |
| API + worker | `node node_modules/tsx/dist/cli.mjs api/src/index.ts` in local mode on 5604 (`NESSIE_MODE=local`, `NESSIE_STORAGE_BACKEND=filesystem`, `NESSIE_STORAGE_LOCAL_PATH=<scratch>/storage`, `NESSIE_CORS_ORIGINS=http://127.0.0.1:5605`, unreachable model URL); embedded worker from `worker/dist` |
| Admin | Vite on 5605 through `admin/e2e/navigation/lib/servers.mjs` (`NAV_E2E_*_PORT`) |
| Owner | `POST /api/auth/bootstrap` with the token the API prints, then `/api/auth/dev-login` |
| Executor | `pnpm exec turbo run build --filter=@nessie/executor`, `cargo build --release` in `executor/native`, `prepareExecutorRuntime` → `nessie-executor-runtime.exe nessie-executor.cjs`, with `NESSIE_EXECUTOR_PACKAGED_CLI=1 NESSIE_EXECUTOR_ALLOW_LOCAL_API=1 NESSIE_API_PORT=5604` |
| Pairing | `pairing-start --api http://127.0.0.1:5604 --state-dir ~/.nessie-t11-rehearsal/exec-<n> --workspace <dir> --json`; claim with `POST /api/executor-pairing/preview` + `/claim` (`scope: private`) as the owner; `serve --state-dir …` |
| Sync | `sync --state-dir … --root ~/.nessie-t11-mirrors/<n>/Nessie on`, then `POST /api/executors/:id/folder-sync/confirm {includeSensitive: true}` — the Sync tab's Allow |

Facts that cost a run each:

- The state directory must not sit under `%TEMP%`: its inherited ACL fails the
  owner-only check (`EXECUTOR_STATE_SECURITY_IO_FAILURE`). Use a folder under
  the home directory.
- A chosen root must exist (only the default `~/Documents/Nessie` is created)
  and must not sit under the state directory's parent (`root_inside_state_directory`).
- Two pairings under one OS account both enrol local inference; the second
  daemon can exit at start with `personal_inference_admission_busy` and needs a
  second start. Each daemon's first seconds also show one
  `Executor connection is fenced` while its local-inference supervisor claims a
  new epoch; it recovers by itself.

## Seeded team (through the routes, not SQL)

235 pages in five mirrored spaces in 64 s: My Documents, Engineering (folders
six deep), `Marketing & Sales: 2026/Q4`, Company Handbook (organisation
visibility) and People (sensitive tier).

| Kind | Count |
|---|---|
| Rich-text documents (headings, nested lists, ordered list, table, link, image, quote, code) | 100 |
| Documents with awkward titles (Czech, Japanese, emoji, `<>:"/\|?*`, `CON`, `aux`, trailing dot and spaces, leading dot, tab, case collisions, duplicates, 200+ bytes, NFC/NFD `Café`) | 19 |
| Markdown files | 50 |
| PDFs (1 KB – 1.5 MB) | 20 |
| Binaries (0.1 – 4.3 MB) | 15 |
| PNG images (real, up to 3 MB) | 5 |
| 20 MiB `.mov` (three upload parts) | 1 |
| Empty file, plain-text files, awkward file names (`COM1.txt`, `notes .md`, `UPPER.TXT`/`upper.txt`, `Résumé final.pdf`) | 11 |
| Spreadsheets (created empty) | 2 |
| Published documents | 2 |
| Sensitive page in a normal space | 1 |
| Folders | 9 |

Not mirrored, and checked absent: an archived page, a restricted page in a
mirrored space, a restricted space with a page, a page only shared with the
owner from a colleague's My Documents, and an agent's home space.

## Initial sync and the verify gate

| | Computer A | Computer B (after the fixes) |
|---|---|---|
| Files / bytes | 224 / 74,206,622 | 210 / 440,438,325 |
| Allow → `up_to_date` | 75 s, 25 s of it the 429 loop below | 35 s, six 429s absorbed by backoff |
| `sync verify --json` | expected 224, present 224, `missing: []`, `mismatched: []`, `extra: []` | expected 210, present 210, all empty |
| Skipped | `agent_private_space`, `restricted_space`, `no_content_yet` ×2 (the empty spreadsheets) | the same four |

The independent comparison (`compare.mjs`, Prisma plus the filesystem store,
none of the engine's code) matched every file page's stored bytes and every
document's Markdown rendition to a file in the right space directory, counted
directories against folders per space, and found none of the excluded titles.
Its only difference both times was the two never-edited spreadsheets. No
rich-text document came out lossy; the awkward names mapped as the standard
says (`_CON.md`, `_aux.md`, `_COM1.txt`, `_.hidden notes.md`, `REPORT (2).md`,
`report (3).md`, `upper (2).txt`, a `~5e63ac` suffix on the long title).

## Two-way behaviour

| Case | Result |
|---|---|
| Local edit of a document | New version "Synced from Minis" within the 2 s stability wait |
| Edit in Nessie | Download 0.7 s after the save |
| Local new folder, `.md`, 3 MB binary, `.txt` | Pages created (a new `.md` becomes a Markdown file page) |
| Local rename, move to another folder | Page renamed, moved |
| Local delete | Page archived |
| Delete in Nessie | File moved to Deleted files |
| Restore in Nessie (`restoreArchivedPage`; no route offers it) | File came back |
| Delete a 21-entry folder (under the 20 % brake) | Archived, as the brake rule says |
| Delete the whole My Documents folder | 12 deletions held (`space_folder_missing`); Put the files back restored them in 66 s |
| Pause in Nessie, local edit, Resume | Edit refused while paused, uploaded on resume |
| 60 MiB local file, daemon killed after 3 of 8 parts | Resumed at part 4, no part sent twice, stored hash equal |
| 150 MiB Nessie file, daemon killed at 21 MB | Resumed with a 206 range, hash equal |
| Two computers, overlapping edits at once | Conflicted copy on disk and as a sibling page, one row, `needs_attention`; Keep mine and Keep Nessie's both converged both computers and archived the copy |
| Two computers, non-overlapping edits at once | Clean merge, no copy, no row (5 runs) |
| New space shared by a colleague | Mirrored on both in 22 s |
| Colleague closes that space | A: folder to Deleted files, `access_removed`; B (paused with an unsynced edit): `access_removed` + `access_removed_edit_kept` |
| Turn off in Nessie | See fix 5 |
| Admin Sync tab against a live daemon (headless, 1280 wide; picture kept outside the repository) | Up to date, 220 files and folders, sensitive included, "4 documents stay in Nessie only", the `access_removed` row, no page errors |

## Found and fixed (each with a regression test)

1. **429 hammering** (`bf452fd18c`). The API's per-IP limiter answers
   `RATE_LIMITED`, not the sync code; the engine re-planned at once and sent
   1,664 refused downloads in 25 s. Any 429 is now transient and the pass backs
   off. `folder-sync-transient-errors.test.ts`.
2. **Held deletes flickered away** (`563cac5397`). A pass woken by journal news
   or a watcher hint scanned nothing, dropped the held set and any decision for
   it, and Put the files back answered 400 for a missing batch. While deletes
   are held every pass walks the whole folder. The engine also called a folder
   with held deletes `up_to_date`; it is now `needs_attention`, as the Sync tab
   says. `folder-sync-held-deletes-hold.test.ts`.
3. **A complete download part stalled the whole folder** (`c434377792`). An
   install refused after its fetch (A8) leaves a whole `.part`; the next attempt
   asked for `bytes=<length>-`, the real route answers a bodiless 416, the
   engine read it as transient and every pass failed (seen on B: no head
   installed, no conflict row raised). A complete part goes to the hash check; a
   restart reopens the part instead of truncating an append handle, which Windows
   refuses. The fake server now answers 416 as the real route does.
   `folder-sync-download-part.test.ts`.
4. **Turn off in Nessie never reached the console** (`10ff743110`). The daemon
   learns it from a pull's 409 `DISABLED`, which the engine logged as a failure
   every backoff. A stop code from any call ends the pass with that status.
   `folder-sync-stop-on-pull.test.ts`.
5. **Turn off in Nessie undid itself** (`f4c78472c7`). Nessie's handshake asks
   again for a turned-off sync, so the daemon re-raised the request seconds after
   the owner turned it off. The engine now turns its own switch off when Nessie
   turns sync off; only a person turning it on here asks again.
   `folder-sync-stop-on-pull.test.ts`.

## Fixed after the rehearsal (T13, each with a regression test)

6. **New spreadsheets never synced.** A spreadsheet is created with no version
   at all, and only batches triggered compaction, so a never-edited workbook
   had no xlsx of record and stayed `no_content_yet`. The idle sweep now takes
   a first version of a head with none and no unsaved batches within a tick
   (`worker/test/db/spreadsheet-sweeps.test.ts`, `spreadsheet-compact.test.ts`,
   `api/test/executor-daemon-sync-routes.test.ts`). The daemon routes render
   through the process's one spreadsheet service.
7. **Downloads hit the per-IP 120/min bucket.** Downloads have their own
   windows: 600/min per executor after the signature, 1,200/min per IP before
   it (`folder-sync-authority.test.ts`, `executor-daemon-sync-routes.test.ts`).
8. **Pause in Nessie was noticed late.** Paused now refuses reads as well as
   writes, and a waiting long-poll answers `PAUSED` within one fallback poll
   (`folder-sync-authority.test.ts`).
9. **Conflicted copies were named after the host.** The handshake carries the
   computer's label from Nessie (`folder-sync-engine.test.ts`,
   `folder-sync-path-mapping.test.ts`).
10. **A move into another space's folder read as "no write access".** The
    engine puts it back with a `moved_to_other_space` row and never marks the
    page read-only (`folder-sync-cross-space-move.test.ts`).
11. **Sync tab copy.** Only conflicted copies sit under "Needs your decision";
    every other row is under "Notes from sync"; `access_removed` names the
    space; the not-synced line counts items, not documents
    (`admin/test/folder-sync-surfaces.test.ts`, `test:e2e:folder-sync`).

## Found, not fixed

- **One lost update — explained (T12).** Right after a Keep mine resolved on
  B, saves on A and B ended with B's save (v7, base v6) replacing A's line
  from v6; no copy, no row, no trash entry. The API log shows B fetching v6
  in one pass and sending v7 as a plain write, without a 409, in a later pass
  on a new connection; a merge would have fetched and sent in one pass. So v6
  was installed on B first and B's text, computed from the pre-v6 file, was
  written over it afterwards: the edit files of that run (`a6.tmp`, `b6.tmp`)
  were written 4.1 s apart, unlike the later script's 1 ms. To sync that is a
  person's later save that removes the line; v6 stays in the history. The
  later 1 ms races merged cleanly. Looking for it found a real hole: a save
  landing between an install's rename and its record was recorded as the
  installed version, never uploaded, and stalled later downloads; the record
  now hashes the file (`folder-sync-save-after-install.test.ts`,
  `folder-sync-keep-mine-race.test.ts`).
- **Known simulator seed 642 fails** on this branch and on `a8dd351d67`
  without these fixes (`PC1: Shared is on disk but not in Nessie`).
- A daemon restart while Nessie had sync turned off re-raised the request
  (the handshake asks again); fix 5 stops a running daemon doing it, but a
  daemon whose switch was already on before the fix still asks once.

## Not verified here

The bell (local mode answers 503 for alerts), the native consoles, and
anything on the hosted deployment.
