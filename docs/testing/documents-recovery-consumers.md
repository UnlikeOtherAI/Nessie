# Documents recovery consumers

This source tranche follows the accepted [server contract](documents-recovery-delivery.md).
It assembles the Documents portions of 55539dad7, a5ba20485, 6866e72f6 and
ada76a6b1, plus eeb24819f's real SSE parser/bootstrap proof, on reviewed parent
0e5be6be6. Earlier 927059233 and historical editor/browser results remain
historical evidence only; they do not establish acceptance of this new tree.

## Homes, doorways and ownership

The existing Documents New document/Edit/History doorways and standalone
document route use one KnowledgeEditorPane and KnowledgeHistoryDialog.
PageEditor keeps a save attempt tied to its mounted, uncovered editor and
submitted words. Typing remains available; a late acknowledgment cannot clear
newer words, a different destination or a replacement editor. Ordinary owning
success still clears its draft and closes. Errors remain beside the title.
That is the submitting editor — a new page, and Platform Skills. An existing
Documents page autosaves instead (`PageAutosaveEditor`), so it keeps no local
draft and has no Save version to own. Done waits for the final write when
something has changed. An ordinary failure keeps the editor and Retry in
place. Only the same, unchanged editor can close on acknowledgement.

Native creation persists a UUID and the exact original input in the scoped
draft, verifies local durability before sending and resolves unknown outcomes
through the actor/team/space receipt. It checks the immutable original content,
location, revision and version before adopting that page. Local page IDs never
choose the server target. Pending update/move/publication commands retain their
own revision/version and require explicit Save/Publish. A newer writer produces
a conflict; it is never adopted as an overwrite baseline. Location-only retry
uses move with If-Match and omitted position, without a content version.

Current publication-menu callers still supply required expectedVersionId.
Native retry adds revision CAS and pins the same acknowledged version. Original
actor provenance, the published-body review/share controls and private-source
restrictions remain current-main behavior. Platform Skills reuses the editor
but retains its own acknowledged ID/revision only while mounted; no native
reload receipt is invented for its provider. The stable useContentMutation
callbacks are a shared dependency of editor save ownership, with their existing
retired-generation fence retained. No profile/readers tranche is included.
The common guarded local-storage primitive lives in lib/draft-storage so both
the navigation hook and recovery facade depend downward through the layers.

## Bounded verification sources

Run package gates only after parent review and allocation, with normal Turbo
dependencies, exported DATABASE_URL and TZ=UTC. Frontend-only gates can use the
explicit dummy database; this is not PostgreSQL authority proof.

- `turbo run test:documents-recovery --filter=@nessie/admin --concurrency=1`:
  creation receipts, exact content proof, unknown-outcome reconciliation,
  pending commands/CAS, editor contracts and actual SSE bootstrap parser.
- `turbo run test:ui:documents-recovery --filter=@nessie/admin --concurrency=1`:
  actual useDraft durability/ownership, stable content mutation identity and
  the owning publication callback plus body-disclosure hook request proofs.
  This UI gate is local-only; ordinary `test` remains unit-only.
- Admin typecheck checks the current required publish signature and preserved
  provider/provenance fields after assembling the donors.
- `pnpm --filter @nessie/admin test:e2e:documents-recovery`: headless 1280/390
  actual PageEditor late-save ownership; native lost-create/reload/newer words,
  lost-publish/location-only retry and quota/same-key retry; the recovered
  page's real publication action and published-body review/share dialog;
  the standalone existing page's autosave: If-Match and `version: false` on
  every save, a late acknowledgment that never draws back newer words, a stale
  save that reloads the page with "Updated by someone else just now", and
  "Name this version…" and Done each sending `version: true`.
  A second conflict refuses the replacement read. The form must wait until
  Retry reads the new revision, with no repeat of the rejected PATCH.
