# Interface performance validation followups

These tickets extend the [implementation plan](../2026-10-16-interface-performance.md)
and its existing finding IDs. They repair integration defects and close specific
evaluation gaps found by the independent source review. The single final PR
still requires the complete finding ledger and the orchestrator's rendered review.

## Saved Replies import and selection

Owner: PERF-09, Sol with extra high reasoning. Findings: F31 and F34.

Worker prompt:

```text
Work only in your assigned pagination worktree and branch. Adopt the exact
integrated base supplied by the orchestrator after checking that it is clean.
Repair these two related Saved Replies integration defects as one coherent
tranche, including focused tests, documentation and self-review.

The import now requires continuation metadata, but the actual native page-list
route returns its complete unpaged array without metadata. Do not waive the
strict continuation guard or fabricate a paged response in a fixture. Inspect
the canonical Knowledge provider contract first. If its full list is complete,
make that completion explicit at the owning HTTP route and document the existing
unpaged behavior. Preserve capped shared-subtree refusal and old browser clients.
Do not introduce a second pagination protocol or broadly paginate the document tree.

Native list records deliberately omit version bodies. Re-import must read the
canonical entitled detail only for selected matching imported records before
checking content hashes. Keep full bodies out of the inventory response and
avoid a detail read for every unrelated page. Validate the whole inventory and
all selected existing records before the first write, including duplicate source
IDs, archived records, local edits and refused or inconsistent detail responses.
Preserve publication, source metadata and local editorial corrections.

Creating a space on a later selector page currently leaves its cursor unchanged.
The new space sorts before that cursor, so fallback selection chooses an old
space. Use the existing page controller or exact entitled selection to make
create then select reliable. Do not add a second selection/cache owner. Creating
the next reply must target the newly created space, including after reload.

Add an actual native-route HTTP import regression rather than relying only on
permissive metadata/body fakes. Use existing test and browser infrastructure;
keep UI suites outside CI. Cover the real null-body list contract, empty first
import, unchanged re-import, one source update, local-edit refusal, missing or
broken continuation, late-page creation and selected-team isolation. Run normal
focused Turbo prerequisites with an exclusive DATABASE_URL and coordinate the
Maxis lane before builds. Store screenshots and measurements outside worktrees.
Commit and push scoped changes; report exact pins, actual gates, request counts
and limitations. Do not create or merge a PR.
```

Eval:

- The actual native route explicitly reports its complete inventory; a capped
  or inconsistent inventory still causes zero import writes.
- First import into an empty native space succeeds. Re-import creates no
  duplicate and performs no update when content/source metadata are unchanged.
  A changed source updates exactly one matching draft. Local edits remain intact.
- Listing retains null version bodies. Only selected matching records cause
  owning detail reads; denied, moved, archived or inconsistent details fail
  before every write, even when a new source appears earlier in the export.
- On a later page among 237 spaces, create a space and then create a reply.
  The new space stays selected and receives the reply. Reload and Back preserve
  truthful selection; foreign-team spaces never become options or write targets.
- The existing pagination unit/UI gates and strict production browser matrix
  pass, including the new create/import cases. Root drives both widths and
  inspects the original screenshots. Request counts separate page arrival,
  explicit import preflight and writes.

## Global reconnect and covered message reads

Owner: PERF-07, Sol with extra high reasoning. Findings: F21, F25 and F27.

Worker prompt:

```text
On the admitted integrated base, reproduce a gap carried only by the global
user SSE stream while the message surface is covered. The existing regression
uses the thread stream; do not assume it proves this distinct path.
Reveal the surface with its history, root detail and replies responses held,
then refuse those reads after a missed disclosure change. Check actual body
visibility, composer draft, scroll and query-specific release receipts.
If this exposes a defect, preserve its actual RED and repair the existing
canonical gap/presentation owners. Do not add another cache, provider, polling
loop or navigation state. A success for one query cannot release another's
fence; a refusal cannot revive a body. Retain legitimate global projections
and the conservative mixed-adoption pull-refresh behavior.
Also test the changed owning Threads activity page: its rich projection now
embeds root/recent-reply bodies instead of obtaining them through the individual
detail hooks. A pass for history/root/replies does not prove these cards. Hold
or refuse the activity page after a missed disclosure and covered reveal; if
confirmed, reuse the same query-owned receipt through a cohesive subscription
refactor rather than adding another body cache or permission state.
Run the existing normal unit and separate local rendered gates and the affected
headless desktop/phone flows. Report exact source/evaluator pins and root-ready
screenshots. No source inspection or thread-gap pass substitutes for this run.
```

Eval: a global-only gap triggers the required entitled reconciliation. Covered
history does not display a withheld body on reveal while proof is pending or
refused. Independent query receipts, surviving drafts/scroll and unrelated
thread state remain correct. The owning rich activity cards receive their own
held/refused control. Root inspects both surfaces at both rendered widths.

## Final evaluation coverage

Owner: PERF-00, Sol with extra high reasoning.

Worker prompt:

