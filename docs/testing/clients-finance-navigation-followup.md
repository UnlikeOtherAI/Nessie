# Client and draft navigation follow-up

This source tranche addresses V01 on client context, V04, V06 and owned
S01/S03/S05/S07/O01 from the retained native-start and draft follow-up reviews.
It is based on clean 04326aad9d217e0b3d147ddd325bed2319a2ab0a in
C:/Users/ondre/.t3/worktrees/Nessie/t3-a50f726e, branch t3/a50f726e.
It supplies source and authored checks, not native Finance product acceptance.
The coordinator owns integrated Maxis execution, manual flows, final images and
independent review. No central acceptance/progress/release-audit record changes.

## Surface and authority

ClientFinanceContext remains the single context for Finance and the Clients
Finance section. The permitted identity leads inside the private body, then one
exact client-filtered View drafts action. Clients offers View in Finance;
Finance offers View client in Clients. Neither offers same-surface navigation
or a record-directory action. Team-wide inventory remains in the Finance menu.
If the CRM host cannot admit a current binding, All invoice drafts explicitly
names the independent Finance fallback. Existing exact references retain their
filtered inventory doorway even while CRM is denied. Finance View is checked
independently; no retained document name fills current CRM presentation.

Capability-level binding_changed is source repair. It explains the changed team
source and reads the existing /api/comms/crm-authorities configuration entitlement
under the same 25-second renewal/30-second request-start lease. Settings is shown
only for the selected team's current canConfigure. Retired copied links return
to the chooser. Retry discovers the repaired current source. Old bindings are
never rewritten or rebound, and there is no new endpoint, grant or identity store.

The inventory keeps its exact filter/cursor in the URL. FinanceDraftClientFilter
may name the current client only through a fresh, exact reference/binding/role/
schema/version match. Otherwise it says the link filters by a client reference
and current details are unavailable. Bill-to names in rows are always identified
as saved document content. Invalid filters offer Show all drafts and Choose
client; New invoice draft is withheld on an invalid address. The explicit reset
uses the existing route opener and replacement semantics. Empty team, empty
client filter and nonempty chooser search misses have distinct copy. View-only
empty inventory does not instruct a person to perform an unavailable creation.
Rows say Draft, while the financial contract remains draft_intent_only.

CrmRecordPickerControl adds optional objectLabel, searchLabel, empty and navigable
presentation props. Existing callers retain their props, markup and selection
behavior when those options are absent. Finance uses the shared FormField labels
for Record type/Search clients, including a person-only chooser. Navigable rows
use the canonical Icon chevron; selection-only party rows do not. Exact native
IDs and allowed contact fields distinguish homonyms before selection.

Body grids and actions are shrinkable and use anywhere wrapping. Buttons retain
their full accessible labels, shared wrap treatment and 44px minimum targets.
Generic ScreenHeader/native/browser titles and private DOM exclusion stay intact.
The live header uses the shared single-line title fitting so enlarged generic
titles are not split into syllables. Home, editor Help and inventory Help explain
drafts in plain language; View-only inventory guidance gives reading instructions.
All new
copy is present in the seven Finance catalogs. Native amounts and unsupported
create/issue/payment/delivery capabilities remain absent.

## Required coordinator wiring

The editor/field owners are outside this worker's writing boundary. Before
running the updated party browser journey, integrate these two small changes:

- FinanceDraftEditor: pass slot={picking} to FinanceDraftClientPicker beside its
  existing personOnly prop. The new optional slot accepts billTo, payer or
  deliveryContact. Its compatibility default is billTo, or deliveryContact when
  personOnly is true. A payer must be passed explicitly.
- DraftParty: choose its existing action label by slot using drafts.chooseBillTo,
  drafts.choosePayer and drafts.chooseDeliveryContact. All seven translations
  exist. No editor state, accepted fields, storage/model or F01–F03 wording/layout
  is changed by this tranche.

No new package, Turbo, barrel, migration, native-scope or gate registration is
needed. New component/unit cases are inside the existing focused test files.
The local-only shared-picker test remains in its existing focused command.
The guide is an owning follow-up, not a second acceptance register.

## Authored checks and required execution

The existing focused gates cover this diff. On the coordinator's reserved Maxis
worktree, export the exclusive DATABASE_URL, TZ=UTC and hosted encryption ring;
run the actual Turbo tasks with concurrency one:

