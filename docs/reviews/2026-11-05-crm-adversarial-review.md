# CRM adversarial review

The first two rounds with a separate Sol agent reviewed the shipped DeepCRM-only storage,
Monica-inspired person summaries, timeline, relationships and follow-ups, saved
record watches and DeepCRM event filtering. The review used the scoped first-parent
changes from Nessie PRs 1550, 1556 and 1558 and DeepCRM PR 9, then inspected the
current owning source and its authorization boundaries. The second round found no
remaining actionable defect in the repairs.
The later production usability pass led to rounds three through five. The fifth
round found no remaining actionable finding in the final source and regressions;
it did not claim runtime or post-repair production verification.

## Findings and fixes

- A temporary significant/custom model failure set a permanent criteria-stop
  health. Saving again reset the baseline and skipped pending changes. Operational
  failures now retry with the existing cursor and revision. Evidence failures,
  explicit model/credit refusals and unknown paid outcomes retain their stop;
  requester identity refusal retains its sign-in stop.
- The native feed understood synthetic schema events, but real field mutations
  did not write them. DeepCRM now commits compact affected-type events with the
  metadata change, under the original author and provenance. Payloads contain no
  field definitions or CRM values. Current schema-view, record and tenant policy
  still apply.
- Concurrent schema definitions within one transaction exposed a shared sequence
  allocation race. The common allocator and schema-version increment now use
  atomic `UPDATE ... RETURNING`; the regression keeps the concurrent operations.
- Production field add, relabel and archive each delivered a structural notice,
  but the compact schema event left its business name blank. A third usability pass
  addressed this: personal notices resolve the current authorized display name,
  escape it and retain the pending cursor if that read fails. Agent notices remain
  references only, with no extra human record read or durable label cache.
  Sol found that mandatory label enrichment could block a schema event before a
  later deletion or merge. The repair reuses admitted page snapshots and permits a
  pointer only after fresh feed admission when the live record is missing/merged.
  Transient read failures still retain the pending cursor; changed visibility
  cannot reuse a previously admitted private label.
  The fourth round extended this to paginated erasure and required native
  `redirected_from` proof for merge responses. Protocol and paginated regressions
  cover both boundaries before the final review.

The parent independently inspected the native allocator, transaction boundaries,
affected relation endpoints and filtering. Sol's second pass checked both repairs,
their evaluations, and every changed desktop/phone screenshot. No new settings,
storage selection, identity store or external-source monitor was added.

## Browser evidence

On Maxis, the real admin at `7259e4259ec6c17d2c5357167076b22bed7aa690`
was clicked headlessly at 1280×900 and 390×900. A custom watch was saved, its
temporary-check state was opened, and the dialog stayed open until the real query's
30-second polling interval recovered it. Criteria, enabled state and revision stayed
unchanged, with no additional Save or Reload request. Save, Pause and Cancel remained
reachable. HTTP fixtures supply the upstream health transition; this is not a live
provider fault injection.

The matching base notice was captured from
`a7a752b53210534275fd052b6c9852f9fd37090a`, with only the new runner overlaid.
Product UI source, state, theme and viewports matched. The two notice states are
the only visibly changed surface; unchanged record and conversation pages are not
part of this screenshot set. Four images and their revision manifests are in
`assets/crm-adversarial-20261105/` and are paired in the pull request.

## Runtime evidence

Nessie's real PostgreSQL sweep regression injects 429, 503 and transport errors at
the judgement boundary, then recovers and delivers the pending group once without
saving new settings. It also checks evidence, credit/access, identity and unknown-paid
stops. Both worker database CI legs passed at `7259e4259e`.

DeepCRM's complete lint, typecheck, build and PostgreSQL/MCP CI passed at
`a6ed7cd58792df8d38ffb20baa739c7659fa9665` (run `41996039099`). The SDK probe performs
actual field add, relabel and confirmed archive calls rather than inserting synthetic
schema events. It also checks rollback, current policy, unrelated types, relation
endpoints and concurrent sequence allocation.

The older Maxis full-suite run at `3cba307` encountered widespread five-second
timeouts, expired transactions and one PostgreSQL connection failure. Nested
workers were also starved at BelowNormal priority; this does not establish the
cause of every failure, and the run is not a final-revision pass. Exact-revision
CI evidence is separate from that local run.
Production DeepCRM `4b36421288493df4f262519a8b98df1cc651feba` passed API/worker
image and health checks. In the signed-in internal browser, Fields add, relabel and
archive each delivered a new structural-watch message; Open record reached the
correct synthetic business. Archive cancellation kept the field, final archive
hid it, and the verification watch was paused. Nessie was still `a7a752b53210`
during this producer check, so it exposed the missing-label issue described above;
post-repair delivery is recorded in the pull request after deployment.
