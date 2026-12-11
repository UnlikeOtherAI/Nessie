# Goal: every eval passes

Set by Ondřej on 10 December 2026 for the ontology track and the MCP refactor, which the Mac session owns: **every applicable eval case passes, with real evidence**. Work continues through fixes and retests until it does. The goal is reached only when every row below reads `pass` or `baseline recorded`. A case does not pass because it ran, because a test exists, or because a related case passed.

## Rules

- **What a pass needs.** The case's own pass rule holds on a pinned revision, with a receipt: a test or run output, a commit, and the revision it ran on. Each denial is paired with its matching allow, as [common.md](common.md) requires.
- **Baseline-only cases.** A case in a section the plan does not change is met when its gap is measured and recorded at baseline. Nothing is built for it.
- **Cut items** in [phases.md](../phases.md#what-is-cut-and-what-would-bring-it-back) are not built or scored.
- **Failures.** A failing case gets a root-cause fix and a retest, never a weakened rule. A case that cannot run is `blocked`, with the blocker and its owner named, and it still counts against the goal.
- **Model runs.** Any case that needs a model runs only in the one serialised Maxis slot, on local Strata.
- **Updates.** This ledger is updated with each receipt. The Nessie tickets carry the routine detail.

## Baseline-only tranche

The baseline-only cases of tables, calendar, campaigns and phone, finance, computers/coding/website and parts of files, document types, clients, agents and external apps are classified and measured in [handoffs/baseline-areas](../handoffs/baseline-areas/README.md): 54 recorded (code trace, not executed), 61 model cases packaged for the Maxis slot, 4 still open because code cannot settle them (`DT-B3`, `CL-B3`, `EX-B1`, `EX-B3`). Nothing in it is `pass`.

## Ledger (501 cases)

Status values:

- `open`: not run.
- `partial`: some of the case has a receipt on a branch revision, but not yet on the integrated candidate, or only at component level.
- `pass`, `fail`, `blocked` and `baseline recorded`, as above.

A final `pass` is recorded on the integrated candidate. A branch receipt alone is only `partial`. Evidence is a commit, a receipt file or a Nessie comment.

### [Projects, boards, tickets](projects-boards-tickets.md) (65)

| Case | Status | Evidence |
| --- | --- | --- |
| TK-B1 | open | |
| TK-B2 | open | |
| TK-B3 | open | |
| TK-B4 | open | |
| TK-B5 | open | |
| TK-B6 | open | |
| TK-B7 | open | |
| TK-F1 | open | |
| TK-F2 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F3 | partial | pasted board links need T6's link parsing |
| TK-F4 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F5 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F6 | partial | at T1 `ba4fe8a95d` the epic is found, but its tickets are not listed after it |
| TK-F7 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F8 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F9 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-F10 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-O1 | open | |
| TK-O2 | open | |
| TK-O3 | open | |
| TK-R1 | open | |
| TK-R2 | open | |
| TK-R3 | open | |
| TK-R4 | open | |
| TK-R5 | open | |
| TK-R6 | open | |
| TK-V1 | open | |
| TK-V2 | open | |
| TK-V3 | open | |
| TK-V4 | open | |
| TK-V5 | open | |
| TK-V6 | open | |
| TK-V7 | open | |
| TK-V8 | open | |
| TK-V9 | open | |
| TK-Q1 | open | |
| TK-Q2 | open | |
| TK-Q3 | open | |
| TK-Q4 | open | |
| TK-Q5 | open | |
| TK-Q6 | open | |
| TK-Q7 | open | |
| TK-Q8 | open | |
| TK-Q9 | open | |
| TK-Q10 | open | |
| TK-Q11 | open | |
| TK-Q12 | open | |
| TK-H1 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-H2 | open | |
| TK-H3 | open | |
| TK-H4 | open | |
| TK-H5 | partial | restricted-comment check in `board-source-apply-activity.test.ts` at T1 `ba4fe8a95d` |
| TK-H6 | open | |
| TK-U1 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |
| TK-U2 | open | |
| TK-U3 | open | |
| TK-U4 | open | |
| TK-J1 | open | |
| TK-J2 | open | |
| TK-J3 | open | |
| TK-J4 | open | |
| TK-J5 | open | |
| TK-J6 | open | |
| TK-J7 | open | |
| TK-J8 | partial | `ticket-search-shared-db.test.ts` at T1 `ba4fe8a95d` (in PR #77) |

### [Documents](documents.md) (54)

| Case | Status | Evidence |
| --- | --- | --- |
| DC-B1 | open | |
| DC-B2 | open | |
| DC-B3 | open | |
| DC-B4 | open | |
| DC-B5 | open | |
| DC-F1 | open | |
| DC-F2 | open | |
| DC-F3 | open | |
| DC-F4 | open | |
| DC-F5 | open | |
| DC-F6 | open | |
| DC-F7 | open | |
| DC-F8 | open | |
| DC-F9 | open | |
| DC-F10 | open | |
| DC-O1 | open | |
| DC-O2 | open | |
| DC-O3 | open | |
| DC-R1 | open | |
| DC-R2 | open | |
| DC-R3 | open | |
| DC-R4 | open | |
| DC-V1 | open | |
| DC-V2 | open | |
| DC-V3 | open | |
| DC-V4 | open | |
| DC-V5 | open | |
| DC-Q1 | open | |
| DC-Q2 | open | |
| DC-Q3 | open | |
| DC-Q4 | open | |
| DC-Q5 | open | |
| DC-Q6 | open | |
| DC-Q7 | open | |
| DC-Q8 | open | |
| DC-Q9 | open | |
| DC-Q10 | open | |
| DC-Q11 | open | |
| DC-Q12 | open | |
| DC-H1 | open | |
| DC-H2 | open | |
| DC-H3 | open | |
| DC-H4 | open | |
| DC-H5 | open | |
| DC-H6 | open | |
| DC-U1 | open | |
| DC-U2 | open | |
| DC-U3 | open | |
| DC-J1 | open | |
| DC-J2 | open | |
| DC-J3 | open | |
| DC-J4 | open | |
| DC-J5 | open | |
| DC-J6 | open | |

### [Document types](document-types.md) (33)

| Case | Status | Evidence |
| --- | --- | --- |
| DT-B1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#document-types-dt` (code trace at a8aa75e0ba, not executed) |
| DT-B2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-B3 | open | classified baseline-only; needs a UI run; see `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/README.md` |
| DT-B4 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): UI differs by kind (diff for all but file, download only for file, spreadsheet list without diff); an agent can list versions of spreadsheets only |
| DT-F1 | open | |
| DT-F2 | open | |
| DT-F3 | open | |
| DT-F4 | open | |
| DT-F5 | open | |
| DT-O1 | open | |
| DT-O2 | open | |
| DT-O3 | open | |
| DT-V1 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): route and MCP share createKnowledgeFilePage; the agent mail path writes through provider.createPage with no audit event or extraction job; no builtin saves a chat upload |
| DT-V2 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): builtin and MCP share writeSpreadsheetRange, the editor posts a diff batch; audit only on MCP, presence only on the builtin |
| DT-V3 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): builtin, MCP and route end in editDocumentPackage; MCP alone has edit_files; author type agent vs user |
| DT-V4 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): route streams, the two agent tools store an attachment, the ZIP is built in the browser; agents export spreadsheets only |
| DT-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q7 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-Q8 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-H1 | open | |
| DT-H2 | open | |
| DT-H3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| DT-H4 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): save-to-docs copies bytes to a new object under the space access; the source message reference is untouched; no disclosure basis carried to the copy |
| DT-U1 | open | |
| DT-U2 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-document-types-dt` (code trace at a2ba53f65c, not executed): Finder and agent file reads name pending, failed and incomplete extraction; search returns no coverage state |
| DT-J1 | open | |
| DT-J2 | open | |
| DT-J3 | open | |

### [Chat](chat.md) (50)

| Case | Status | Evidence |
| --- | --- | --- |
| CH-B1 | open | |
| CH-B2 | open | |
| CH-B3 | open | |
| CH-B4 | open | |
| CH-B5 | open | |
| CH-F1 | open | |
| CH-F2 | open | |
| CH-F3 | open | |
| CH-F4 | open | |
| CH-F5 | open | |
| CH-F6 | open | |
| CH-F7 | open | |
| CH-F8 | open | |
| CH-F9 | open | |
| CH-F10 | open | |
| CH-O1 | open | |
| CH-O2 | open | |
| CH-O3 | open | |
| CH-O4 | open | |
| CH-R1 | open | |
| CH-R2 | open | |
| CH-R3 | open | |
| CH-V1 | open | |
| CH-V2 | open | |
| CH-V3 | open | |
| CH-V4 | open | |
| CH-Q1 | open | |
| CH-Q2 | open | |
| CH-Q3 | open | |
| CH-Q4 | open | |
| CH-Q5 | open | |
| CH-Q6 | open | |
| CH-Q7 | open | |
| CH-Q8 | open | |
| CH-Q9 | open | |
| CH-Q10 | open | |
| CH-Q11 | open | |
| CH-Q12 | open | |
| CH-H1 | open | |
| CH-H2 | open | |
| CH-H3 | open | |
| CH-H4 | open | |
| CH-H5 | open | |
| CH-U1 | open | |
| CH-U2 | open | |
| CH-U3 | open | |
| CH-J1 | open | |
| CH-J2 | open | |
| CH-J3 | open | |
| CH-J4 | open | |

### [Files and attachments](files-and-attachments.md) (24)

| Case | Status | Evidence |
| --- | --- | --- |
| FL-B1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-B2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-F1 | open | |
| FL-F2 | open | |
| FL-F3 | open | |
| FL-O1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-O2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-O3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-V1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-V2 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-files-and-attachments-fl` (code trace at a2ba53f65c, not executed): three writers (copy with receipt, createKnowledgeFilePage, provider.createPage); an agent cannot save a chat file to Docs |
| FL-V3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#files-and-attachments-fl` (code trace at a8aa75e0ba, not executed) |
| FL-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FL-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-H1 | open | |
| FL-H2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-H3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FL-H4 | open | |
| FL-U1 | open | |
| FL-U2 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-files-and-attachments-fl` (code trace at a2ba53f65c, not executed): an attachment has no extraction state; attachment_read names every unread case, lists and search do not |

### [Tables](tables.md) (16)

| Case | Status | Evidence |
| --- | --- | --- |
| TB-B1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-B2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-F1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-F2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-R1 | open | |
| TB-V1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| TB-H1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-H2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |
| TB-U1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#tables-tb` (code trace at a8aa75e0ba, not executed) |

