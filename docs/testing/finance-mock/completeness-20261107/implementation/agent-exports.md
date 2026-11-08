# Finance agent requests, approvals and exports

This tranche implements C20-001–010 and the original 04-001 report/conversation
dependency. It uses retained browser-local requests and the canonical receipt,
invoice and report authorities. It adds no financial API, provider operation,
real inference, mailbox, identity store or native build.

## Ownership and source

- Prepared writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-4824f7d2`.
- Branch: `t3/finance-completeness-agent-exports`.
- Confirmed clean base/HEAD before edits:
  `c5fc2af6b179c8a5b9fb133a84190bf7686bae1f`.
- Final product and browser-tested revision:
  `36d770b3e37c580811df54cc066a31fdba7ed03f`, tree
  `c744c88ffc14357403cebc6eecfd11b6b0c593fc`; clean during acceptance.
  The subsequent handoff commit changes this report only.
- Maxis / Windows; Node 24.19.0, pnpm 10.22.0; own frozen dependency
  installation and initialized executor at
  `18f9051fbad098de9f39a99696b58ff88c334729`.
- Read the requested project, UI/Unslop, navigation/overlay/native-shell,
  testing, Finance, foundation/report integration and historical 04/C20/L20
  reports. Historical audits, probes and root-owned `delivery.md` are unchanged.
- Applicable export/selection/idempotency contracts were checked read-only in
  RIO at `8ab43b823902270d9e891396360b607b0309c3e1` and EZ at
  `ec335702d633074e8963a9a7e81123c910d73992`. Neither reference was executed.

## Public interfaces and ownership

`FinanceRecords.agents` is initialized by `initialAgentRecords`. The new
`agent-model.ts` owns actor-specific local conversations and saved access
choices, immutable submitted requests, receipt-review checkpoints and generated
export records. These choices govern only the finite authored local controls;
they cannot grant account, team, server or provider permissions.

`agentFieldChange` / `agentFieldValues`, `gateAgentCommand`, `reduceAgentRecord`
and `agentDestination` join the existing field/command/destination path.
Control IDs select a closed authored operation. Message text is stored exactly,
including whitespace and non-English text, and never interpreted by substring,
keyword or phrase matching. Empty Send stays in its editor; picker cancellation
keeps its opener/actor/draft. Changing actor deliberately transfers the request
context without borrowing that actor's access or file result.

`selectFinanceReportSnapshot(session, query?)` remains the report authority.
Questions, retained requests and exports consume its actual source IDs and
revisions, original minor units/currencies, exact dated conversion provenance,
exclusions, completeness, category allocations, balances and activity. No
second cash calculation or raw-`records.movements` cash dataset is introduced.
`ReportRecords` continues to own saved immutable analyses and `reportSource`
continues through the existing route/Back contract.

`selectedReceiptIds` remains the selection authority and
`beginAgentReceiptReview` snapshots those IDs and committed revisions. The
current-queue doorway uses typed current receipt statuses, including the
kept-separate email decision. `commitReceiptCategory` is the single committed
category writer reused by human bulk review and agent approval. It does not
mark Ready, mutate cash, overwrite a draft, or edit a deleted/duplicate/stale
receipt. The finite Eurotrain suggestion explicitly requires individual review.
Completed approval is idempotent and retains per-record outcomes.

`BusinessRecords.deliveries` remains the reviewed-message store. The approval
reducer moved from `invoice-lifecycle.ts` to `agent-message.ts`; it keeps the
exact effective body, subject, recipient, actor and immutable invoice variant.
An empty optional reminder replacement uses the displayed suggestion. Cancel
discards only that message draft. Reopening a completed approval shows the
retained decision, with one history entry and no external-send claim.

`ReceiptRecord.delivery` remains the local Xero request/readback store. It now
retains the reviewed receipt ID/revision, values, original-source reference,
connection reference and actor. Failed/uncertain/review/check transitions keep
that request. A changed source requires explicit review; a later reviewed
version retains the preceding delivery in `deliveryHistory`. No original bytes
are invented or copied into a second receipt store, and no Xero call or cash
entry is made.

`captureFinanceExport`, `selectedFinanceExport`, `financeExportText` and
`buildFinanceExport` own the generated-file lifecycle. CSV and JSON have genuine
matching bytes/MIME/extensions. XLSX/PDF have a recoverable unavailable-format
state; no CSV is renamed to either. Receipt exports use the actual selected or
filtered IDs and saved fields, with original currencies. Report exports keep
the full immutable report snapshot; full CSV includes query/totals, original
sources, allocations/conversions, exclusions, balances and activity. The
reference-only choice is consumed explicitly. CSV quotes delimiters/newlines
and neutralizes formula-capable text while retaining typed numeric amounts.
Reopening a file retains its identity and contents. Request another file takes
its origin/report/receipt scope from the current actor's task, so a later receipt
file cannot inherit an earlier report question merely because that file existed.

`handleFinanceExportFile` uses the existing `AttachmentViewer` and
`saveDownloadBlob`, with the captured team-content context and request epoch.
It keeps one generated Blob per file, prevents overlapping replay, retains
download failure/retry, and refuses late context changes. A late completion
cannot select an older file or change another actor's result. The existing
viewer owns local URL creation/revocation and selected-team retirement closes
the viewer and discards these tab-local requests, approvals and bytes.

## Homes and ordinary doorways

- Report question: Finance → Reports → Income and spending → Ask agent about
  this report. Its sources return through the same report question owner.
- Local task/file result: the existing CFO conversation, reached from the
  report or receipt action. Request a file reopens its retained result;
  Request another file opens the existing format/scope task. A current report's
  file doorway captures that report's query, rather than reusing stale literals.
- Category proposal: Receipts → Select receipts → Ask agent about the checked
  records, or Overview → Needs review → Ask agent to review current queue.
- Message approval: issued invoice → Ask agent to send invoice; overdue
  invoice → Ask agent for a reminder. Results return to their invoice.
- Xero request: Ready receipt → Ask agent to prepare a Xero draft bill. Saved
  local tool/attachment choices gate its review and replay.
- Access: Preferences → Agent access. The current CFO/Personal assistant owns
  the title, draft, saved choices and Open conversation return. Save and Back
  have distinct checkpoints. Saved read denial also gates completed reminders.

No new menu, report catalog, screen catalog, Help rail, assistant, overlay,
router or original-file store was added. The compact-task, shared-control,
Finance-chrome and other domain branches retain their ownership.

## Exact shared-file integration seams

Paths beginning `src/` or `test/` below are relative to `admin/`; unprefixed
Finance filenames are in `admin/src/components/features/finance/`. `docs/`
paths are repository-relative. Preserve these hunks when integrating siblings.
New `agent-*` modules, `receipt-category.ts`, the new unit file and the three
`agent-exports*.mjs` runners are owned by this tranche.

| Shared path | Owned hunk |
| --- | --- |
| `src/components/features/finance/finance-records.ts` | Import/init/type member for `agents: AgentRecords`. |
| `finance-transition.ts` in the same directory | Pre-command local gate; replace legacy message-copy branch with the final agent reducer; compose agent destination after existing domain resolvers. |
| `finance-search.ts` | Dispatch `agentFieldChange` before settings/generic fields. |
| `finance-record-presentation.ts` | Compose the agent projection after existing source/intake projection. |
| `FinanceMockScreen.tsx` | Shared export-file handler before ordinary commands, agent field values and actor selector; per-screen/epoch abort lifetime prevents late download navigation; translated title values support the actor-owned access title. Existing viewer/saver/route owner retained. |
| `MockFields.tsx` | Optional translated option labels with stable literal option values. |
| `MockNodes.tsx` | Optional translated table/fact labels, preserved message whitespace, `wrapLabel` button sizing and `wrapActions` on owned task action rows. Other Finance nodes keep their existing layout. |
| `src/components/shared/FormActions.tsx` | Optional `wrap=false` prop. Only opted-in task views use the wrapping inner action lane and minimum-width reset; existing callers retain their default behavior. |
| `receipt-collections.ts` | Human category bulk action calls `commitReceiptCategory`; valid Ask agent clears the earlier empty-selection error. Selection/filter contracts remain in their existing module. |
| `receipt-model.ts` | Named `ReceiptDelivery`, source/connection/actor/local-only metadata, a request-scoped `connectionReviewed` checkpoint and retained preceding delivery snapshots. |
| `receipt-delivery.ts` | Remove duplicate Xero action handling; keep existing receipt/movement handoffs. |
| `receipt-projection.ts` | Local-only Xero readback uses translated local reviewed status. |
| `business-model.ts` | Optional local-only/actor/immutable-invoice fields on the existing `Delivery`. |
| `invoice-lifecycle.ts` | Remove reviewed-message handling now owned by the agent message reducer; preserve all credit/cancel behavior. |
| `business-projection.ts` | Local-only message readback shows a translated approval status rather than claiming external sending. |
| `report-record.ts` | Remove the superseded fixed report-send/context branch; report/query ownership stays here. |
| `src/i18n/locales/{en-GB,en-US,cs,de,fr,it,es}/finance.json` | Only the new `agentTasks` namespace. |
| `test/finance-session-business.test.ts` | Expect one local approval history entry instead of a false sent entry. |
| `test/finance-session-receipts.test.ts` | Existing delivery test explicitly saves the connected-tool choice before approval. |
| `docs/testing/finance-mock.md`, `docs/testing/focused-gates.md` | Narrow contract/runner signposts. |

## Finding disposition

All rows below are implemented and verified within the authorized finite local
scope. Their external/durable boundaries remain explicit; this is not a claim
that a provider or live agent operation is complete.

| Prior ID | Implemented local behavior | Boundary retained |
| --- | --- | --- |
| C20-001 | Ordinary supported Create finishes with one retained file/result; running/retry/reopen resolve the same request. | No durable/background export service. |
| C20-002 | Typed scope/format/column choices, actual selected receipt IDs, current saved values and immutable report provenance reach preview/bytes. | CSV/JSON only; XLSX/PDF explicitly unavailable. |
| C20-003 | Shared viewer and byte saver, honest download-action result, failure/retry and team retirement. | No installed-shell/device-save claim. |
| C20-004 | Actor-scoped saved local read/edit/attachment/file/tool choices gate the finite controls and replay; Back discards a choice draft. | No authentication or entitlement authority. |
| C20-005 | Empty selection is refused; proposal/export use the exact selected receipt selector. | Broader list/filter/bulk control work belongs to its sibling. |
| C20-006 | Canonical category mutation, committed revision/draft/deletion checks, per-record result and idempotent completion. | Eurotrain requires individual review; Ready remains independent. |
| C20-007 | Exact reviewed body/subject/recipient/invoice snapshot and one retained local approval/history entry; deliberate Cancel. | No real message or PDF is sent/generated. |
| C20-008 | Report question, retained context and file use the canonical snapshot and declared source identity. | No real model analysis or statutory report. |
| C20-009 | Actor-specific drafts/results/access/files, picker Cancel, blank-message rejection, current-task ownership for another file, and explicit chart/credit/page context handoffs. | Finite authored tasks; no natural-language intent router. |
| C20-010 | Canonical receipt-owned local Xero request, source/connection/actor snapshot, same-request recovery and re-review on change. | No provider authentication, posting or reconciliation claim. |
| Original 04-001 | Typed report question has an ordinary local request/result/return path. | No live LLM response. |

## Verification environment and evidence

Evidence root, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\agent-exports`.
The runner uses this worktree's sources and dependencies, headless installed
Chrome, Nessie theme, en-GB, 1280×900 and 390×900, and the real shell entry.
The base adapter reads exact base blobs with `git show`, without another checkout
or any old-root/benchmark-cache mutation. Legacy ready/file states unreachable
from ordinary Create are separately labelled focused base states, never claimed
as successful ordinary requests.

