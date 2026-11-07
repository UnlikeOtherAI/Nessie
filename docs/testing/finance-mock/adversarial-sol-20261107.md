# Finance mock: independent semantic audit, 7 November 2026

Four confirmed P2 defects remain. No product fixes are included in this review.
The renderer preserves the source catalogue, but loses scenario navigation and
header conditions, and its added field persistence makes discard/clear actions
misleading. Mock navigation also falls outside the seven-language contract.

## Revision and environment

- Assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-5169beaa`.
- Branch: `t3/finance-mock-adversarial-audit`.
- Product revision exercised: `56e48b2be8cc520b91bebb2fa3948aff9db75d83`.
  Verified that merge `f8f38e4255c2f831a64d24a67427a192aedd876f`,
  [PR #1602](https://github.com/UnlikeOtherAI/Nessie/pull/1602), is its ancestor.
  Additional changes were audit assets and the test-only shell-entry route
  correction described below.
- Maxis / Windows, headless installed Google Chrome 156.0.8078.80,
  1280×900 and 390×900.
  Used only ports 6486/6487, checked free before use. No API service was needed.
  Server HTTP 200 and `@vite/client` were verified after startup.
- Shell entry fixtures stub authentication and unrelated shell reads. These
  checks prove neither live SSO nor a native installation.
- Evidence: `D:\BuildArtifacts\nessie\finance-adversarial-sol-20261107`;
  final focused results, source inventory, PNGs and accessibility snapshots are
  in its `durable-replay` subdirectory. Temporary dependencies, caches and logs
  stayed in this worktree, including `.artifacts/finance-adversarial-sol`.

## Findings

### 1. P2 — The shared menu drops Retail and view-only scenario destinations

**Source:** `retail_empty`, `retail_receipts`, the other `retail_*` pages and
`team_other`; `permission_readonly`, `readonly_finance`, `readonly_receipts`
and their view-only family. The authored desktop navigation has three distinct
destination maps: Studio (461 pages), view-only (10), Retail (20).
For example, [retail_empty.yaml:237](../../plans/2026-11-04-finance/wireframes/pages/retail_empty.yaml#L237)
routes Receipts to `retail_receipts`; the view-only map routes it to
`readonly_receipts`.

**Actual:** [FinanceSidebarNav.tsx:18](../../../admin/src/layouts/admin-shell/FinanceSidebarNav.tsx#L18)
always uses `FINANCE_MENU` and routes Receipts to `/finance/receipts`.
[finance-mock-source.mjs:39](../../../admin/scripts/finance-mock-source.mjs#L39)
retains only the active menu owner, discarding each scenario's destination map.

**Reproduction:** On desktop, open `access_lost` → **Choose another team** →
**Open Retail** → the shared **Receipts** link. It opens Studio's receipts.
On phone, use the actual browser tab bar: Finance → Overview → Switch team →
Discard edits and switch to Retail → Start Retail setup → Finance tab →
Receipts. It also opens Studio's receipts. From desktop `permission_readonly`,
the shared Receipts link opens the editable Studio list instead of Shared
receipts. These are fictional scenario escapes, not real permission escalation.

**Impact:** Team-isolation and view-only demonstrations stop behaving as authored;
the normal menu provides an unlabelled escape to a different actor/team scenario.
**Remedy:** Compile the complete scenario menu into the existing shared menu
model, preserving its fictional context when the phone opens the Finance root.
Keep real selected-team/UOA authority untouched. Use one shared menu renderer.
**Regression:** `retail-menu-continuity` at both widths and
`readonly-menu-continuity` on desktop in the focused replay.
Evidence: `retail-before-{1280,390}.png`, `retail-after-{1280,390}.png`,
`readonly-after-1280.png`.

### 2. P2 — Hidden Back alternatives become visible actions and bypass state

**Source:** `office_email_source` / `m_office_email_source`,
`agent_received` / `m_agent_received`; conditional/nested Back controls also
occur in `receipt_source`, `receipt_source_2`, `receipt_history` and their
phone counterparts. There are 20 conditional header nodes and six header
containers across these ten layouts.
[office_email_source.yaml:44](../../plans/2026-11-04-finance/wireframes/pages/office_email_source.yaml#L44)
allows the Ready destination only when `office_email_is_ready` is true.
[agent_received.yaml:44](../../plans/2026-11-04-finance/wireframes/pages/agent_received.yaml#L44)
allows the personal-assistant Back only for that actor.

**Actual:** [FinanceMockScreen.tsx:57](../../../admin/src/components/features/finance/FinanceMockScreen.tsx#L57)
extracts the first literal Back and turns every other direct button into a
header action without applying `visibleNode`. Nested controls disappear with
the removed header row. This path bypasses the otherwise correct body renderer.

**Reproduction:** `office_email_review` → View retained original → the extra
right-hand **Back** action. The unreviewed receipt opens `office_email_ready`
and displays Ready without running Mark ready. Separately, `agent_request` →
send a sample message as CFO → extra Back opens `agent_personal`.
Both paths reproduced at 1280 and 390 pixels.

**Impact:** Two Back affordances disagree; an unperformed review is presented
as complete, and a conversation silently changes assistant surface.
**Remedy:** Resolve visible header nodes recursively with the same state/binding
rules as the body. Translate the single applicable Back into the existing
navigation owner; do not turn alternative Back nodes into ordinary actions.
**Regression:** `conditional-header-back` and `conditional-agent-back` at both
widths. Extend coverage to each nested receipt Back state when fixing it.
Evidence: `conditional-back-before-*.png`, `conditional-back-after-*.png`,
`cfo-back-after-*.png` and their accessibility snapshots.

### 3. P2 — Discard and Clear filters retain the edits they claim to remove

**Source:** `receipt_review` → `unsaved_receipt` → `review_queue`, and
`receipt_filters` → `receipt_filtered` → `receipts`, including all phone pairs.
[unsaved_receipt.yaml:96](../../plans/2026-11-04-finance/wireframes/pages/unsaved_receipt.yaml#L96)
offers **Discard my edits**; [receipt_filtered.yaml:94](../../plans/2026-11-04-finance/wireframes/pages/receipt_filtered.yaml#L94)
offers **Clear filters**.

**Actual:** [FinanceMockScreen.tsx:51](../../../admin/src/components/features/finance/FinanceMockScreen.tsx#L51)
stores every field edit under `screenId:nodeId`.
[mock-store.ts:28](../../../admin/src/components/features/finance/mock-store.ts#L28)
clears fields only for the global reset/team retirement. The authored discard
and clear actions just navigate, so the new persistence survives them.

**Reproduction:** Change Supplier to `THIS EDIT MUST BE DISCARDED` → Leave
without saving → Discard my edits → Review OfficeLab. That exact edit remains.
Change the receipt Supplier filter to `CLEARED FILTER` → Apply filters →
Clear filters → Filters. That exact filter remains. Reproduced at both widths.

**Impact:** The recovery choices are indistinguishable from retaining edits;
the reopened form contradicts the action just taken. This is distinct from the
approved limitation that Save/Continue can open curated financial outcomes.
**Remedy:** Give local form state explicit save/discard/clear lifecycle actions.
Discard must restore the last saved local state, and clear must reset the scoped
filter state, without resetting unrelated sample decisions or matching labels
in code. No financial backend or arbitrary money calculations are needed.
**Regression:** `discard-local-edits` and `clear-filter-edits` at both widths;
also retain the existing saved-edit and global-reset checks.
Evidence: `discard-after-*.png`, `clear-filters-after-*.png`.

### 4. P2 — Mock navigation remains English in every non-English locale

**Source:** `m_overview` injectables `button_16269` and `button_16270`
([m_overview.yaml:266](../../plans/2026-11-04-finance/wireframes/pages/m_overview.yaml#L266));
the same controls occur throughout the mock layouts. English financial source
copy is approved, but shell/navigation/mock controls require all seven locales.

**Actual:** The generator copies `team_switch_control` and `mobile_menu_control`
verbatim at [finance-mock-source.mjs:33](../../../admin/scripts/finance-mock-source.mjs#L33).
[FinanceMockScreen.tsx:80](../../../admin/src/components/features/finance/FinanceMockScreen.tsx#L80)
renders that context through untranslated `MockNodes`.

**Reproduction:** Set `nessie.language` to `cs`, `de`, `fr`, `it` or `es` and
open phone Overview. The notice and reset/review controls translate, while
**Switch team** and **Finance menu** remain English. Confirmed in all seven
locale contexts; the two English contexts correctly keep English.

**Impact:** The delivered mock-navigation contract is incomplete; the catalogue
lint passes because these controls bypass translation keys.
**Remedy:** Carry semantic identities for these mock-navigation controls into
the native renderer and translate them there. Preserve the approved English
financial screen copy. Apply the same treatment to the synthetic review-map
Finance-menu doorway.
**Regression:** `translated-mock-navigation` across seven locale contexts.
Evidence: `locale-cs.png` and `locale-{de,fr,it,es}.txt`.

## Exhaustive source accounting and test limitations

The independent inventory read all 1,094 YAML layouts, compared all retained
content/overlays/context and resolved image bytes against the generated modules,
and verified every source hash. It found zero generated-data mismatches.
It accounts for 24,992 source nodes, 27 component types, 56 component/property
pairs, 624 `state_equals` conditions and 110 bindings (44 checked, 66 text).
All action scopes are `app`.

| Action form | Authored occurrences |
| --- | ---: |
| navigation / targetRoute | 6,915 |
| set_state / scope / stateKey / value | 3,026 |
| toggle / scope / stateKey | 406 |
| open_overlay / targetOverlay | 406 |
| close_overlay / targetOverlay | 406 |

The property audit covered text/heading levels, variants, stats, row/stack/split/
grid structure, section layout/panes/visibility, table columns and rows, tab
labels/active destinations, images, input types/defaults/help, select options,
checkbox bindings, textarea hints, upload labels/hints, progress, one-based
steppers, list items, skeletons and empty states. Exact source styling/sizing
is replaced by Nessie controls intentionally. Every authored field is actionless
at the source-node level; form outcomes remain curated samples by approval.

The two discarded chrome injectables are `global_navigation` and
`finance_navigation`, each on 491 layouts. Replacing their drawing with the
Nessie shell is intentional; discarding their scenario destinations is finding 1.
Route IDs map directly to matching page IDs. The two synthetic review-map menu
doorways were excluded from source equality, rather than counted as authored nodes.

The existing inventory unit test at `admin/test/finance-mock.test.ts:34` walks
route references and checks counts/hash presence. It does not exercise visible
conditions, semantic destinations, or field cleanup. The render sweep's DOM-root
overflow check and route screenshots do not test those transitions either.
The existing continuous journeys passed all 22 cases while the focused audit
reproduced these failures. A catalogue pass therefore does not establish parity.
The shell-entry fixture also registered only `*`, so `useParams().screen` was
always absent: navigation changed the pathname while continuing to draw Overview.
This audit corrects that test-only route declaration to admit `/finance/:screen`;
no product routing changes are included.

## Browser scope and verification

Both widths exercised the real rail/browser-phone Finance doorway, menu →
Overview → Back/reopen; receipt edits/save/reopen/ready/reset; team-content
retirement; desktop Help hide/show and phone Help/Escape; local file selection,
partial upload and FileList reset; failed extraction retry; account restore;
invoice issue/agent handoff and incoming payment; reconciliation; mock agent
request/proposal/apply and permission recovery. These are the existing 11
continuous journeys per width, rerun independently here.

Additional paths exercised the Retail and view-only menu escapes, conditional
receipt and actor Back actions, discard/reopen, filter apply/clear/reopen and
calendar day 4. Additional inspected layouts were `receipt_source`,
`receipt_history`, `invoice_new`, `transaction_calendar`,
`transactions_calendar_day`, `report_activity`, `import_mapping`,
`import_preview`, `transaction_filters`, `transactions_filtered`, `access_lost`
and `team_other`. Locale controls were checked on phone Overview in all seven
languages. The access-loss → permitted-teams → Retail path was exercised on
desktop; the actual phone tab-bar team-switch path was exercised on phone.

The seven previously corrected issues held: account totals have no button role;
chat hint remains a placeholder; FileList resets; phone Overview returns through
the menu; Map fields is step 2; transaction calendar has seven columns at both
widths; desktop activity has visible Saturday/Sunday columns (phone has its
authored day-list layout). Calendar day 4 opens its authored empty-day outcome.

I read the captured accessibility/text output for the focused journeys and
inspected individual screenshots for the conditional Back, discarded supplier,
cleared filter, Retail before/after, view-only escape, CFO switch, Czech controls,
desktop/phone calendar, activity, and phone Help states. I did not view all existing contact sheets or all 1,094
screenshots, nor replay every action edge or cross-scenario state permutation.
Exploratory non-inventory URLs `calendar`, `report_calendar`, `transactions_sort`
and `feature_off` correctly showed not-found and are excluded from valid-screen
coverage. No new full-inventory render pass is claimed.

Architecture/security review found no new financial backend, provider call,
migration, durable identity store or permission mutation. Actions update local
mock state or navigate; uploaded bytes are not sent. Backend request and runtime
error lists were empty in the focused Finance paths and existing journeys.
Existing generic Site Agent route recognition adds no financial tool. The
scenario escapes above affect fictional data, not live authority. The mock
notice is present; the actor-switch defect is the concrete confusing AI behavior.
No extra product UI is proposed by this review.

Source check, translation lint, navigation-surface lint and scoped audit-script
ESLint/syntax checks passed. Only browser-required shared dependencies were built
through Turbo, with concurrency at most 2, on Maxis. No production admin bundle,
native build or whole-repository suite ran. No package/database tests ran;
no placeholder DATABASE_URL or database coverage is claimed. ChatterBox tools
were unavailable; host load and the assigned ports were checked directly.
The corrected shell-entry fixture passed its original desktop, browser-phone
and simulated installed-shell Clients-doorway checks. This remains browser
simulation, not a native install or SSO test.

## Focused replay

`admin/e2e/finance-mock/adversarial-source.mjs` produces the full source/property/
action inventory. `admin/e2e/finance-mock/adversarial-sol.mjs` starts the ordinary
Vite fixture and captures expected-vs-actual cases, accessibility snapshots and
screenshots. It is local-only, outside package tests and CI, and intentionally
exits nonzero while confirmed defects remain.
The final replay completed 21 expectations: 16 failed across the four findings;
source parity, both backend/runtime boundaries and the two English locale cases
passed. Its exit code 1 records confirmed defects, not a passing evaluation.

```powershell
$env:NESSIE_API_PORT = '6486'
$env:NESSIE_ADMIN_PORT = '6487'
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:FINANCE_EVIDENCE_DIR = 'D:\BuildArtifacts\nessie\finance-adversarial-sol-20261107\durable-replay'
node admin/e2e/finance-mock/adversarial-sol.mjs
```

Check the assigned ports are free before replaying. The runtime fixture needs
the shared browser dependencies built in that same checkout. No other Finance
worktree or historical fixture output is used.
