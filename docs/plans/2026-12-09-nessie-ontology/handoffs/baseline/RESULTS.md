# Step 0 baseline: results

Maxis ran the harness from [README.md](README.md) unmodified at `8bd1621d5b`
against Nessie `a8aa75e0ba` on 10 December 2026. It used a seeded loopback
database and local Strata with Qwen4-35B-A3B-UD-Q4_K_M at low effort.
Each question ran once, in a cold thread, under the shared inference lock.
Memory recall and hosted embeddings were off. Local embeddings returned HTTP 404.

- **Evidence.** The credential-free bundle is
  `ontology-step0-measurements-8bd1621d.zip`, SHA-256
  `ec72f372cf06e55d6ad7eaa03f811a1aa681f1eb28a7617137b9c74a0b1e1696`. It is
  kept on dictator under `~/BaselineEvidence/nessie-step0/` and is not in the
  repository. It holds the raw question, search, MCP and UI receipts, six UI
  pictures, the manifest, the grading key and the graded report.
- **Grading key.** The 15-fact key was frozen before grading, SHA-256
  `dfeedde1a4e9ab2ccc8a5d38118a4b104c9db6f8e8a62fc27baadde66bac1f04`.

These are three exposed English journeys. They describe this baseline; they
do not estimate general retrieval quality.

## What the person received

| Journey | Fully supported | Partial | Missing |
| --- | --- | --- | --- |
| Ticket "Fix rounding drift in the invoice export" | 0 of 6 | — | T1–T6. The agent offered a handoff instead |
| Document "Invoice export reconciliation guide" | 1 of 5 (D3) | D2: the latest rule, without its change history. D5: the checklist backlink, without the ticket | D1, D4 |
| Website chat (stands in for the CRM deal) | 3 of 4 (C2–C4) | C1: the customer and the discrepancy, without the team's confirmation | — |

Question D asks about a seeded website-chat conversation, because a local
install has no CRM store. The "Uncontacted" label the agent reported is the
Clients lifecycle field, not a deal stage.

| Journey | Seconds to reply | Tool calls | Run-family chats | Tokens in / out |
| --- | ---: | ---: | ---: | ---: |
| Ticket | 56.3 | 7 | 10 | 61,697 / 2,462 |
| Document | 73.7 | 9 | 13 | 90,814 / 2,679 |
| Website chat | 36.2 | 8 | 7 | 43,952 / 1,203 |

Each thread also recorded one memory-consolidation chat, not counted above.

## Reachability findings

**B1. A project's own agent cannot reach the project's tickets.**
- **Setup.** The seed's agent, "Ledger Lark", is an ordinary agent bound to the
  project channel, with no explicit grants.
- **What happened.** `tool_catalog` searches for "ticket", "ticket detail" and
  "issue card comment" (two pages each) surfaced only `dashboard_ticket_data`.
  The agent then said it had no project access.
- **Why.** That claim matches the tool rules in
  `packages/runtime/src/builtin-ticket-tools.ts`:
  - `ticket_search` is Personal Assistant–only, with no project-delegated arm,
    so no ordinary agent can find a ticket by its words, even with a grant;
  - `ticket_list`, `ticket_read` and `ticket_checklist_read` need an explicit
    project grant;
  - the catalog never told the agent that these tools exist behind a grant.
- **Owner.** Ontology step 4 (agent reads).

**B2. An agent cannot list a document's versions.**
- **What happened.** The agent loaded `kb_page_diff` and searched the catalog
  twice for version history.
- **Why.** `kb_page_diff` compares two given versions, but no agent tool returns
  a page's version ids. "What changed this month" therefore stops at the
  current text. MCP gains `nessie_doc_versions` in PR #71; agents do not.
- **Owner.** Ontology step 4.

**B3. An agent cannot go from a document to its linked tickets.**
- **What happened.** D5 found the checklist's wikilink backlink but not the
  ticket.