- Exact base: `c5fc2af6b179c8a5b9fb133a84190bf7686bae1f`, tree
  `376be19f9d36955630eed42e1b157372e87124ef`; **58 captured states**.
- Final: `36d770b3e37c580811df54cc066a31fdba7ed03f`, tree
  `c744c88ffc14357403cebc6eecfd11b6b0c593fc`; **84 captured states and
  10 saved downloads**, at both widths. Both runs used clean source.
- `before/receipt.json` and `after/receipt.json` record each state, screenshot
  path/hash, exact revision/tree, runtime errors and Finance requests. Every
  final recorded error/request list is empty. Download hashes were recomputed
  from the saved files after replay and match the receipt.
- `shared-hunks.patch` contains the exact zero-context diff of every modified
  shared file against the prepared base; `shared-hunks.json` records its source
  revision, paths and hash. New owned files are represented by the branch.
- `pairs.json` maps matching base/final states and distinguishes new
  validation/recovery states from verification-only captures. Lower-page
  screenshots accompany scrolling states. Root still selects and embeds the
  changed-state pairs in the unified PR; no screenshots are tracked. It has
  **54 exact-name/viewport pairs** and 30 additional final verification/output/
  validation captures. A missing matching base capture is recorded explicitly;
  root must qualify or complete those pairings for the unified PR.

