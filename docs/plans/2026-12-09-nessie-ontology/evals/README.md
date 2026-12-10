# Ontology evaluation protocol, v2 (draft)

Part of [the ontology proposal](../overview.md). Requirement **ON1** of the
agent programme brief. Draft of 2026-12-10; nothing here is implemented or
run.

v1 is frozen at commit `bc26c7922a` (`../evals.md` at that revision, Nessie
page `88dec948`, version `2f3c84ae`). v2 does two things:

- applies the changes accepted from the Opus, Neon and Grok reviews of v1;
- splits the protocol by data area, as Ondřej asked, so every kind of thing
  Nessie holds has its own cases, banks, journeys and gates.

The permissions track's v2 (Nessie page `6b1f9530`, version `efa9f470`) is
the authority on trigger identity, origins and starts;
[common.md](common.md#who-a-run-reads-as) and
[cross-tests.md](cross-tests.md) map its cases P1 to P6 onto this protocol.

The scope authority is still [phases.md](../phases.md). A section that the
plan does not change is evaluated at **baseline only**: its gaps are measured
and recorded, and nothing is built for it. Nothing on the
[cut list](../phases.md#what-is-cut-and-what-would-bring-it-back) is built or
scored as a feature.

**Goal:** every applicable case passes, with evidence. The per-case ledger is [goal.md](goal.md).

## How to read it

| File | Covers |
| --- | --- |
| [common.md](common.md) | Rules, statistics, model lanes, the shared fixture world, hidden rows, unknown states, reporting. Every section depends on it |
| [projects-boards-tickets.md](projects-boards-tickets.md) | Projects, boards, tickets, comments, labels, types and epics, custom fields, checklists, iterations, mirrored tickets |
| [documents.md](documents.md) | Spaces, folders, rich documents, versions, publishing, shares, public links, comments, agent core documents |
| [document-types.md](document-types.md) | Uploaded files, spreadsheets, wireframe packages, HTML files, extraction, per-type reads and search |
| [chat.md](chat.md) | Channels, rooms, direct conversations, reply threads, agent conversations, messages, mentions, presentations, the Channels inbox |
| [files-and-attachments.md](files-and-attachments.md) | Files attached to messages, tickets, comments, mail, customer messages and documents |
| [tables.md](tables.md) | Team tables, rows, views, imports, the plain-language question |
| [mail.md](mail.md) | Agent mailboxes, connected Gmail, Microsoft 365 and IMAP mailboxes, threads, invites |
| [clients.md](clients.md) | Customer conversations, contacts, CRM records, contact lists, the Outbox |
| [campaigns-and-phone.md](campaigns-and-phone.md) | Outreach, templates, newsletters, forms, Clients channels, SMS and calls |
| [calendar.md](calendar.md) | The team calendar, calendars kept in Nessie, events, availability, time off |
| [agents-and-automation.md](agents-and-automation.md) | Agents, sub-agents, triggers, runs, workflows, task sets, goals, to-dos, dashboards, skills |
| [finance.md](finance.md) | Books, cash, receipts, drafts, invoices, settlements, ledger |
| [external-apps.md](external-apps.md) | Connected apps and MCP connectors, API apps, Google and Microsoft content, Slack and Teams, remote issue trackers, the web |
| [people-and-teams.md](people-and-teams.md) | People, agents as members, teams, organisation, the directory |
| [computers-coding-website.md](computers-coding-website.md) | Paired computers, coding sessions, the hosted website and its page tools |
| [cross-tests.md](cross-tests.md) | Cross-tests with the permissions and learning tracks, the phase calendar, clean-session rediscovery |

Memory is not here. The memory orchestrator session owns memories and recall;
[common.md](common.md#memory-boundary) states the interface this protocol
tests and nothing more.

## Case identifiers

Every case is `<AREA>-<TYPE><n>`, so a finding or a bug can name it exactly.

| Area | Prefix | Type letters |
| --- | --- | --- |
| Projects, boards, tickets | `TK` | **B** baseline · **F** find · **O** open and card · **R** related · **V** verb · **Q** agent question · **H** hidden rows and disclosure · **U** unknown and incomplete · **J** journey |
| Documents | `DC` | |
| Document types | `DT` | |
| Chat | `CH` | |
| Files and attachments | `FL` | |
| Tables | `TB` | |
| Mail | `ML` | |
| Clients | `CL` | |
| Campaigns and phone | `CP` | |
| Calendar | `CA` | |
| Agents and automation | `AG` | |
| Finance | `FN` | |
| External apps | `EX` | |
| People and teams | `PT` | |
| Computers, coding, website | `CC` | |
| Shared | `O-H`, `O-U`, `X-P`, `X-L`, `X4` | as in [common.md](common.md) and [cross-tests.md](cross-tests.md) |

## Scope by area

| Area | Plan steps that change it | Evaluated as |
| --- | --- | --- |
| Projects, boards, tickets | 1, 2, 3, 4, 5, 6, 7 | Full gates |
| Documents | 1, 2, 4, 7 | Full gates |
| Document types | 2 (search coverage only) | Gates on coverage and hidden rows; the rest baseline |
| Chat | 2, 3, 6 | Full gates |
| Files and attachments | 2 (one disclosure-reader fix) | Gate on that fix; the rest baseline |
| Tables | — | Baseline; fourth-caller candidate in step 3 |
| Mail | 2 | Full gates for search and coverage |
| Clients | 3 (customer → tickets) | Gates on that group; the rest baseline |
| Campaigns and phone | — | Baseline |
| Calendar | — | Baseline |
| Agents and automation | 2 (agents in server search) | Gate on agent search; the rest baseline |
| Finance | — | Baseline |
| External apps | 2 (coverage states) | Gate on coverage reporting; the rest baseline |
| People and teams | 2 (server search) | Full gates for search |
| Computers, coding, website | — | Baseline |

## Bank sizes

The search statistics need at least 250 pooled held-out pairs
([common.md](common.md#statistics)). Per area, at minimum:

| Area | Held-out search queries | Held-out agent questions per lane |
| --- | ---: | ---: |
| Projects, boards, tickets | 52 | 12 |
| Documents | 52 | 12 |
| Chat | 52 | 12 |
| Mail | 40 | 10 |
| People and teams | 28 | 6 |
| Agents and automation | 28 | 8 |
| Clients (step 3 group) | — | 10 |
| External apps (coverage) | — | 6 |
| **Gated total** | **252** | **76** |
| Baseline-only areas | — | 42 more, not gated |

76 gated questions per lane meet the −10 option of D1. The −5 option needs
about 250 per lane, so each area's question bank would scale by about 3.3.

## Owner decisions carried into v2

| ID | Decision | Proposed default |
| --- | --- | --- |
| D1 | Non-inferiority convention and sizes | One-sided 95% bound; search ≥ 250 pooled pairs at −5; agent questions ≥ 65 per lane at −10, or ≥ 250 at −5 |
| D2 | Small-reader floor and the one pinned reader | ≥ 70% held-out ticket create, ≥ 50% three-question correctness on the baseline arm |
| D3 | Paid lane and budget | One production-approved frontier route |
| D4 | Where X4 runs, and whether calls and time are gated | **Resolved by Ondřej, 10 Dec:** a seeded synthetic recovery case in the FullSend test team. Calls and wall time are recorded as diagnostics, never gated |
| D5 | Whether an id-only realtime event after revocation counts as disclosure | Not a disclosure; the refetch must refuse |
| D6 | DeepCRM in or out of search and Related | Out until it can admit inside its own query |
| D7 | Timing equivalence | A gate for exact-id reads, a report for ranked search |
| D8 | Whether files, calendar events, table rows and CRM records join the search sweep. `retrieval.md` lists them as newly searchable; `phases.md`, the scope authority, does not | Not in step 2; baseline coverage recorded; each joins only by Ondřej's decision |
| D9 | Ownership of memory hits inside the shared search | The memory session owns the generator and its gate; this protocol tests only the card, the coverage entry and hidden rows |

Decisions still open from v1: people's search must not regress; no verb area
after ticket create until TK-V results are recorded; migrating learned
procedures that name retired tools.
