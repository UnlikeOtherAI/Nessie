# Finance prototype verification

This verifies the wireframe proposal, not production Finance functionality.
The user must review the interface before implementation starts.

This is the original 4 November delivery record. The subsequent six-round
journey audit and its current evidence are recorded in
[journey-audit.md](journey-audit.md); the results below remain tied to their
original revisions.

## Environment and revisions

- Windows Maxis: local headless Chrome, desktop 1280×900 and phone 390×844.
- WF CLI: unmodified revision `47aaeeec9a75afc6ad57d1d93aef6c2f9f9882bf`.
- Full navigation baseline: `1231d39dcbd958cf3ea7b849c6b584f3bd705692`.
- Final source and focused corrections: `482627f66acc8bca45a3aba3024e85509e8f4859`.
- Minis: in-app browser opened the live overview for the user and confirmed
  Finance below Clients, selected team, six entries to reconcile, current-period
  charts and the shared-header Help/chat doorway.

## Results

| Check | Result |
| --- | --- |
| Full navigation at baseline | 658 routes, 5,780 navigation/overlay clicks, no findings |
| Final correction navigation | 34 routes, 480 clicks, no findings |
| Final render sweep | All 660 routes, loaded images, no horizontal overflow, no findings |
| Invoice journeys, both viewports | Issue INV-015, review/send, return with Sent state, record payment, return with Paid state; link the actual existing payment to INV-014 and retain Paid state |
| Access-loss recovery, both viewports | No action from the revoked Studio state opens its Finance overview or normal team switch |
| WF schema and static build | Passed on final source |
| Translation lint | Passed for en-GB, en-US, cs, de, fr, it and es |

The full navigation run visits each route, clicks its visible route actions and
opens/closes phone help drawers. Shared navigation is exercised once per
viewport. The final focused run covers the changed statement, reminder, missed
entry, card-payment, report and review-index states, then repeats the invoice and
access-loss journeys. The final render sweep includes the new saved-entry pair.

An initial final-correction run overlapped the WF static build and encountered
five-second navigation timeouts. The same checks passed when run sequentially
after the build. No route was bypassed or failure suppressed.

Evidence is in [evidence](evidence/README.md): the full click result, focused
result, final render result and 110 labelled sheets covering every final state.
The PR embeds a Before/After row for every desktop and phone route; Before is
“new state” because no prior Finance prototype exists at the base revision.

## Limits and retained review environment

Forms mostly open curated outcomes rather than persist arbitrary input. OCR,
accounting calculations, live authorization, tool grants, live agents, exports,
external mail, Xero delivery and database migrations are not implemented or
verified. Native apps and unrelated application builds/tests were not run.

The authoring and Maxis preview worktrees are retained for the user's design
review, including the local WF service and its tunnel. Completed review inputs
and findings are preserved with the author's review evidence before their
worktrees are removed. Primary checkouts contain pre-existing work and were not
switched, reset or pulled.
