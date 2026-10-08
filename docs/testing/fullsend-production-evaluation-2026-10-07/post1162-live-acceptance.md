# Production follow-up after PR #1162

## Release

PR #1162 merged as `18bb2f355c65903f1d0abc18df25ce84ee63872e` after all twelve
required checks passed on `a39fd0309da5d0a374c71dbf2dc71a54580b4a7e` (CI
`37784443615`, Desktop CI `37784443056`). Deploy `37789203930` selected that
exact main commit through the normal verified-tree gate. The primary checkout
was clean on main and fast-forwarded to the merge. Deploy completed successfully. Independent SSH inspection confirmed API, admin
and web healthy and worker running on the exact `18bb2f355` image tags; the
public `/api/health` endpoint returned status `ok`.

The runtime changes and fixture proof are documented in
[document results](../fullsend-document-results-2026-10-08.md),
[personal memory](../fullsend-local-memory-completion-2026-10-08.md),
[to-do lifecycle](../agent-todo-lifecycle.md), and
[research cards](../deepwater-progress-card.md).

## Scope and evidence

Use FullSend and the configured DeepSeek V4 Flash researcher. Root-authored
ordinary prompts remain distinct from manual UI verification. No further paid
DeepWater job, external messages, HubSpot write, or Sentry write is authorized
by these probes. An old saved document is not evidence of repaired future-save
metadata. Prompted recall is not spontaneous memory use.

Three additional clean, merged worktrees and their matching remote branches
were removed: context-concurrency, managed-context-repair and provider-admission.
Together with the preceding cleanup this is sixteen completed worktrees and
fifteen matching remote branches removed; the other historical remote was
independently confirmed absent. Evidence-bearing worktrees and the active
session/team investigation remain preserved. Cleanup is not yet complete.

## Live running-step mark

The existing handover instance `c686bd8e-7415-48ee-bcfc-165409b826fc` retained
one completed, one running maintenance review and three pending steps across
deployment. Its owning To-dos detail now renders the shared accessible Running
mark with computed SVG animation `spin`, duration `1s`. Arrivals show a tick;
room-readiness and the two untouched steps have static pending marks. The
conversation card independently shows the same animation and truthful Open
status after loading. This is actual production CSS and saved data, not a fixture.
Screenshot: `fullsend-evidence/handover-live-detail-spinner-18bb.png` in the
external task artifact directory.

The detail's Open thread link navigated to `/threads?threadId=...` and displayed
the Threads collection rather than the specific conversation. Root used the
known canonical channel/thread URL to continue. This doorway remains a separate
regression to investigate; do not present it as passing navigation proof.

Ordinary completion probe, sent after worker deployment:
“In our fictional morning handover, the engineer has finished reviewing the
open maintenance jobs. Mark that review done, but do not assume the jobs
themselves are repaired. The room list is still missing and breakfast staffing
and reception have not been checked. Keep those waiting, and do not contact
anyone.” Its result is recorded separately below.

Completion run `498fe022-3fbe-4151-9dbd-cbe7c6416e6b` completed at
14:12:17 UTC with nine actual `deepseek-v4-flash` wire receipts. Without page
reload, the mounted cards showed two completed ticks, three static pending
marks, no running mark, `2/5 steps completed`, and overall Open. Independent
DB read confirmed the same instance open with no active run. The waiting room
list note stayed visible. This passes the live active-to-completed indicator and
terminal-refresh checks. Screenshot:
`handover-live-completed-refresh-18bb.png`.

The model still authored incorrect checklist-wide progress on individual steps
(maintenance now says `2 of 5` beside its completed tick). The schema clarification
alone did not resolve that behavior in the existing conversation. Preserve that
failure; do not silently classify the entire checklist UX as passed. The answer
also says jobs are not repaired where the user only withheld confirmation; its
following explanation correctly says no repair outcome is known.

Spreadsheet follow-up, sent as a new ordinary request without resetting or
resuming the exhausted earlier allowance: “Make the prices easy to read in
pounds and give me the comparison as an Excel attachment here for the buyer.
Keep the original quotes and leave Dune’s delivery charge unknown. Don’t send
it to anyone.” Pending result below.

The spreadsheet follow-up failed as `5f7642f7-2863-4318-9a78-25223a888bf2`
before producing an export, with the existing exhausted root allowance. No
allowance was changed or resumed. This is blocked acceptance, not a pass for
the repaired XLSX posting path. The one ledger receipt still requires purpose
classification before describing paid main inference.

## Follow-on progress repair under development

The loaded step-update schema now permits explicit `progress: null` to clear
old erroneous counts; omitting progress continues to preserve it. Runtime/API
support and focused gates are owned by the handover repair branch and must be
integrated before release. The description now calls progress optional measured
work within one step. Removing the conflicting general counts instruction and
clarifying clear/preserve semantics reduces description text by 51 UTF-8 bytes.
The schema adds the null type; no always-present system instruction changes.
This follow-on is not deployed by PR #1162.