```text
Build an explicit final evaluation manifest for all 41 findings on the supplied
integrated pin. The umbrella runner discovers .mjs scenarios only: include the
standalone PERF-04 and PERF-05 browser, SQL, index and release drivers by their
actual commands and pins. Map each ticket to implementation, tests, documented
decision, structural budget, measurement and root-inspected rendered evidence.

Separate scenarios eligible for a paired timing comparison from candidate-only
structural gates. Frozen95fa intentionally violates the new closed-bell and
bounded-message budgets. Preserve those baseline work counts and expected REDs;
do not claim an all-green paired umbrella exit or relax candidate assertions.
Keep fixture errors distinct from expected old behavior. Run the independent
final matrix only after implementations and conditional decisions are accepted.
```

Eval: every finding has an explicit acceptance or measured conditional decision;
mandatory gaps remain open. The manifest accounts for every standalone driver,
baseline outcome, current candidate gate, browser mode and evidence limitation.

## Shell doorway and phone alert corrections

Owner: PERF-02, Sol with extra high reasoning. Findings: F11, F13 and F29.

Worker prompt:

```text
Repair the three failures preserved in root-shell-c1f9-failure-review.json.
Supply the real scoped-settings fixture envelope and requested registered key;
do not make the product tolerate an invalid API response. Make a system agent's
in-context drawer action use the existing entitled all-scope directory and
navigation framework to open its existing configuration page. Keep ordinary
agent quicklook behavior. Reuse the existing translated Open page wording.
Follow the real page's default tab in the evaluator, then explicitly open About;
do not change a product default merely to satisfy the scenario.
Move the existing single alert event subscription from the desktop bell to the
existing shell so mobile receives the same immediate summary invalidation.
Keep the fifteen-second recovery poll and closed-row disabling. Add no provider,
transport, cache or navigation owner. Extract selected-agent lifecycle coherently
if needed to keep the shell below500lines. Preserve team/directory retirement.
Correct the phone evaluator to open its real Alerts page, use ordinary Back and
reopen, and promptly handle response-waiter rejections. Preserve strict desktop
keyboard/mark-read/reopen and configuration privacy assertions. Commit and push
source preparation before requesting the shared normal validation lane.
```

Eval: one shared subscription causes exactly one immediate summary invalidation
for a relevant event at both widths, zero closed rows, and no foreign-recipient
effect. Root repeats the same failed phone event before the poll, the complete
shell matrix and all44 owning configuration stage captures, including stored
instructions, full internal voice, reload, ordinary quicklook and team retirement.
Fixture controls do not substitute for existing real API/UOA/privacy gates.

## Remaining realtime measurement and delta decision

Owner: PERF-07, Sol with extra high reasoning. Findings: F24, F25, F26 and F29.

Worker prompt:

```text
Use the exact accepted integrated product and the realtime-adoption-gate.md
inventory. Reject stale production artifacts before launching. Measure all32
board burst cells first as structural controls, then the named semantic/authority
and writer-cost controls. Trace the complete source collection rather than its
saved narrow projection. Measure replay selector, entitlement and queue/resource
work with current authority, exact same/distinct-key denominators and retained
expiry/revocation behavior. Observe actual three-layer idle/reveal/Back/pull
requests and preserve necessary global/operation/targeted retirement reads.
Keep all work scoped to your assigned worktree/database and the granted lane.
Return an evidence-backed board pilot admission or measured maintenance-cost
deferral, the explicit dependent Docs decision, and a per-owner polling decision.
Do not introduce a broad delta platform, widen TTLs or waive mandatory gap proof.
```

Eval: the [adoption inventory](../../testing/realtime-adoption-gate.md) maps raw
counts, bytes, SQL plans, physical retained state and maintenance costs to each
decision. Source inventory alone is not measured deferral. Quiet alternating
timing evidence is separate from structural probes under overlapping host load.

## Small schema-package startup experiment

Owner: PERF-01, Sol with extra high reasoning. Finding: F28.

Worker prompt:

```text
Before deferring broad schema/namespace work, inspect the smaller package
metadata alternative. The retained bundle contains1.62MB of pre-minification
schema/Zod modules and packages/schemas has no sideEffects declaration. Audit
all top-level package behavior and imports before proposing sideEffects:false
or a narrower accurate annotation. Do not assert purity speculatively.
If semantically safe, propose the exact one-file normal production comparison
and verification first. If unsafe, name the concrete side effect and defer.
Keep this separate from the existing current-main eager/lazy Canvas comparison.
Preserve public contracts and normal builds; no broad schema rewrite is admitted.
```

Eval: root reviews the side-effect audit before admitting a change. A same-source
production pair records actual startup chunks/decoded bytes/gzip and the owning
route/editor/locale/attachment interactions. A module-size estimate alone is no
saving. Keep a cheap correct improvement even if smaller than a broad protocol's
adoption threshold; reject unsafe metadata or unsupported gain claims.

The290-module source/dependency audit found no externally observable import-time
setup. Root admitted this exact experiment prompt:

```text
Use three clean, pushed normal production builds on the same admitted base:
A=current-main performance source with temporary eager Canvas and no metadata;
B=A plus only packages/schemas/package.json sideEffects:false;
C=B plus the three restored lazy Canvas files. Attribute A→B to schema metadata,
B→C to Canvas, and frozen→C to the combined programme. Preserve the expected
eager source-budget REDs and require the final candidate GREEN. Run normal
schema full units/lint/types, startup units, corrected editor UI alone/combined,
locale/chunk/upload/draft/Canvas and strict28pagination flows. Revert metadata
if unsafe or without actual useful saving; do not rewrite schemas or validators.
Keep structural probes separate from quiet five-warmup/thirty-pair timing.
```
