# Finance page finishing 20 — agents and scenarios

This tranche moves six bounded agent tasks into the existing Dialog owner and
finishes picker actor identities and numeric alignment in generated receipt/report previews. It uses the shared Row,
IdentityTile and DataTable renderers. Actor grants, request snapshots, CSV/JSON
bytes, approvals, reducers and navigation remain owned by the integrated code.

## Ownership and source

- Checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-2fa4b530`.
- Branch: `t3/finance-agents-scenarios-finishing`.
- Required and actual starting revision: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Host: Windows Maxis. No subagents, other checkout writes, PR, merge or watch.
- Assignment: group `20`, all 27 IDs from `layout/assignments.json`. The 52
  catalog/review pages are outside this assignment.
- Read AGENTS, README, UI-design, fetched Unslop, navigation/overlays/native-shell,
  design-system, Finance/testing/focused gates, original L20 and code-round-2
  reports, and agent/compact/shared integration handoffs. Historical review
  findings are inputs rather than current acceptance evidence.

The current composition was compared with ordinary Nessie RowList/Row,
KeyValueList, DataTable, FormField/FormControls/FormActions, PageBody/PageFooter,
ScreenHeader and Dialog. Existing repairs are retained. No authored inventory,
raw generated JSON, customer prose or unrelated routes are rewritten.

## Current dispositions

All rows refer to the current owning projection and shared renderer, rather than
the earlier screenshots. Rendered inspection and final revision are recorded in
the verification section when complete.

| Assigned page | Disposition and concrete composition | Home and ordinary doorway |
| --- | --- | --- |
| `agent_access` | Existing shared labelled Checkbox permissions and FormActions; actor header, settings page retained. | Preferences → Agent access. |
| `agent_capabilities` | Existing five shared Row records retain descriptions and disclosures; no artificial pager. | CFO conversation → What can you do here? |
| `agent_chart` | Changed: compact Dialog retains current analysis definition and Preview/change actions. | Reports → Analysis → Ask agent to build a chart. |
| `agent_credit` | Changed: compact Dialog retains credit reason/amount/payment context and substantive review doorway. | Invoice → Credit note → Ask agent to prepare the credit. |
| `agent_denied` | Existing recovery explains access refusal before Choose access/return; no financial action on dismissal. | A restricted agent action. |
| `agent_export` | Changed: compact Dialog uses translated shared scope/format/column Select controls, validation and distinct Cancel/Create. | Reports or CFO conversation → Request a file. |
| `agent_export_done` | Existing named file facts and file/source/conversation actions refer to a retained file. | Successful Create file. |
| `agent_export_failed` | Existing retained request recovery uses the same request/file identity. | Failed retained file request. |
| `agent_export_running` | Existing destination resolves the same retained ready/failed file; no added spinner or state selector. | Create file continuation; source route remains accounted for. |
| `agent_file` | Changed: explicit numeric-column metadata for full receipt and full report previews. Shared stacked phone table retains record boundaries; reference-only columns stay textual. | File result → Preview file. |
| `agent_file_downloaded` | Existing named facts, local download status, retry/view/result actions retain bytes and request. No fabricated provider delivery. | Preview → Download file. |
| `agent_personal` | Existing named actor/context and shared message composer, request/agent actions; substantive conversation stays a page. | Picker → Personal assistant. |
| `agent_picker` | Changed: compact Dialog; each existing Row receives its own shared IdentityTile, CFO or PA, without changing children/callbacks. | CFO/PA conversation → Change agent. |
| `agent_received` | Existing KeyValueList pairs actor, request ID, context and exact whitespace-preserved message; one global assistant. | Record request from the owning conversation. |
| `agent_reminder` | Existing invoice facts, subject, suggested body, replacement textarea and distinct Cancel/approval; stays a page. | Overdue invoice → Ask agent to draft a reminder. |
| `agent_report_request` | Existing report snapshot summary and shared multiline request; source/report/file doorways retained. | Income and spending → Ask agent about this report. |
| `agent_request` | Existing compact actor/context facts, shared textarea and wrapped actions; stays a conversation page. | Agent access → Open conversation; report/chart and other contextual actions. |
| `agent_result` | Existing stacked decision rows and per-record outcomes/doorways use the reviewed receipt snapshot. | Receipt proposal → Apply reviewed categories. |
| `agent_review` | Existing shared stacked Receipt/Current/Proposed table; Keep distinct from Apply; no artificial pager. | Selected receipts → Ask agent about these. |
| `agent_review_queue` | Existing same projection renders explicit current document proposal rows and reviewed action. | Needs review queue → Ask agent. |
| `agent_send` | Existing named message/invoice facts and shared multiline body, distinct Cancel/Record approval. | Issued invoice → Ask agent to send. |
| `agent_sent` | Existing recorded approved body/readback and invoice return; no second delivery authority. | Message review → Record approval. |
| `agent_tags` | Changed: compact Dialog retains shared stacked target table, right-aligned amounts, Keep/Apply. | Tags → Ask agent to organise tags. |
| `agent_xero` | Changed: compact Dialog retains reviewed source facts and explicit local request/Keep; provider access is unchanged. | Receipt → Prepare draft bill. |
| `xero_delivery_failed` | Existing failure explanation precedes primary connection-review remedy and secondary source/Keep actions. | Retained rejected draft request. |
| `xero_delivery_uncertain` | Existing uncertain-request explanation and Check request retain request/source references. | Retained uncertain draft request. |
| `xero_draft_reconnect` | Existing retained source/connection facts and return-to-review; no new connection or provider operation. | Failed request → Review connection. |

## Historical finding closure and overlaps

| Finding | Current status |
| --- | --- |
| L20-001 | Existing receipt approvals, export previews and tag targets use shared tables/stacked decision rows. Review queue uses the same receipt-review projection. Preserve these repairs. |
| L20-002 | Existing agentFacts produces KeyValueList for message/send/context/request facts; exact message whitespace remains. |
| L20-003 | Existing shared fields, RowList/Row, FormActions and semantic action tones apply throughout the group. No private primitive added. |
| L20-004 | This tranche converts all six compact tasks through finance-task-routes. At the required base they were explicitly classified as pages; the earlier 87-task integration did not include them. Substantive conversations/reviews/message editors remain pages. |
| L20-005 | Existing Xero projection places explanation before recovery action and preserves retained source/request context. |
| L20-006 | Header identity already repaired; this tranche completes the two picker rows with shared IdentityTile. |
| L20-007 | Tag table already aligned; this tranche repairs projected export tables that overrode authored numeric metadata. Dynamic reference-only/report/receipt columns are distinguished explicitly. |
| L20-008 | Existing financePresentation removes the separator with the exact removed reviewer section; replaced agent bodies also contain no trailing marker. |

C20 functional findings remain owned by the integrated agent/export implementation
and coordinator recovery replay. This tranche changes presentation only and
does not reopen financial authority, reducer ordering or provider work. Source
and rendered coverage do not assert live SSO, email, Xero, inference, native or
database readiness.

## Verification and evidence

Evidence root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/20-agents-scenarios`.
The local-only runner and mutex wrapper are
`admin/e2e/finance-mock/page-finishing/20/run.mjs` and `verify.ps1`.
Before mode serves all Finance TS/TSX modules from the exact required Git base,
records each loaded module's SHA-256, and refuses a product diff outside that
complete override, including Finance catalogs, translations and route/page inputs.
The manifest separately lists changed paths not loaded in this bounded journey;
it never claims all changed modules executed merely because they were covered
by the immutable loader.
After mode records revision/tree/status. Both use this checkout's own frozen
dependencies and the existing source-alias Vite fixture, port 6831, no API.
The wrapper acquires `Local\NessieFinanceVerification` in bounded 50-second
waits, reports host load, and releases in finally; the runner health-checks HTTP
and `@vite/client` and closes its browser/server in finally.

Verification is pending. No final rendered approval is claimed yet.

## Integration hunks

Pending final diff audit and pushed commit list.