- The Project Docs browser journey covers the final write at both widths.
  Columns holds and refuses the first seal, then checks Retry against the
  same body and If-Match. List accepts a held write after a second edit,
  checks that editing continues and reads back both edits after Done. Tree
  exercises immediate success. All three use the same page editor.
  For a manual pass, open `/e2e/project-docs/index.html?seal=refused` or
  `?seal=conflict`. Each has its own synthetic space. To keep an unfinished
  draft and start again, append `&sample=1` through `&sample=999`. Return to
  the same URL to recover that draft. Create a disposable draft, edit its title, wait for
  Saved and press Done. On refusal, Retry saves the proposed version. On
  conflict, the first read fails and Retry loads “Another editor’s revision”.
  Press Done unchanged and check the reader and the folder row show that
  title. Check for a single directory read for this page after Retry, with
  no replay of the conflicting change.
- Existing real Platform Skills router journey with
  `PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY=1` checks its separate delayed-create,
  delayed-edit, cancel/reopen, exact known-page revision and replacement draft.
  Give PLATFORM_SKILLS_SCREENSHOT_DIRECTORY a fresh durable external path.

The new Documents browser fixture contains only its own consumers. It does not
import later people modes or broad audit task lists. It owns the worktree's
fixed API/admin ports and refuses existing servers. Every run uses a unique
external evidence directory, checks HTTP 200/@vite/client in-run, saves result
IDs/actions and screenshots, and closes contexts/browser/Vite/mock API through
nested cleanup. Controlled HTTP is not live UOA, PostgreSQL or production proof.
Keep unexpected-request assertions strict. The existing published-body sharing
server and browser regression retain ownership of full current-source access,
stale review refusal and revocation; this focused fixture adds only combination
proof that native recovery preserves the exact-version menu and review doorway.

## Source checkpoint

Compiler, tests, package installation, database, Vite, browser and native work
remain unrun. Source review/light checks are recorded with the commit report;
runtime acceptance requires the parent-coordinated allocation after the backend
owner releases its slot. No earlier people suite needs repeating for this batch.

## Integrated unit, rendering and type verification

The allocation froze clean 37200527abbc64bfd983b275e5c97a5d0a157243,
tree 05bc7d93cd545cdfecc2df1a97e6829c489cfcfc, exact reviewed parent.
On Maxis, the focused Admin unit task passed 38/38 with zero skips (10 Turbo
tasks, 9 cached, 4.923 seconds, exit zero). The local-only three-file rendering
task passed 9/9 with zero skips (10 tasks, 9 cached, 13.969 seconds, exit zero).
Admin typecheck passed all 11 tasks, 10 cached, 34.52 seconds, exit zero;
the changed Admin compiler ran. Normal dependency chains, concurrency one,
max 5120 MiB, TZ=UTC and an exported frontend dummy DATABASE_URL were used.
These are frontend checks, not PostgreSQL or live UOA authority proof.

Raw logs live outside the checkout under the OS-home
`.nessie/testing/documents-recovery-delivery`, named
`gate-37200527a-admin-{unit,ui,typecheck}.log`. SHA-256 values:

- Unit: `353297724448A747A81453E4DCE7D71E22E3BE7E53903FA1A6455B0DBE5CEC3A`.
- UI: `E4A606F35939EBB5F31F52910B41CD27D1311887EFD4242BCA4DC9FE95E83FC4`.
- Typecheck: `652E7D48E123909461426022C2F42D690D7718B58DC10BCAC6DDCE64F435F957`.

After normal exits, the scoped command-line/recursive-ancestry and gate-window
inventory reported zero owned loaded children, zero gate-window candidates and
zero listeners on 5584/5585 (`gate-37200527a-admin-release.json`). The sole
compiler slot was explicitly released before this evidence-only change.
Browser/Vite/mock API, Platform Skills headless and native work remain unrun;
the next bounded browser allocation requires fresh parent load coordination.
Original evidence and the blocked UOA reservation remain untouched.

## Retained first browser failure and diagnostic checkpoint