The real-shell entry starts on Clients and uses its Finance navigation at
1280 and 390. The browser journeys exercised:

1. Reports dated 1–4 November → income report → blank-question validation →
   exact Czech request retention → source list and return with declared
   `reportSource`. Default totals are income 95000/spending 114800 minor GBP,
   incomplete with the missing EUR rate retained as an exclusion.
2. Current report → unsupported XLSX → recoverable error → CSV → Cancel without
   a file → Create → retained ready result → preview → shared AttachmentViewer.
   An injected browser URL-creation refusal produces download failure; retry
   keeps the same file identity/Blob. Actual saved CSV contains `oak014`,
   `power-original`, original amounts, query, totals and exclusions. A separate
   reference profile has exactly its represented `sourceId` column.
3. Existing rate editor → save EUR/GBP 0.90 for 2 November → report question,
   retained request and full JSON. All agree on spending **117410** minor GBP,
   completeness true, and EUR source `eur-cloud` original **-2900** minor EUR,
   converted **-2610** minor GBP with the exact date, rate and source. Saved
   JSON is structurally equal to the reviewed report snapshot. The base
   corrected-rate question still displays stale literals, recorded beside
   the corrected final state.
4. Save OfficeLab as Travel → select OfficeLab + Eurotrain, excluding Harbour →
   Keep → selection/category unchanged → Apply → OfficeLab committed as Office
   supplies and read back through its receipt editor; Eurotrain remains an
   explicit individual-review conflict and neither receipt is marked Ready.
   Empty selection is refused. A later Eurotrain-only JSON/CSV contains that
   exact selected receipt and EUR 49.00; it contains no original file bytes or
   unrelated report question.
