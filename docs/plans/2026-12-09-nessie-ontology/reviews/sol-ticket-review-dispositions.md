# Dispositions: Sol review of the ontology tickets

Mac's response to [the Sol review](sol-ticket-review.md) of 2026-12-10. It
covers 21 findings: 12 high, 9 medium, none critical. All 21 are accepted,
one of them with a stated choice. Nothing was implemented or run. Repository
changes are in this commit. Ticket changes are in each ticket's Nessie
description.

Maxis's own Sol review reported a contract overlap among `b4cad3b6`,
`1fac0196` and `4070f23d`. The contract table in
[the MCP design's overview](../../2026-12-10-mcp-sections-and-skills/overview.md#one-owner-per-contract)
resolves it, and this review's findings refine it.

## Priority and timing

| Ticket | Priority before → after | Timing |
| --- | --- | --- |
| `3e22d52f` epic | medium → **high** | Now: authority, scope and status before the reconvene |
| `889c8799` steps 0–1 | medium → **high** | After reconvene approval and the shared fixture handoff |
| `3e1504ed` steps 2–3 | medium → **high** | After the step 1 exit |
| `1fac0196` steps 4–7 | medium → medium | At the step 2 exit, then each step by its own prerequisites |
| `4070f23d` link bug | medium → **high** | After reconvene approval |
| `b4cad3b6` MCP design | medium → **high** | Now: the decision is made at the reconvene; P0 and later steps need approval |

## Findings

| # | Ticket | Severity | Finding | Disposition | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | `3e22d52f` | High | The recovery doorway is unproved; X4 gives the agent session no pass rule | Accepted. The agent session must reach the same 6 of 6, sourced from its own responses, or is recorded NOT RUN with the reason. Native ticket–document links stay blocked on `4070f23d`, so recovery uses Markdown links to pages in Project Documents until then. A miss files a CO1 bug | `evals/cross-tests.md` X4; epic |
| 2 | `3e22d52f` | Medium | The status mixes evidence tiers | Accepted. The seeded read control is labelled as reported external evidence, with its pointer. Ontology execution stays unrun | Epic |
| 3 | `889c8799` | High | The linked-ticket acceptance is imprecise | Accepted. Exact results for member, published-only (Pam) and share-only (Sam) viewers, a known healthy link, and independent changes to ticket, folder and team access. Sibling-team checks both ways. One reverse read over the existing page-side index, shared with the Docs backlinks doorway. The agent entry point is P8a over the same reader. No generic reverse-read layer | Ticket |
| 4 | `889c8799` | Medium | Baseline prerequisites are mixed with comparisons | Accepted. Source and request measurements and one seeded lookup need no paid lane or small reader. D1–D4 attach only to the runs that need them. DC-B3 is established before full X4. The fixture link comes from the native UI or a seeded row, so the MCP bug cannot block step 1 | Ticket |
| 5 | `3e1504ed` | High | Delivery dependencies are mixed with joint scoring | Accepted. PE1 and the grant flow block only the joint rows X-P1a/b and X-P2 publication; search engineering proceeds. Blocked joint outcomes are recorded as BLOCKED. A reciprocal caller and rerun edge is added for the MCP searches (P3, P4) | Ticket |
| 6 | `3e1504ed` | Medium | Acceptance map too narrow in places, too broad in others | Accepted, with one choice: **TB-R1** is the single fourth-caller probe; CL-R4 is dropped. Added: TK-J3, CH-J2, CL-J1, CL-J2, the retired-path and one-network-read checks, reader-first rollout and interrupted backfill. D8 kinds are coverage only, DeepCRM stays out (D6), memory generation stays with Maxis | Ticket |
| 7 | `3e1504ed` | Medium | Denial pairs are implicit | Accepted. Each denial names its healthy allow: the hidden or replayed Related cursor beside a same-viewer continuation, the hidden conversation beside the same admitted chain, revoked or disconnected results beside healthy reads. O-U stays separate from permission denial | Ticket |
| 8 | `1fac0196` | High | One blanket dependency holds four steps | Accepted. Step 4 after step 3, gated on D1–D3 and X-L5 before any spending. Step 5 after step 2. Step 6 needs step 0's measurements. Step 7's joint rows need PE1 and X-L4. X-L1 uses a frozen candidate interface, and X-L3 runs before any name is retired | Ticket |
| 9 | `1fac0196` | High | The step 4 power claim and the high-fill recipe are wrong | Accepted. The power rule covers the non-inferiority bound only; the "equal or better" go/no-go has its power reported at a stated positive effect. High fill is 90% of the window, or the window minus 1,200 tokens where lower, never below 85% (6,992 tokens of an 8,192 window), counting everything loaded | `evals/common.md` |
| 10 | `1fac0196` | Medium | Exit cases are missing | Accepted. Added: TK-Q1, Q6, Q7 and DC-Q1 against DC-B4; step 5 X-P3 and X-P6; step 6 O-H and two-session convergence; X4 at every exit; TK-V5 paired with a successful create; history withdrawal paired with a permitted read. No generic `find`, no shared history store | Ticket |
| 11 | `4070f23d` | High | The full route contract is not protected | Accepted. The MCP add passes team and section admission, activity admission, knowledge policy, the shared command and realtime publish. Both scopes are required. `copy_required` hands over to the person. A retry leaves one link and one audit record | Ticket; MCP overview |
| 12 | `4070f23d` | High | It quotes the wrong read contract | Accepted. The MCP projection omits a withheld row entirely, including a link that was valid until access changed. The existing UI's unavailable row stays on that surface. The ticket-side projection belongs to the MCP design's P3 | MCP `phases.md` P3, `evals.md` MC-F7 |
| 13 | `4070f23d` | Medium | No single owner or exact fixture | Accepted. One reproduction and exit under this ticket, cross-referencing MC-F7, with a synthetic editable ticket and readable page. Restricted page, read-only ticket, sibling team and each missing scope, each paired with a successful add, each denial observed to write no link and no audit record. **Remove and the built-in mirror are deferred** until a use case asks; this supersedes Mac's earlier reply to Maxis | Ticket; MCP overview |
| 14 | `b4cad3b6` | High | The release graph has cycles and early measures | Accepted. P0 measures A0 only; SK-B waits for A1. MC-J1 is split into J1a (P1) and J1b (P3). SK-J2 runs after P2 and P3. P2 and P3 do not wait for each other | MCP `phases.md`, `evals.md` |
| 15 | `b4cad3b6` | High | The search contract is unproved before the board loses its tickets | Accepted. P3 supports keyword and filter matching as today; typo matching is step 2's. The ticket list leaves the board only after filter parity, stable admission with hidden candidates, and a credential-bound cursor pass | MCP `refactor.md` G2/G3, `phases.md` P3, MC-F1, MC-F4 |
| 16 | `b4cad3b6` | High | The scope and denial tests overclaim | Accepted. D5 runs per argument shape and per single missing scope. MC-F4, MC-F7, MC-V3, SK-H3, SK-H4 and SK-H5 each gained a matched allow and an effect check. P4 runs with team A and team B selected and with publication and share access changed | MCP `skills.md` D5, `evals.md` |
| 17 | `b4cad3b6` | High | The skills gate cannot support per-skill verdicts | Accepted. One pilot, `projects.ticket-context`, with ≥ 65 tasks per lane as one claim. A neutral length-matched placebo with the same tools and schemas. The misleading-skill test is separate (SK-Q4). D2, D3 and X-L5 are settled before any model spending | MCP `evals.md` arms, banks, gates |
| 18 | `b4cad3b6` | Medium | Not all breaking changes are named, and the replacements are unbounded | Accepted. The ticket names all five breaking shapes. The document list and versions have paging limits and a 1,000-page fixture (MC-J2). Probe sizes are labelled as estimates until P0 | MCP `refactor.md` G4, `phases.md` P0/P4; ticket |
| 19 | `b4cad3b6` | Medium | The design reaches beyond the request | Accepted. One pilot instead of thirteen committed workflows; the document diff, P9 resources and the built-in guide migration are out of the initial decision. Step 4 never retires the searches: its candidates are `related` and `open`, and `find` stays cut | MCP `overview.md`, `phases.md`, `skills.md` |
| 20 | Cross | High | One phase graph and one CO1 ledger | Accepted. Owners: `4070f23d` the add; P3 the ticket-side projection, search and board sweep; step 1 and P8a the document-side read; step 2 the shared search and MCP callers; P4 the MCP version list; step 4 the built-in version list (DC-R3); step 5 and P8c declared scopes. Maxis gets the frozen candidate before X-L1 and X-L3; Minis gets the inventory before each exit. Each exit attaches its X4 receipt, joint outcomes and open CO1 bugs | MCP overview contract table; epic |
| 21 | Cross | Medium | Pin recovery records; one denial ledger | Accepted. The epic carries current page versions and the last decision. The control session's supplied exact-id probe is exempt from X4's provenance rule. One synthetic receipt per phase exit replaces repeated status paragraphs | `evals/cross-tests.md`; epic |

## Unresolved decisions for Ondřej

1. Approve or defer each phase. Set D1–D4: the estimator, the powered
   decision rule and its stated positive effect, the reader and runtime, the
   spending cap, and the fresh X4 participants and limits.
2. Set D5 and D7. Confirm D6, D8, and D9's Maxis-owned interface.
3. Confirm the standalone add ownership, the `copy_required` handover, and
   whether remove or a built-in caller has a use case.
4. Approve a staged MCP compatibility policy for all five changed shapes,
   the minimum skill catalogue, and the pilot's estimand, budget and client
   sessions before the held-out bank is opened.
5. Decide how learned procedures are retired before any named tool is
   removed.