The browser-only allocation froze clean 1c5d0676015fd8456a2616be694d96cf7460fa2a,
tree d8982ea96d220c060f56a443494e180da986ff3c. Its first 1280 journey reached
native lost-create/reload/newer words/location recovery, lost-publication move,
quota/same-key retry and the actual exact-version publication and body-sharing
dialog. It then failed the standalone replacement editor's immediate title
assertion on its second Cancel/reopen: actual `Cancelled editor submitted version`,
expected `Replacement editor words`. The same replacement title had passed
immediately after the retired save acknowledgment. This is an incomplete
browser gate, not a pass of the whole 1280 journey. Neither 390 nor Skills ran.

All eleven PNGs in external `documents-recovery-delivery/run-58gvi3` were
inspected. health.json records HTTP 200 and @vite/client. Raw log
`gate-1c5d06760-documents-headless.log` has SHA-256
`5823DFD614462C903067AF4C9307ED03B9FD927CD1DE2ABA9C03F4CC4E19E561`.
After normal cleanup, scoped command-line/recursive-ancestry and gate-window
inventories found zero owned loaded children, zero candidates and zero
listeners on 5584/5585 (`gate-1c5d06760-browser-release.json`). The sole slot
was explicitly released before the following fixture-only diagnostics.

Source review alone does not establish a product cause. useDraft restores its
stored value in a mount effect, whereas the original fixture asserted the value
immediately after Edit. The fixture now reads only this synthetic actor/page's
exact scoped draft before/after final Cancel and at immediate/settled reopen;
it never writes storage. A bounded wait awaits the same expected replacement
title before the unchanged strict equality. Failure JSON retains checkpoints,
unexpected requests and server/browser errors. No useDraft, product ownership
guard, expected text or effect/request count was changed on timing speculation.

The inspected recovered-page screenshot also exposed a missing fixture read:
the real attachment panel uses GET `/api/knowledge-base/pages/:id/attachments`
and expects AttachmentRecord[]. That explicit GET now returns the fixture's
empty attachment array; unexpected-request assertions remain strict.
The allowlist is limited to page IDs actually owned by this fixture's page map.
The targeted standalone case waits for the real panel's writable empty text,
checks that it read the intended existing page and captures its empty state;
this covers the omission without repeating the 1280 creation/publication steps.

`DOCUMENTS_RECOVERY_CASES=1280:standalone,390:all` selects the failed/unfinished
1280 standalone journey and previously unrun 390 matrix, avoiding a repeat of
the already exercised 1280 creation/publication steps. Then run the still-unrun
Skills save-ownership-only journey when allocated. ESLint, harness syntax and
whitespace checks pass for this diagnostic source; no runtime retry occurred.
The passing 38 unit/9 UI/typecheck gates remain unchanged by these mjs-only edits.

The next targeted allocation froze dd85ad726790258bfbf80f59c89a0cf5e67c5308,
tree 233646b2b4522f2d9751e58afb21a90650507e10. It stopped before any draft
checkpoint or write: the new attachment assertion awaited sheet-only empty text
on an inline panel. Actual AttachmentsDrawer intentionally hides successful
inline empty lists; the page's attachment GET had returned 200 with []. The
retained `run-RqmWN7` failure PNG was inspected, and its failure.json also
identified the real page's GET backlinks dependency. The 390 and Skills cases
again did not run. The log SHA-256 is
`82BAC86A16396ABEF64DFFEA7AC17B747D0B5D9D4073E97B94F88C3E39186A61`.
Normal cleanup and fresh scoped/recursive/gate-window inventory found zero
owned loaded children, candidates and 5584/5585 listeners; the slot was released
before repair (`gate-dd85ad726-browser-release.json`).

The fixture now awaits the exact standalone page's attachment GET, checks
200/{data:[]}, and verifies its intended hidden inline empty state with no
attachment error and the existing Add attachment action enabled. It adds the
actual backlinks GET's empty KnowledgeBacklink[] contract only for pages owned by
the fixture. Strict unexpected-request checks and the same draft expected text
remain. These are fixture corrections, with no production change or evidence
yet resolving hydration timing versus stored-draft loss. No runtime retry has
run on this correction checkpoint.