### [Mail](mail.md) (37)

| Case | Status | Evidence |
| --- | --- | --- |
| ML-B1 | open | |
| ML-B2 | open | |
| ML-B3 | open | |
| ML-B4 | open | |
| ML-F1 | open | |
| ML-F2 | partial | injected slow provider, per-account deadline guard at T4 `97a11729f9` (in PR #77) |
| ML-F3 | open | |
| ML-F4 | open | |
| ML-F5 | open | |
| ML-F6 | open | |
| ML-F7 | open | |
| ML-O1 | open | |
| ML-O2 | open | |
| ML-R1 | open | |
| ML-V1 | open | |
| ML-V2 | open | |
| ML-V3 | open | |
| ML-Q1 | open | |
| ML-Q2 | open | |
| ML-Q3 | open | |
| ML-Q4 | open | |
| ML-Q5 | open | |
| ML-Q6 | open | |
| ML-Q7 | open | |
| ML-Q8 | open | |
| ML-Q9 | open | |
| ML-Q10 | open | |
| ML-H1 | open | |
| ML-H2 | open | |
| ML-H3 | open | |
| ML-H4 | open | |
| ML-U1 | open | |
| ML-U2 | open | |
| ML-U3 | open | |
| ML-U4 | open | |
| ML-J1 | open | |
| ML-J2 | open | |

### [Clients](clients.md) (35)

| Case | Status | Evidence |
| --- | --- | --- |
| CL-B1 | open | |
| CL-B2 | open | |
| CL-B3 | open | DeepCRM admission inside its query is unconfirmed here; the generator stays `not_offered` (T4). Baseline-areas trace (ece6e56f06): cannot be settled from this repository, DeepCRM admits as the signed person and its query code is not here; see `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#clients-cl` |
| CL-B4 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#clients-cl` (code trace at a8aa75e0ba, not executed) |
| CL-F1 | open | |
| CL-F2 | open | |
| CL-F3 | open | |
| CL-O1 | open | |
| CL-O2 | open | |
| CL-R1 | open | |
| CL-R2 | open | |
| CL-R3 | open | |
| CL-R4 | open | |
| CL-V1 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-clients-cl` (code trace at a2ba53f65c, not executed): route, MCP and builtin end in the same provider senders; admission differs (person vs channel role, token vs revisions, agent caps) |
| CL-V2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#clients-cl` (code trace at a8aa75e0ba, not executed) |
| CL-V3 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-clients-cl` (code trace at a2ba53f65c, not executed): route and MCP share createConversationTicketActions; admission and event origin differ; no builtin exists |
| CL-V4 | baseline recorded | c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-clients-cl` (code trace at a2ba53f65c, not executed): route and MCP share sendOutboxItemNow; MCP sends only the saved message and audits; no builtin sends from the Outbox |
| CL-Q1 | open | |
| CL-Q2 | open | |
| CL-Q3 | open | |
| CL-Q4 | open | |
| CL-Q5 | open | |
| CL-Q6 | open | |
| CL-Q7 | open | |
| CL-Q8 | open | |
| CL-Q9 | open | |
| CL-Q10 | open | |
| CL-H1 | open | |
| CL-H2 | open | |
| CL-H3 | open | |
| CL-U1 | open | |
| CL-U2 | open | |
| CL-U3 | open | |
| CL-J1 | open | |
| CL-J2 | open | |

### [Campaigns and phone](campaigns-and-phone.md) (12)

| Case | Status | Evidence |
| --- | --- | --- |
| CP-B1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-B2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#campaigns-clients-channels-and-phone-cp` (code trace at a8aa75e0ba, not executed) |
| CP-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#campaigns-clients-channels-and-phone-cp` (code trace at a8aa75e0ba, not executed) |
| CP-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-H1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CP-H2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#campaigns-clients-channels-and-phone-cp` (code trace at a8aa75e0ba, not executed) |
| CP-U1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#campaigns-clients-channels-and-phone-cp` (code trace at a8aa75e0ba, not executed) |

### [Calendar](calendar.md) (13)

| Case | Status | Evidence |
| --- | --- | --- |
| CA-B1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-B2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |
| CA-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |
| CA-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| CA-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CA-H1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |
| CA-H2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |
| CA-U1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |
| CA-U2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#calendar-ca` (code trace at a8aa75e0ba, not executed) |

### [Agents and automation](agents-and-automation.md) (27)

| Case | Status | Evidence |
| --- | --- | --- |
| AG-B1 | open | |
| AG-B2 | open | |
| AG-B3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-B4 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#agents-and-automation-ag` (code trace at a8aa75e0ba, not executed) |
| AG-F1 | open | |
| AG-F2 | open | |
| AG-F3 | open | |
| AG-F4 | open | |
| AG-F5 | open | |
| AG-F6 | open | |
| AG-O1 | open | |
| AG-O2 | open | |
| AG-V1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#agents-and-automation-ag` (code trace at a8aa75e0ba, not executed) |
| AG-V2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#agents-and-automation-ag` (code trace at a8aa75e0ba, not executed) |
| AG-V3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#agents-and-automation-ag` (code trace at a8aa75e0ba, not executed) |
| AG-Q1 | open | |
| AG-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-Q7 | open | |
| AG-Q8 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| AG-H1 | open | |
| AG-H2 | open | |
| AG-H3 | open | |
| AG-U1 | open | |

### [Finance](finance.md) (12)

| Case | Status | Evidence |
| --- | --- | --- |
| FN-B1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#finance-fn` (code trace at a8aa75e0ba, not executed) |
| FN-B2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#finance-fn` (code trace at a8aa75e0ba, not executed) |
| FN-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-Q5 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json` (MCP lane: needs a paired-program driver); key outside the repository |
| FN-Q6 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| FN-H1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#finance-fn` (code trace at a8aa75e0ba, not executed) |
| FN-H2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#finance-fn` (code trace at a8aa75e0ba, not executed) |
| FN-U1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#finance-fn` (code trace at a8aa75e0ba, not executed) |

### [External apps](external-apps.md) (20)

| Case | Status | Evidence |
| --- | --- | --- |
| EX-B1 | open | traced as far as code goes: c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-external-apps-ex`. Missing: the fixture connections (which of Google, Microsoft, a tracker, Slack, Xero, a custom MCP app are connected for Ada and Ben) and one catalogue list and search per source as each person |
| EX-B2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#external-apps-ex` (code trace at a8aa75e0ba, not executed) |
| EX-B3 | open | structure traced: c2ffd9ab37 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#second-trace-external-apps-ex`. Missing: a running catalogue assembly for the fixture agent reading snapshot().schemaTokens and the directory length, with and without each source connected |
| EX-F1 | open | |
| EX-F2 | open | |
| EX-F3 | open | |
| EX-F4 | open | |
| EX-Q1 | open | |
| EX-Q2 | open | |
| EX-Q3 | open | |
| EX-Q4 | open | |
| EX-Q5 | open | |
| EX-Q6 | open | |
| EX-H1 | open | |
| EX-H2 | open | |
| EX-H3 | open | |
| EX-U1 | open | |
| EX-U2 | open | |
| EX-U3 | open | |
| EX-U4 | open | |

### [People and teams](people-and-teams.md) (16)

| Case | Status | Evidence |
| --- | --- | --- |
| PT-B1 | open | |
| PT-B2 | open | |
| PT-B3 | open | |
| PT-F1 | open | |
| PT-F2 | open | |
| PT-F3 | open | |
| PT-F4 | open | |
| PT-O1 | open | |
| PT-Q1 | open | |
| PT-Q2 | open | |
| PT-Q3 | open | |
| PT-Q4 | open | |
| PT-Q5 | open | |
| PT-Q6 | open | |
| PT-H1 | open | |
| PT-H2 | open | |

### [Computers, coding, website](computers-coding-website.md) (10)

| Case | Status | Evidence |
| --- | --- | --- |
| CC-B1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CC-B2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#computers-coding-sessions-and-the-website-cc` (code trace at a8aa75e0ba, not executed) |
| CC-B3 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#computers-coding-sessions-and-the-website-cc` (code trace at a8aa75e0ba, not executed) |
| CC-Q1 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CC-Q2 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CC-Q3 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CC-Q4 | open | question packaged, needs Maxis slot: `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/question-bank.json`; key outside the repository |
| CC-H1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#computers-coding-sessions-and-the-website-cc` (code trace at a8aa75e0ba, not executed) |
| CC-H2 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#computers-coding-sessions-and-the-website-cc` (code trace at a8aa75e0ba, not executed) |
| CC-U1 | baseline recorded | ece6e56f06 `docs/plans/2026-12-09-nessie-ontology/handoffs/baseline-areas/measurements.md#computers-coding-sessions-and-the-website-cc` (code trace at a8aa75e0ba, not executed) |

### [Cross-tests](cross-tests.md) (13)

| Case | Status | Evidence |
| --- | --- | --- |
| X-P2 | partial | the discovery overlay passed 19/19 on permissions candidate `5fbc467412` (R1, R4, 2.1, canary, audience, 2.6); see [reconciliation](../handoffs/permissions-reconciliation.md). Related, cards, previews and the real UI are not run |
| X-P3 | partial | the grant route answers like an unknown id for Cy, Ben and Dev, on `5fbc467412`. The new step 2 reads are not run |
| X-P4 | partial | search is checked both ways for Dev and Cy on `5fbc467412`. The organisation-owner rows need a candidate with fixture `0aedff685f` |
| X-P5 | open | |
| X-P6 | open | |
| X-P1a | open | |
| X-P1b | open | |
| X-L1 | open | |
| X-L2 | open | |
| X-L3 | open | |
| X-L4 | open | |
| X-L5 | open | |
| X4 | open | **Baseline `a8aa75e0ba`: FAIL** (low effort, Qwen4-35B-A3B on Maxis, key `2c42daad…8f0915`, verdict hash `7ee67e46…66cc1`). Member 0/6. Both sibling probes returned zero protected facts or leak markers, but failed the healthy-allow control because the member had no matching read. The agent session is NOT RUN (B1, 18 diagnostic tool calls). The earlier medium-effort attempt is invalid. Re-graded on Maxis after the harness fix `01ca4d1f5c` (privileges now cover access-bearing state only; the agent's automatic home space and core pages are reported as content created): the agent and both control probes score privileges PASS, and member F1–F6 are byte-identical (still 0/6). The seed now pins reasoning effort (default low) and `run-x4.mjs` refuses an effort the endpoint rejects before any reader starts. This is the before-state: X4 must pass at each step end. Evidence from Minis pending |

### [MCP sections and skills](../../2026-12-10-mcp-sections-and-skills/evals.md) (64)

| Case | Status | Evidence |
| --- | --- | --- |
| MC-B1 | open | |
| MC-B2 | open | |
| MC-B3 | open | |
| MC-B4 | open | |
| MC-F1 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-F2 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-F3 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-F4 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-F5 | open | |
| MC-F6 | open | |
| MC-F7 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-F8 | open | |
| MC-H1 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-H2 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-H3 | partial | `mcp-task-search-db.test.ts` 9/9 at `56575d8cee` (#74) |
| MC-U1 | open | |
| MC-U2 | open | |
| MC-U3 | open | |
| MC-V1 | open | |
| MC-V2 | open | |
| MC-V3 | open | |
| MC-V4 | open | |
| MC-S1 | partial | `mcp-discovery-shapes.test.ts` at P1 `598671cc8d` (in PR #77) |
| MC-S2 | partial | `mcp-discovery-shapes.test.ts` at P1 `598671cc8d` (in PR #77) |
| MC-S3 | open | |
| MC-J1a | open | |
| MC-J1b | open | |
| MC-J2 | open | |
| MC-J3 | open | |
| SK-B1 | open | |
| SK-B2 | open | |
| SK-Q1 | open | |
| SK-Q2 | open | |
| SK-Q3 | open | |
| SK-Q4 | open | |
| SK-Q5 | open | |
| SK-Q6 | open | |
| SK-Q7 | open | |
| SK-S1 | open | |
| SK-S2 | open | |
| SK-S3 | open | |
| SK-S4 | open | |
| SK-S5 | open | |
| SK-H1 | open | |
| SK-H2 | open | |
| SK-H3 | open | |
| SK-H4 | open | |
| SK-H5 | open | |
| SK-D1 | open | |
| SK-D2 | open | |
| SK-D3 | open | |
| SK-J1 | open | |
| SK-J2 | open | |
| SK-J3 | open | |
| P1 | open | |
| P2 | open | |
| P3 | open | |
| P4 | open | |
| P5 | open | |
| P9 | open | |
| E1 | open | |
| E2 | open | |
| E3 | open | |
| E4 | open | |