- test:clients-finance-ui --filter=@nessie/admin: current identity cannot be
  replaced by a homonym, retired binding or mismatched role/schema/version.
- test:ui:clients-finance --filter=@nessie/admin, local only: identity/action
  order, one exact filtered doorway per host, independent Finance reachability
  under CRM denial, selected-team settings permission, filter-name retirement,
  role-specific labelled choosers, withheld create admission and existing leases.
- test:ui:crm-reference-picker --filter=@nessie/admin, local only: opt-in labels
  remain associated while filled; only navigable rows disclose; old callers keep
  selection/redaction/revision behavior and presentation adds no source read.
- Existing test:finance-drafts and test:ui:finance-drafts admin gates cover the
  unchanged draft semantics after the parent wires the new role labels.

Run the existing test:e2e:clients-finance and test:e2e:finance-drafts commands
locally and headless on Maxis. Their real-router paths now assert the simplified
host doorways, persistent labels, source repair versus retired-link recovery,
empty/search distinction, exact homonym IDs, all three independent party roles,
client-filtered entry, current-name versus saved-name distinction, CRM-denied
retained drafts and both invalid-filter recovery actions. The party journey
intentionally expects the coordinator wiring above; it is not claimed green
before that integration. Reuse the existing CRM reference/profile/person and
Finance mock journeys for the shared-control regression scope. No UI suite runs
in CI, and no unchanged native application build is authorised by these changes.

## Capture and manual verification

Use new absolute external CLIENTS_FINANCE_SHOTS_DIR and FINANCE_DRAFTS_SHOTS_DIR
directories. Preserve old captures, incomplete manifests and protected masks.
Record exact revision, host, actor/permissions, route, outcome and limitations.

Capture matching base/final desktop 1280px and phone 390px states for the changed
Finance home/Help text, client chooser labels and empty/search states, shared
context on each host, source-repair state, inventory/filter/reset states and
role-specific chooser. Do not capture unchanged profile/Details pages for context.
Keep the current permitted identity private; never unmask protected screenshots.

At 390px and 200%, every locale needs settled top, draft-action and lower
reciprocal-action captures. The client runner adds all three and checks focus,
button wrapping and viewport bounds. The draft runner adds separately scrolled
Copy current name, saved-name and country/hint captures in every locale so a
long name cannot hide the lower controls from review. Long single-line inputs
may scroll their own value; they must not widen the page. Inspect the full labels,
keyboard reachability and lower controls, not only document scrollWidth. Match
the existing theme and viewport. The parent embeds side-by-side Before/After
pairs for visibly changed states and obtains independent image review.

Manually use each changed doorway from its owning page, inspect the exact filter,
use Back/reload and repair/reset actions, change CRM permission while Finance
View remains, and verify no saved document name becomes a current CRM identity.
Exercise source replacement without automatic rebinding, configuration permission
denial, search miss versus first-use empty, and the independent payer/delivery
selection. Record request-start expiry/hidden-layer and native-title fixture
outcomes. Fixtures alone do not establish upstream DeepCRM or physical-device
behavior, native ledger admission or any real financial effect.

## Worker evidence and self-review

Only bounded source checks are authorised on Minis. No package/Turbo/UI suite,
dependency install, generated client, database, build, server, browser, PDF,
native application or SSH workload is run by this worker. The final handoff
records actual source-check outcomes and commit/remote equality. Authored runtime
tests remain unexecuted here; the changed capability is not called complete.

Minis source checks passed: TypeScript 5.9.3 parsed all 18 changed code files
without syntax diagnostics; ESLint checked those same files with every rule from
this worktree's exact configuration and no warnings/errors; the exported admin
translation-source checker reported no issues across all seven catalogs; and
git diff --check was clean. The largest changed code file is 337 lines.
Installed parser/lint dependencies were read from the existing primary checkout
without modifying it. Lint used a temporary copy of this worktree's configuration
with only dependency import locations resolved to those existing modules, under
a 512 MiB process heap. This is source evidence, not a semantic typecheck or an
executed unit/component/browser result.

Self-review preserves exact IDs/keys, binding retirement, private chrome/body
separation, current selected-team permission, request-start leases, URL-backed
state and independent Finance/CRM access. The new presentation options add no
reader, name/email matching, automatic rebind, speculative amount or create grant.
Original attempts, failure evidence and retained commercial content are untouched.