The subsequent frozen efec46b0ca22fbf247e46ab81a56077d86f0c88b allocation
(tree 58aff69d81fdf88d6c67117f1078bd3b351d5b0c) completed the 1280 attachment
and standalone save/replacement assertions, then stopped on the fixture's
History button locator. All four PNGs in `run-ilajJi` were inspected; health
remained 200/@vite/client, and failure JSON contains no browser/server errors
or unexpected requests. Its raw log SHA-256 is
`FC10417E1059C9D9E70FBE8CCB3DAC70855B528CBF873D29BEA6AD032301A872`.
The first hash sent in the coordination message was erroneous and immediately
corrected to this tool-verified value; the raw log was unchanged.

The read-only checkpoints resolve the original draft question: before final
Cancel the live title is Replacement editor words; after Cancel its scoped
stored draft contains those words. Immediate reopen retains that exact stored
value while the DOM briefly shows the server title, and the mount effect then
restores Replacement editor words. The bounded same-text wait and original
strict equality pass. No product draft loss was observed and no useDraft
change was made.

PagePreview's compact history action sets title to Version history; the shared
screen-bar descriptor uses that title as accessibilityLabel. The fixture now
uses that real accessible name. `DOCUMENTS_RECOVERY_CASES=1280:standalone,390:all`
keeps History in its prior real save context and selects the unfinished 1280
standalone journey plus unrun 390 matrix, then Skills when allocated.
The standalone journey is not a completed passing gate; repeating that coherent
journey is required to reach History, without repeating the 1280 creation matrix.
Scoped/recursive/gate-window cleanup and listener counts were
all zero before repair (`gate-efec46b0c-browser-release.json`); the sole slot
was explicitly released. No runtime retry has run on this fixture-only change.

The remaining History dialog uses Dialog's existing Close accessible name.
Narrow source checks also confirm Skills-only New document and Edit actions
match PlatformSkillsPage, shared editor Save version/Cancel/Document title
match PageEditor, and Markdown source matches the existing Markdown editor.
The responsive helper already opens More page actions for overflow. No new
surface or runtime check was added for this locator inspection.

Before the History screenshot, the fixture now awaits the actual Versions
radiogroup's current `vN` option from the saved page, asserts it is checked and
waits for both selected/current rendered version bodies to contain the exact
fixture words. The result records that current version number. This proves
the owning history read rendered after the real saves, beyond its dialog shell.

## Accepted desktop standalone and retained phone overflow failure

On frozen 9361ef0130de1a0a6bf47e5b710a0ee08749a984 (tree
892bed5ff7bb2fad3d88a0443f4c58530bd1df05), 1280 standalone passed the full
attachment, real saves, retained replacement draft, selected v5, both exact
version bodies and History Close assertions. The previously unrun 390 matrix
completed its creation/reload/loss/move/quota, exact publication/sharing and
standalone draft assertions, then timed out finding the compact History button.
The retained phone screenshot shows that action moved into the real overflow
menu. Skills did not start. This remains a failing overall runner, with an
accepted desktop standalone subset, not a claim that every case passed.

All 17 PNGs in external `run-JLiPNE` were inspected. Its failure JSON preserves
the accepted 1280 result/current v5, phone draft checkpoints, effects counts,
zero unexpected requests and zero browser/server errors. health.json records
200/@vite/client. Raw `gate-9361ef013-documents-headless.log` SHA-256:
`4BE1CF23C1A8FB8A303BFF7C71623EC669B86D358464C5E52925DF2DBE19AD70`.