5. CFO → PA with the exact typed draft → picker Cancel keeps PA/draft → empty
   Record request refuses replay → exact PA request readback → PA access
   title/save/Open conversation → CFO choices remain separate. CFO file denial,
   Back without saving, access recovery and retained-result reopening work.
   Current saved chart definition and partial GBP 125 credit/reason/paid amount
   reach the reviewed context, with no credit posting.
6. Issue INV-015 → message edit → Cancel leaves no approval → edit again with
   multiline script-looking text → one local approval → escaped exact readback
   and immutable invoice → reopen without a duplicate. INV-013 reminder retains
   its edited subject/body; read denial hides it, then restored read access
   returns the same approval. No email, attachment PDF or mailbox action occurs.
7. Ready OfficeLab → Xero review → Keep leaves no delivery → record reviewed
   request → canonical receipt readback → check existing outcome keeps its ID.
   Failed/uncertain local outcomes are **fixture-prepared finite descriptors**,
   then exercised through declared screens and rendered recovery controls.
   The failed path records a scoped connection review before checking the same
   request; no provider rejection, sign-in or reconnection was performed.
8. The shell's real `retireTeamContent` lifecycle closes the shared viewer and
   clears tab-local requests, generated bytes, message approvals and Xero
   requests. Fixture auth has no live switchable teams; this proves that
   lifecycle, not a live SSO/team entitlement transition.

Downloaded bytes are identical between desktop and phone for each profile:

