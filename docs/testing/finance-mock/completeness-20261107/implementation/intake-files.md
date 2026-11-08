# Receipt intake and local original files

Picked files now retain their actual bytes on the canonical receipt source.
Upload results, replacement, attachment, original viewing and downloads consume
those sources. Intake rules have separate editable and committed values.
These changes use browser-local state only; they introduce no financial API,
provider, OCR, PDF parser, database or durable identity store.

## Checkout and ownership

- Exact worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-48dbeb3c`.
- Branch: `t3/finance-receipt-intake-files`.
- Confirmed clean base: `0f529d0b1309a638e068be002895cf11e5df3c59`, supplied from
  `fix/finance-completeness-integration-20261107`. Confirmation preceded edits.
- No other checkout was created, switched, restored or written. No delegation,
  PR, merge or watch. Ledger and business reducers, historical audit probes,
  generated inventory, coordinator delivery ledger and shared guides are untouched.
- Read the integrated receipt/settings contracts, implementation ownership,
  assigned code reports, UI design, navigation/overlays/native shell, testing
  and Finance guides. Applied Unslop. Benchmark reads used the supplied immutable
  RIO and ezBookkeeping Git objects only; no benchmark was changed or executed.
- ChatterBox tools were unavailable. Maxis host load and free memory were checked
  before the focused jobs. No remote worker or additional application service ran.

## Finding disposition

| Finding | Implemented behavior |
| --- | --- |
| C05-001 | Add creates a distinct rule draft. Review reopens the selected committed rule. Save consumes mailbox, sender, subject and attachment restriction; invalid/disconnected choices remain editable. Cancel and header Back discard the rule draft. Saved readback and the older-mail handoff use the selected rule. |
| C05-003 | Real selections own stable source IDs, filenames, MIME/size/modified metadata and File/Blob bytes. Results contain those receipts, not the old two-file batch. Invalid headers/types, empty files and files above 25 MiB are rejected. Accepted siblings can be retained once. Repeated Save cannot create another batch. |
| C05-004 | Local selection validation reaches rejection/subset results; accepted files reach retained results. Continue later and resume reuse the same retained batch. Intake has ordinary accepted/rejected activity doors. Processing and Check later retain the owning original, and Check outcome opens manual review for picked files. No incoming-mail delivery or asynchronous OCR event is claimed. |
| C05-005 | One retained, readonly team address supplies Copy and the selectable fallback. Clipboard denial keeps the same selected value. Arbitrary address edits cannot create another address authority. |
| C06-002 | Replacement requires one valid source. Empty/unsupported/multiple selections cannot replace anything. Cancel drops pending byte references. Commit retains earlier sources, changes only the explicit target, invalidates Ready and keeps the successful sibling. |
| C07-003 | Attach consumes actual selected bytes, including `sourceTask.receiptId` created before a manual receipt is saved. The shared leave dialog saves that owner before the file handoff. New-transaction attachment updates its evidence task without changing a saved movement association. |
| C07-004 | Available originals use AttachmentViewer with `localBlob` and `saveDownloadBlob` with captured team context. Page/source identity controls every download. Missing authored page-two, locked/damaged and credit-note bytes show useful return/previous/replacement recovery, without a success claim or an enabled dead download. Cold download routes expose the same real actions/recovery. Credit-note facts and the separate original-purchase doorway remain. |
| C01-009; receipt-original portion of C20-003 | The read-only original keeps its restricted return and page selection. Missing page two has Previous/Return, no download and no edit doorway. Other absent receipt originals have the same byte-availability decision and an editable replacement doorway where appropriate. This does not close unrelated agent-generated file/export gaps. |

C05-002/006/007 and the receipt foundation's reviewed/captured/deletion repairs
are preserved. New regressions found during implementation were removed:
picked receipts no longer display OfficeLab's artwork; evidence drafts no longer
say Reviewed/£120; replacement inputs do not claim a different fixed filename;
picked locked replacements do not claim password removal or paper verification.

## Contracts for integration

`FinanceRecords.receipts` remains the sole receipt authority. Its new `intake`
domain contains rule drafts/commits, pending selections, batch references,
validation errors and source-view identity. A batch stores receipt IDs and
rejected metadata, not another copy of accepted bytes. On commit, pending
sources move onto `byId[receiptId].sources` and the pending selection is removed.

`ReceiptSource` adds optional `blob`, `mime`, `size`, `lastModified` and `origin`.
Picked files have `origin: 'picked'` and retain the actual File object. Their
`pages: ['file']` denotes one opaque original, not a parsed one-page PDF. The
shared viewer owns PDF rendering. Authored captures retain their ordered page
IDs. Only explicit byte-bearing authored SVG assets are downloadable as `.svg`;
missing pages never reuse another page's artwork or masquerade as a PDF.

`sourceTask: {receiptId, mode, returnRoute}` is consumed even if ambient receipt
selection differs. Attach preserves the active original unless it is the first;
replace selects the new original and requires review. Historical originals stay
inspectable by source ID. A new transaction retains `movementTask.evidenceReceiptId`;
the ledger owner must still commit/discard that task with its transaction draft.
No source code here commits cash or associates a saved movement before that Save.

`receiptOriginal(session, screen, screens)` resolves exact local bytes or an
explicit unavailable result. Source-page navigation keeps the receipt and uses
declared routes for capture/email pages. Deletion removes every owned Blob
reference and source access; other receipts survive. Team-generation retirement
reconstructs the session, refuses late selection validation, closes the shared
viewer and revokes its object URLs. A canceled or superseded picker cannot
restore its old selection asynchronously.

### Small shared edits

- `finance-records.ts`: one body-replacement helper retaining header/context/Help.
- `finance-transition.ts` and `finance-record-presentation.ts`: compose the owned
  reducers/projections; presentation optionally receives loaded inventory for
  explicit authored assets. `FinanceMockScreen` supplies it.
- `FinanceMockScreen.tsx`: File callbacks with selection/team fences, original
  viewer/download dispatch, canonical address, intake fields and translated titles.
- `mock-types.ts`: optional typed `MockRuntime.files` callback. `MockFields` uses
  it only on owned file screens, retains the native selected-file label, applies
  picker constraints and makes both address fields readonly/selectable.
- `MockNodes.tsx`: translated text interpolation and long-filename wrapping.
- `receipt-model.ts`: source metadata and initialized intake state.
- `receipt-record.ts`: remove the old filename-blind Attach association mutation;
  unchanged Leave returns directly instead of opening the authored dirty example.
- `receipt-capture.ts`: processing checks operate on the selected receipt.
- `receipt-decisions.ts`: deletion drops owned byte references.
- `receipt-editor.ts`: read-only source aliases retain OfficeLab's identity.
- `receipt-projection.ts`: picked replacements do not assert paper/encryption facts.
- `receipt-route.ts`: existing scoped query is retained for download/delay aliases.
- Seven `finance.json` catalogs: all new Nessie controls/errors/explanations.

Settings field dispatch/errors, receipt query declaration, shared Dialog, Help,
assistant, WebMCP and navigation owners, and KeyValueList facts remain in place.
All owned code files are below 500 lines. No navigation framework, source store,
review catalog, reset control or mock announcement was added.

## Verification receipts

Maxis, Windows, Node 24.19.0, own frozen pnpm installation with ignored scripts
and initialized public executor submodule. Dependencies were not borrowed or
junctioned. The fixture aliases executor-protocol to its own submodule source;
no unrelated dependency build is needed.

- Focused Turbo `test:finance-session`: **79 tests passed**, including eleven new
  intake/file tests. Exported dummy `DATABASE_URL`; **no database coverage**.
- Focused Finance/test/journey ESLint, pure-module strict TypeScript check,
  translation lint in seven locales, navigation gate and source parity
  (**547 desktop / 547 phone**). No full project typecheck/build or admin bundle.
- Owned headless installed-Chrome journey:
  `admin/e2e/finance-mock/implementation/intake-files.mjs`.
- Explicit API/admin ports **6660/6661**. Only Vite starts; its HTTP response and
  `@vite/client` are checked. No API, worker, database or native service starts.
  The owned browser and Vite server close in `finally`.
- The journey enters through the ordinary Finance menu, chooses actual image
  File bytes, saves and searches/reopens the receipt, inspects the shared viewer,
  and verifies disk downloads by SHA-256. Replacement and supporting files have
  different contents. It checks Cancel, no-file/unsupported/subset recovery,
  Ready invalidation, historical source selection, deletion with Harbour surviving,
  team retirement/object-URL cleanup, manual Save-and-leave attachment, new/existing
  transaction evidence, rule validation/save/reopen/cancel, denied clipboard,
  accepted/rejected intake activity and read-only missing-page recovery.
- The clean pushed product revision `f654bb6a71b92209746db023328e6a46beee52c2`
  passed **62 captures and 12 byte-verified disk downloads** at both widths,
  with `dirty: false`, zero runtime errors, Finance API requests or document
  overflow. The expanded journey also covers the credit-note source and cold
  missing-original bookmark, including the distinct original-purchase return.
  Its final clean revision and capture count are recorded in the evidence
  manifest and final handoff. Exploratory failure files are not final acceptance
  receipts; a stale harness expectation was corrected to the purchase's actual
  Needs review status rather than forcing it Ready.

Final expanded acceptance ran at clean pushed revision
`bf5498e6c22b503c2ccc2d02c78363e307bbe776`: **66 After captures**, **32 Before
captures** from the immutable base, and **12 byte-verified downloads** across
1280/390 pixels. Both manifests record `dirty: false`. All 32 Before images
have matching After pairs; 34 After images describe newly reachable selected-file
or recovery states without a prior equivalent. Runtime errors and Finance API
requests were zero. Final screenshot inspection included the phone file picker,
replacement error, receipt source, evidence draft, missing page, and desktop/phone
credit-note and cold-link recovery. The owned browser/server stopped; neither
6660 nor 6661 had a listener at the final checkpoint. This report-only update
does not change the exercised product or journey.

Evidence root, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\implementation\intake-files`.
`before/results.json` records the exact base loaded read-only through Git/Vite;
no checkout switch, copied tree or temporary source restore is used.
`after/results.json` records the exercised revision, dirty flag, screenshots
and downloaded-file hashes. Downloads remain under `after/downloads`.
`pairs.json` pairs matching page/state/theme/viewport captures and explicitly
identifies new reachable selected-file/recovery states with no prior equivalent.
Only manifest-listed images are final screenshot candidates; unchanged navigation,
copy fallback, deleted and team-retirement screens are asserted without screenshots.

## Remaining scope and limits

This is local receipt intake/source acceptance. Mailbox connections, live email
delivery, parsing/OCR, arbitrary encrypted-PDF detection/unlocking, backend
storage and persistence across reload are not implemented. The supported picker
is explicitly PDF/JPEG/PNG, up to 25 MiB each; HEIC is not offered. Header/type
validation is not full document validation. Missing authored originals remain
missing and recoverable; no substitute original is generated.

Ledger draft Save/Cancel integration and financial movement lifecycle remain the
ledger owner's work. Business and report aggregation, other agent/export files,
layout-only backlog, real permissions/SSO, providers, native export/install and
the separate Czech/UK accountant review are unclaimed. No tax rules or accounting
readiness are inferred from fixture success. The coordinator owns delivery.md,
shared guide updates, final integration and PR screenshot embedding.