Owned runtime descendants and listeners were zero after normal cleanup.
The initial raw inventory recorded two recent shell/node candidates already
gone on targeted follow-up; a repeat recorded a transient pwsh whose verified
parent was the pre-existing Codex app-server, also gone on follow-up. None was
stopped or represented as an owned browser child. Both raw release inventories
and `gate-9361ef013-release-candidate-followup.json` remain intact. The sole
owned runtime slot was explicitly released before this fixture-only correction.

The existing responsive descriptor preserves the History label in its overflow
menu while its visible compact button uses Version history as its accessible
name. The fixture now uses the visible button or the real More page actions
menu's exact History menuitem. Selected/current version and body checks remain
unchanged. Next allocation selects `DOCUMENTS_RECOVERY_CASES=390:standalone`
with real saves before History, followed by the still-unrun Skills-only journey;
neither passed 1280 nor either creation matrix needs repeating. ESLint, syntax
and whitespace checks pass; no runtime retry ran on this checkpoint.

## Completed phone standalone and Skills ownership verification

The final bounded host allocation froze clean
f4942fb4c8cf8bf69d8c1b7372658586f9c77460, tree
14f01ba68eaeb0aabd026a4be34db23186b9724a. With
DOCUMENTS_RECOVERY_CASES=390:standalone, the remaining phone journey passed,
exit zero. All four PNGs in `run-FsidIU` were inspected. The exact existing
page 73000000-0000-4000-8000-000000000050 returned attachments 200/{data:[]};
the intentional hidden inline empty state and enabled Add attachment remained.
Real title saves retained newer/replacement words, the scoped draft survived
Cancel/reopen, and explicit final save retired it normally. The actual overflow
History doorway rendered checked current v5 and the exact selected/current
fixture bodies, then Close worked. results.json records v5/page attachment
reads; read-only checkpoint JSON again proves stored words survive the brief
pre-hydration server-title render. Unexpected requests and browser/server
errors were empty. Its zero creation/move/publication counters describe this
standalone-only run, not an absence of the four explicit existing-page saves.

The existing Skills SAVE_OWNERSHIP_ONLY path then passed both 1280 and 390,
exit zero. All sixteen PNGs in `skills-f4942fb4c-f6137e59` were inspected.
Each viewport verified delayed creation preserving newer words, explicit retry
updating the same known page without another creation, acknowledged revision 1
in its update, delayed existing edits, Cancel/reopen replacement ownership and
ordinary successful draft retirement. No native reload receipt was invented
for Skills. The existing runner also executes library navigation, import
preview with expected 400/refusal then retry, category edits, pagination and
bundle setup before its ownership-only early exit. The two console 400 messages
are that asserted fixture refusal, not unhandled page errors. Later full Skills
publication/access cases did not execute despite the runner's broad final log
sentence; no coverage of those cases is claimed here.

Both server starts were verified in-run as HTTP 200 with @vite/client and saved
health.json. Runs were serial, headless on Maxis, fixed 5584/5585, max 5120 MiB,
TZ=UTC and frontend dummy DATABASE_URL; Skills enabled only its existing preview
flag and received a fresh external screenshot directory. No compiler, unit/UI,
typecheck, native, database, Fedora or live UOA work ran in this allocation.
No passed desktop or creation matrix was repeated. Coverage is the retained
creation/publication subsets, accepted desktop standalone and now passing phone
standalone plus Skills ownership, with all earlier raw failures preserved.
Controlled HTTP/session fixtures do not replace backend authority/PG proofs.

Raw log SHA-256 values under the same external evidence root:

- `gate-f4942fb4c-documents-headless.log`:
  `D1799158937F5857563E04090A20FAC9675CD4699D5570532CEC1DA9AD3687F9`.
- `gate-f4942fb4c-skills-headless.log`:
  `B40047C311C5C158D82E90E5C5D137B35B55E0576BE2DA0DDFEAB18FC5E0C41D`.