| File profile | Bytes | SHA-256 |
| --- | ---: | --- |
| Full report CSV, missing rate | 9420 | `e273d7848b98a72183b5768b1a863678664159ab558bfc3df1ff177822000bac` |
| Report reference CSV | 235 | `c45386d14d05f5441d0caf01c953ca2b7298027c70bf174e7a0e214723a83014` |
| Converted full report JSON | 16549 | `3d320c2793e7f4278f1c584e2f059c91186b46fef107e72b024ee361e61dd939` |
| Selected Eurotrain JSON | 690 | `3e5530d616ea14aef8df7c2e5adc59bb204fce00677681db7decb9c22836d2f8` |
| Selected receipt reference CSV | 43 | `8714dacf4b427b3364e74115c989534a84dd33d62102f05b69a9b0cccb8818b5` |

Focused verification passed on Maxis:

- A dummy `DATABASE_URL` was exported for
  `pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1`:
  **168 passed, zero failed/skipped**. This is unit-only with **no database
  coverage**. The owned file also covers CSV formula injection, stale/deleted/
  drafted receipt conflicts, detached snapshots, cross-actor approval refusal
  and retained file identity. The URL used unreachable local port 1.
- ESLint on every changed admin TypeScript/TSX file; strict `tsc --noEmit`
  model/transition/projection/test dependency graph rooted at `agent-record.ts`,
  `agent-presentation.ts` and `finance-session-agent-exports.test.ts`.
- `pnpm lint:translations` for all seven locales;
  `pnpm lint:finance-mock-source` (547 desktop + 547 phone routes);
  `pnpm lint:navigation-surfaces` (204 paths, 148 rows, seven tests).
- Both source-only headless browser runs above, downloaded byte inspection,
  screenshot inspection of main, invalid and recovery states, and
  `git diff --check`. No document-width overflow occurred. Phone buttons wrap
  inside the shared action lane; wide receipt tables retain their shared
  horizontal table behavior.

The complete admin compiler/build, database, full repository suite, native,
live SSO and provider tests were not run. Source Vite compiled the exercised
React paths; this is not a claim of a full admin typecheck. No financial API,
runtime server, SMTP, real model, OCR or external financial service was used.

Heavy jobs acquire `Local\NessieFinanceVerification` with progress at intervals
of at most 60 seconds and release it in `finally`. Maxis initially had about
14.5 GiB free. Port 6679 had no listener, but Fetch rejected it as a bad port;
checked-free permitted port 6681 is used instead. Every server start checks HTTP
health and `@vite/client`, and the runner closes its own browser/server in
`finally`. No other service is killed. No ChatterBox tools were exposed or used.

Every implementation commit was pushed immediately, in order:

```text
c85aec11862285928194debf08ba292092b09aa2
a82ace517041b5ffe6e730c6352d87475170662e
858d241fc8e3985a95e2e64a51905d27bff57473
9d43449359b075258d1ecdb1baeebd987d27c19e
e0271088451ab309a9104f4b79a7c06589368fce
9ff80add1018b56122f7eea507794b3f06aaad59
6bab092e9ef1a30a3d14db11697af3cc7c2b1ca3
2d48d80a384684cfb55ae33794012421d01ad763
13b8e3e7d8553e4abb250e618f88b882f005e4e6
a441c7075f49840e0066186935f72630e2442c98
78162538e4b488f456a9d8a5f057956de34f473e
a23e391ae08a6609c7b60703cb5e46f6ba20c1a8
97896b91309281c4fea3f7d5b9d05f920759b592
36d770b3e37c580811df54cc066a31fdba7ed03f
```

## Self-review and remaining integration

Security/architecture: one receipt, cash, report and business authority; immutable
reviewed snapshots separated from editor drafts; selected-team/epoch fences on
asynchronous bytes; escaped React text/attachment preview; formula-safe CSV;
no financial network call, copied identity, interpreted message intent or
duplicate original-byte store. A different actor cannot approve an existing
message review, and completed reminders honor the saved local read choice.

Brief/UI: retain existing routes and shared navigation/Help/assistant/WebMCP/
AttachmentViewer primitives. New Nessie controls, errors and help have all
seven locales. Code files remain below 500 lines. No removed banners, resets,
catalogs or reviewer-only state selectors are restored. No subdelegation,
checkout creation, PR, merge or watch is performed.

Root still owns all other scopes, unified integration/required CI, final
changed-state screenshot pairing/upload, the new source comparison and
Czech/UK accountant review after fixes, and the single final PR. This tranche
does not establish live SSO, native, provider or statutory readiness.
