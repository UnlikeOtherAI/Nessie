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
- Access: Preferences → Agent access. Save and Back have distinct checkpoints.

No new menu, report catalog, screen catalog, Help rail, assistant, overlay,
router or original-file store was added. The compact-task, shared-control,
Finance-chrome and other domain branches retain their ownership.

## Exact shared-file integration seams

All paths below are relative to `admin/`; preserve these hunks when integrating
the sibling branches. New `agent-*` modules, `receipt-category.ts`, the new unit
file and the three `agent-exports*.mjs` runners are owned by this tranche.

| Shared path | Owned hunk |
| --- | --- |
| `src/components/features/finance/finance-records.ts` | Import/init/type member for `agents: AgentRecords`. |
| `finance-transition.ts` in the same directory | Pre-command local gate; replace legacy message-copy branch with the final agent reducer; compose agent destination after existing domain resolvers. |
| `finance-search.ts` | Dispatch `agentFieldChange` before settings/generic fields. |
| `finance-record-presentation.ts` | Compose the agent projection after existing source/intake projection. |
| `FinanceMockScreen.tsx` | Shared export-file handler before ordinary commands, agent field values, actor selector; existing viewer/saver/route owner retained. |
| `MockFields.tsx` | Optional translated option labels with stable literal option values. |
| `MockNodes.tsx` | Optional translated table column labels and KeyValueList fact labels. |
| `receipt-collections.ts` | Human category bulk action calls `commitReceiptCategory`; selection/filter contracts remain in their existing module. |
| `receipt-model.ts` | Named `ReceiptDelivery`, source/connection/actor/local-only metadata and retained preceding delivery snapshots. |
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

## Finding disposition and remaining acceptance

Product code and 162 focused unit cases pass at the current implementation
checkpoint. Strict pure model/transition/projection/test typechecking, focused
ESLint, seven-language translation lint, 547+547 source parity and navigation
classification plus seven navigation tests pass. The dummy `DATABASE_URL` was
exported; the Finance gate is unit-only and has no database coverage.

Browser acceptance and exact product revision/evidence are being completed.
No C20 item is called browser-verified by this checkpoint paragraph. The final
handoff below will record the actual revision, flow outcomes and evidence.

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
| C20-009 | Actor-specific drafts/results/access/files, picker Cancel, blank-message rejection and explicit chart/credit/page context handoffs. | Finite authored tasks; no natural-language intent router. |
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

Heavy jobs acquire `Local\NessieFinanceVerification` with progress at intervals
of at most 60 seconds and release it in `finally`. Maxis initially had about
14.5 GiB free. Port 6679 had no listener, but Fetch rejected it as a bad port;
checked-free permitted port 6681 is used instead. Every server start checks HTTP
health and `@vite/client`, and the runner closes its own browser/server in
`finally`. No other service is killed. No ChatterBox tools were exposed or used.

## Self-review and remaining integration

Security/architecture: one receipt, cash, report and business authority; immutable
reviewed snapshots separated from editor drafts; selected-team/epoch fences on
asynchronous bytes; escaped React text/attachment preview; formula-safe CSV;
no financial network call, copied identity, interpreted message intent or
duplicate original-byte store.

Brief/UI: retain existing routes and shared navigation/Help/assistant/WebMCP/
AttachmentViewer primitives. New Nessie controls, errors and help have all
seven locales. Code files remain below 500 lines. No removed banners, resets,
catalogs or reviewer-only state selectors are restored. No subdelegation,
checkout creation, PR, merge or watch is performed.

Root still owns all other scopes, unified integration/required CI, final
changed-state screenshot pairing/upload, the new source comparison and
Czech/UK accountant review after fixes, and the single final PR. This tranche
does not establish live SSO, native, provider or statutory readiness.