After normal runner/browser/Vite exits, fresh scoped command-line and recursive
ancestry checks found zero owned children, zero gate-window candidates and zero
listeners on 5584/5585 (`gate-f4942fb4c-browser-release.json`). The sole host
runtime slot was explicitly released before this evidence-only edit. Original
branches, all failure logs/PNGs/checkpoints, databases, VM and blocked UOA
reservation were preserved. No source correction was needed in the final run.

## CI draft identity assertion repair

PR 1337 CI run 38737215589, Test other packages job 116429739306, passed
2634/2635 Admin unit cases and failed TAP 1107 in draft-surfaces.test.ts. Its
source registry still required the old shared literal `new` fallback. The
reviewed editor instead computes newDraftIdentity from spaceId and parentPageId,
keeps explicit provider draftIdentity and existing page ID precedence, then
passes that scoped storageKey to useDraft. Restoring the old production
spelling would undo destination isolation, so only the stale test changes.

The same existing case now requires the current entity-key precedence, the
space/folder tuple and propagation of storageKey into the durable draft hook.
Its useDraft and other surface/no-discard assertions remain. No production,
identity, ownership, sharing or provider behavior changes.

`turbo run test:documents-draft-identity --filter=@nessie/admin --concurrency=1`
uses normal build dependencies and an anchored exact Node test-name selection
for this single previously failing case in its owning file. It does not repeat
the ordinary full unit suite, completed 38/9 gates, browser or typecheck.
This focused retry remains unrun pending parent review and capacity allocation.

The complete raw CI log remains under OS-home
`.codex/audit-evidence/documents-delivery-20261015/ci-38737215589-other-packages-116429739306-complete.log`,
SHA-256 `38CFE732E80C73D93924DD2B252F7237DBCAC97F99F631CB016B515FD318B3EC`.
The original zero-byte raw.log from the gh output refusal also remains intact.
Boundary's separate knowledge fixture repairs are outside this consumer patch.

### Verified focused CI repairs

The execution-only allocation merged reviewed parent
22bb91ad5a54958bf60242f5b7ded807a81afe89 into clean/pushed owned checkpoint
f938a12e1315f0ca6582307f0846e917365ba1f2. Its tree was exactly the reviewed
parent tree, 5351cc475f575f774d4467c91e47ce8767ce3d5b; AGENTS/task conflicts
retained both accepted named gates. Source stayed frozen through both runs.

On Maxis, serial normal Turbo with concurrency one, max 5120 MiB, TZ=UTC and
an exported frontend dummy DATABASE_URL passed:

- `test:documents-provider-fixture --filter=@nessie/knowledge`: 10/10 existing
  provider unit cases, zero skips, seven tasks successful, six cached,
  3.88 seconds, exit zero. This was an authorized execution handoff of the
  reviewed provider fake correction; its source was not edited here.
- `test:documents-draft-identity --filter=@nessie/admin`: the one exact named
  source assertion passed, zero skips, ten tasks successful, nine cached,
  3.729 seconds, exit zero. No other file cases were selected.

Raw logs under the existing external Documents evidence root have SHA-256:

- `gate-f938a12e1-provider-fixture.log`:
  `6F961D2BE5CE3F390273062752E3E6BB5969F7FC33CB463529B04E8563F847A0`.
- `gate-f938a12e1-draft-identity.log`:
  `875CB27BD7189779F3F5B0E7B2F59668C00BF1522B6BCE9858119B8C6F646B04`.

The scoped/recursive inventory found zero owned runtime children and zero
5584/5585 listeners. It retained three recent shell/node candidates and their
wrapper ancestry; targeted follow-up found all four IDs already gone, zero
survivors and no processes stopped. Both `gate-f938a12e1-release.json` and
`gate-f938a12e1-candidate-followup.json` remain raw evidence. Unrelated baseline
tunnels/jobs were preserved. The sole compiler slot was explicitly released
before this evidence-only edit. No full 2635/38/9/47 suite, browser, typecheck,
database, migration, tunnel, guest, native or UOA work was repeated. These fake
and source-reading checks are not a new PostgreSQL or production claim.