- **Why.** Step 1 (PR #72) adds this read for people only, in the document's
  Linked tickets panel. The agent read is step 4's.

**B4. MCP section bodies are oversized.**
- **What happened.** `nessie_tool_section_list` returned 81,056 characters.
  `nessie_tool_section_get` for Clients · People returned 171,778.
- **Comparison.** The board and document list bodies on this small fixture
  were 4,747 and 6,493 characters.
- **Owner.** These measurements feed MCP P1 (compact output) and P2
  (per-section skills).

## Screens, search and MCP

| Screen | In-app API reads | Direct-load API reads | Usable |
| --- | ---: | ---: | --- |
| Ticket | 131 | 68 | Direct only. Vite reloaded during the in-app sample |
| Document | 62 | 103 | No. Neither window reached idle |
| Channel | 36 | 79 | Yes |
| Clients conversation | 21 | 71 | Yes |
| Agent | 19 | 74 | Yes |

- **Search.** One search made 11 reads from the top bar and 27 on the results
  screen. The direct control made 2 requests.
- **MCP.** The device grant succeeded, after one HTTP 429 retry. All eight
  measured calls returned 200 with no tool error, and revocation returned 200.

## Screen repeat on dictator: the usable screen baseline

This repeat replaces the screen counts above. The corrected harness is
`ui-capture.mjs` at `1aa02cbefc`.

**Why the first counts were unusable:**
- **Periodic requests.** Presence and push heartbeats, and any request that
  repeats at a steady interval, were counted with ordinary reads and kept the
  window open. They are now counted on their own and never hold the window
  open.
- **Window close.** The window now closes 1.5 s after the last ordinary request,
  or 5 s after the marker, whichever comes first.
- **Dev-server reloads.** A sample is now rejected and taken again if the page
  reloads or the console prints `[vite]`.
- **Two problems found during the repeat:**
  - The document's live lane (`GET …/pages/:id/live`) is an event stream
    requested without an event-stream header, so it was counted as a read that
    never finished. Streams are now recognised by their response type as well.
    To compare with the old way of counting, add 1 to the document's `total`.
  - Retained channel read events are replayed on a direct load, adding reads of
    `/api/channels` and `/api/threads/activity`. Each sample now records this
    backlog, and the final run used a fresh fixture.

**Setup:** `a8aa75e0ba`, admin production build served by `preview` (no Vite
client), API from source with the embedded worker, `pgvector/pgvector:pg16`.
Headless Chrome 158 at 1440×900, light theme, `en-US`. Three valid samples per
row, none rejected; every window closed on quiet. No model was called. Evidence
is on dictator under `~/BaselineEvidence/nessie-step0/ui-repeat-local/`.

| Screen | Mode | Median reads excl. periodic | Median total | Samples (excl.) |
| --- | --- | ---: | ---: | --- |
| Ticket | in-app | 23 | 24 | 23 · 23 · 23 |
| Ticket | direct | 47 | 49 | 47 · 47 · 47 |
| Document | in-app | 17 | 21 | 22 · 17 · 16 |
| Document | direct | 42 | 47 | 42 · 42 · 42 |
| Channel | in-app | 36 | 37 | 39 · 36 · 35 |
| Channel | direct | 67 | 70 | 67 · 67 · 63 |
| Clients conversation | in-app | 21 | 21 | 21 · 21 · 21 |
| Clients conversation | direct | 52 | 54 | 52 · 52 · 52 |
| Agent | in-app | 19 | 19 | 19 · 19 · 19 |
| Agent | direct | 52 | 54 | 53 · 52 · 52 |

**Reading the numbers:**
- **Document in-app spread.** The spread is the app's own behaviour: extra Docs
  tree reads in one sample, and a retried `GET /api/billing/capability`, which
  returns 503 locally, in another.
- **In-app medians.** Channel, Clients and agent match Maxis.
- **Direct loads.** These are lower than on Maxis, probably because of Maxis's
  larger event backlog and its dev server. That explanation was not verified.
- **Candidate comparisons.** Compare a candidate with this table, using the same
  harness and a fresh fixture.
