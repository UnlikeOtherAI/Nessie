# Independent native kernel and evidence review

Two evidence-integrity defects need fixes before their affected paths are enabled: credit content is not bound to its retained correction evidence, and protected readers can return a different source from the one recorded in the agent's sink. Both are concrete source counterexamples at the pinned base. Neither is an executed database/PDF exploit or an enabled-user vulnerability. Native effects and unsupported agent output remain unavailable.

## Revision and review boundary

- Reviewed HEAD: `37660de36560fa645cba1f03c2a42e2455a7389d`, verified before writes.
- Absolute worktree: `C:/Users/ondre/.t3/worktrees/Nessie/t3-5e640503`.
- Branch: `t3/finance-native-adversarial-review`; initial `git status --porcelain=v1` was empty.
- Origin: `git@github.com:UnlikeOtherAI/Nessie.git`.
- Host/date: Windows Minis, 8 November 2026.
- Sole writing scope: this report, under section 20 of [native-wave3.md](../native-wave3.md). No product, configuration, migration, test, other report or central acceptance file changes.
- No delegation, sibling steering, PR, merge, cleanup or heavy execution. ChatterBox was unavailable; no board result is claimed.

Read the shared worker contract and fixed seams, native-build/native-wave2/native-wave3, applicable AGENTS.md, the local Unslop skill, architecture and operations contracts, financial/disclosure standards, scoped testing rules and focused catalog, native core/access/read/disclosure/ledger/rules/render source and related fixtures. Earlier security/country reports and the retained foundation-verification record were consulted to distinguish new defects from accepted work.

All source links below pin the reviewed HEAD. Source inspection does not establish PostgreSQL execution, generated-client correctness, PDF layout, browser/native behavior, legal compliance or release acceptance. The parent's reserved Maxis run owns those checks; this report does not assign it a result.

| Candidate inspected | SHA-256 of actual bytes |
| --- | --- |
| Initial ledger, including top-level transaction repair | `ed37b89e014b7457495a2337a9a0605ccabd5870cf2eb06ccd5d00b3b69fdd1e` |
| Core legal evidence | `b4d544ec36d9febf9770424f715bbf653eb992deecf5e762254f38f515331120` |
| Native policy resources | `b6bfd128b5d1c42ca2e5f771a6468803d8bc88139c217174d00d3ada1f7abd1d` |

These remain candidate bytes outside canonical migration history. The earlier committed savepoint-failure receipts/events and failed-run history must remain intact.

## Ranked findings

| Rank | ID | Class | Required disposition |
| --- | --- | --- | --- |
| 1 | K01 | P1: credit evidence/output integrity | Bind every displayed corrective commercial field to the original/reviewed correction before accepting credit storage and output. |
| 2 | K02 | P1: protected-source lineage and reader composition | Bind the actual reader selection and resolved version/prefix to the consumed source receipt before any agent result or diagnostic is released. |

P1 describes priority before admission of the affected capability, not an assertion that a live financial operation is exposed at this base.

### K01 — A credit's retained evidence hash does not bind the content printed beside its amounts

**Evidence:** [credit preparation](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-core/evidence.ts#L103-L143), [invoice-only render-source content checks](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-core/rendering.ts#L15-L33), [credit SQL evidence checks](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-core-evidence.sql#L86-L103), [general document checks](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L328-L381), [renderer validation](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-render/validate.ts#L36-L113), [displayed credit fields](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-render/content.ts#L86-L107).

The full credit commitment correctly fixes the requested lines, quantities, dates and correction facts. The helper recomputes the result against retained original evidence and actual cumulative credits. That evidence body contains the original draft and accepted correction result, including original line particulars. It does not contain the credit document's separately stored `content`.

The SQL evidence guard compares correction lines/totals, original identity, dates and reason. The general document guard compares the debtor, currency, dates, line IDs and component conservation. Neither compares the credit's description, quantity or tax rate with the retained original/correction particulars. `financeNativeLegalRenderSource` compares content/calculation/issuer hashes only when the document is an invoice. For a credit, matching document/operation/evidence IDs and scope allow it to return the separately supplied document content.

The renderer then prints that content's description and quantity as original particulars, and its tax-component rate beside the accepted reduction. Its credit validation checks component identity and amount bounds, but deliberately skips invoice recalculation and has no original commercial content against which to validate those printed fields.

**Exact counterexample, unexecuted:** start with a supported GB original line described as “Subscription”, quantity 1, net GBP 100.00 and VAT 20.00 at 20%. Prepare a valid GBP 10.00 net/2.00 VAT price-reduction credit with committed quantity 1. In the credit row's content only, keep the original bill-to reference, currency, line/component IDs and corrective issue date, but set the description to “Hardware”, quantity to 7 and the `vat` rate to 99. Keep the accepted calculation, components and genuine sealed correction evidence unchanged.

Source inspection finds no rejection for those three substitutions in the cited storage, DTO, legal-render-source or credit-render validation paths. The resulting blocks would say “Original quantity: 7” and “99%” beside the valid 10.00/2.00 reduction, although the retained evidence and reviewed request say quantity 1 and 20%. This requires a faulty internal writer/adapter; it is not a claim that an untrusted caller can supply the trusted kernel callback.

This differs from the earlier renderer price-label finding. The template now labels original quantity and reduction amounts clearly and omits the misleading credit unit-price display. The remaining defect is that the newly explicit original labels can describe fields that were never bound to the original evidence. The existing [correction fixture](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/test/finance-native-core-correction-db.test.ts#L54-L67) constructs credit content separately and changes its unit price; there is no negative assertion for the substitutions above.

**Required fix:** define one canonical credit-content projection from the immutable original and accepted correction particulars. Validate that projection in the writer/persistence boundary and in `financeNativeLegalRenderSource`. Every field that the renderer calls original must equal retained original evidence. Any separately editable corrective wording or price basis must be an explicit reviewed fact in the strict commitment and evidence body. Bind the resulting content commitment to the same immutable document/evidence record. Do not fill it from current CRM, silently recalculate historical tax, or repair mismatches only in the template. The parent owns candidate changes.

**Parent regression and manual check:**

1. Add independent description, quantity, rate, component-link and original-line substitutions to a valid full/partial credit fixture. Require atomic refusal with no new operation/event/document/number consumption; do not mutate or erase a previously committed original.
2. Exercise the typed legal-render adapter with mismatched credit content as well as the real writer/SQL path. Correct output must use the retained original particulars and exact accepted reduction.
3. Render and inspect HTML plus PDF text/layout for GB/CZ, full/partial/final-residual corrections and multiple original lines. Verify that labels, rates, quantities and reductions agree with the same retained evidence hash. No such rendering ran here.

### K02 — A valid consumed source receipt can accompany a different reader result

**Evidence:** [delivery guard](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-access.ts#L139-L168), [source creation/rechecking](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/packages/runtime/src/finance-native-source.ts#L70-L119), [requirement-only comparison](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/packages/runtime/src/finance-native-source.ts#L153-L168), [immutable source descriptors](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/packages/runtime/src/finance-native-source-evidence.ts#L24-L45), [issuer reader](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-core/issuer.ts#L74-L87), [document reader](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-read/index.ts#L57-L63), [selected association](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-read/documents.ts#L35-L61).

A delivery is genuinely branded, consumed into the real sink and bound to the original actor, run, tool, destination and policy requirement. Those protections do not compare the source descriptor with the actual read request. `withFinanceNativeRead` receives only a resource type, callback and optional delivery. Its checks establish that the supplied source still exists and that its requirement matches; they do not establish which source the callback reads.

**Exact counterexample, unexecuted:** use a valid delegated actor with independent issuer-view grants and a real run/sink. Prepare and consume an `issuer_configuration` delivery for version 1. Append version 2. Call `readFinanceNativeIssuer` with the same delivery and either `version: 2` or no version. The reader selects version 2; delivery rechecking still reloads immutable version 1. Both beginning and final guards have matching actor/run/`finance_issuer:view` and unchanged version-1 evidence. The sink records version 1 while the result contains version 2.

The same composition permits a document-A delivery to accompany `getDocument(documentB)` when both are invoices in the selected ledger. Even using the right document ID is insufficient for the current detail DTO: after a remap, it returns a later association/reason/event, while the document descriptor still contains only the immutable commercial evidence hash and original operation. The descriptor's documented scope expressly excludes current association metadata.

This is a provenance/retirement defect, not a demonstrated cross-team or missing-policy bypass: the reader still consumes the caller's current business permissions. It can nevertheless pass content into context whose actual source/version was never recorded and therefore cannot be revalidated correctly at the next model boundary. An immutable historical descriptor must not certify a newer result.

The [existing disclosure case](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/test/finance-native-disclosure-db.test.ts#L27-L44) verifies a different-resource mismatch using an arbitrary callback. It does not invoke an owning reader with a different selection under the same resource. Missing effect/retained-card variants are already assigned work; this finding instead identifies an accepted mismatched composition among existing interfaces.

**Required fix:** make each owning protected reader bind its requested source selection and resolved version/prefix to the consumed delivery. Derive the data read from that bound selection or compare it before loading/releasing content and protected diagnostics; checking only resource/action is insufficient. For latest issuer, resolve and pin the actual version, then record that version. Separate immutable commercial detail from association/balance/event output, or provide and consume the required exact finite-prefix sources for those fields. Unsupported combinations must refuse. Reuse the existing sink/authority machinery; add no team stamp, caller “verified” flag, view prerequisite to effects or new permission model.

**Parent regression and manual check:**

1. Extend the actual disclosure fixture with two issuer versions. Consume version 1, then request version 2 and latest through `readFinanceNativeIssuer`; require refusal or a separately consumed version-2 observation. Check sink contents, not merely a boolean success.
2. Consume invoice A and request invoice B through the real reader. Consume A, append a remap, and request current detail. Wrong selectors and unrepresented association data must refuse before result/error release; an exact original commercial read must remain recoverable.
3. For prefix-based readers, bind the actual sequence, known/effective cutoffs and represented output to the observation. A historical prefix cannot cover later rows. Exercise a held result and the next provider-input boundary, then perform explicit fresh-read recovery with a new admitted observation.
4. Keep tools unavailable until the real reader-to-sink integration and source-tagged provider-input retirement pass on Maxis. No DB, tool, provider or UI flow ran here.

## Kernel, candidate and country assessment

The following are source assessments, not test passes or additional findings.

| Area examined | Assessment at the pinned base |
| --- | --- |
| Strict intent and CAS/replay | The kernel reparses invoice/credit commands through mandatory full-facts schemas, detaches/freezes parsed intent and hashes action/version plus canonical JSON. Under the ledger lock it compares the original ledger/key, action, contract version, input hash and human/agent attribution before invoking domain preparation. Changed facts or actors collide; issuer/draft/correction checks follow replay. See [transaction.ts](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/api/src/services/finance-native-core/transaction.ts#L65-L124). |
| Original actor and response loss | Preparation retains the original opaque carrier; consumption rechecks after lock waits, before effects and before commit. The committed receipt survives a delivery failure. Recovery takes the ledger lock and uses the successor's current view authority without resubmitting the old command. Source receipts cannot be reconstructed from JSON or a later login; exact effect-result source variants remain withheld. |
| Lock/constraint order | Invoice issue takes draft-team then ledger locks; first issuer setup takes scope then ledger; other actions take ledger before domain work. SQL uses nonblocking guards to refuse a conflicting row-first writer, and deferred checks require event/effect/counter completeness. This is no proof of all future source/custody/policy lock interactions. The documented final policy/run/tool race belongs to section 16 and is not a new finding here. |
| Top-level transaction repair | The initial candidate defaults `writer_transaction_id` from `pg_current_xact_id()::text`, rejects a supplied different value and uniquely constrains ledger plus that full transaction ID. It no longer relies on tuple `xmin`; the Prisma field/index agree. See [column/index](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L23-L28) and [guard](https://github.com/UnlikeOtherAI/Nessie/blob/37660de36560fa645cba1f03c2a42e2455a7389d/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L224-L234). Source addresses the reproduced released-savepoint mechanism; corrected SQL execution, nested/released/rolled-back savepoints, spoofed-ID and new-transaction cases remain parent-owned. Do not inherit acceptance from the old candidate hash. |
| Reviewed source after waits | Issue evidence binds the exact saved revision/hash/preview, current issuer profile and full reviewed facts. Correction preparation loads retained original evidence, current issuer version, correction watermark and actual cumulative components. These helpers do not themselves establish current CRM/file/namespace source admission; the absent downstream writers must prepare outside locks and consume appropriate fences after waits. This is an assigned prerequisite, not a newly discovered bypass. |
| Economic debtor and capacities | SQL freezes economic debtor and requires initial association equality. Later association revisions do not change allocation eligibility. Source/destination matching uses original issuer/debtor/currency. Issued correction capacity is separate from allocation/reversal/refund capacity. Current-capacity SQL is not historical-prefix admission. The previously documented backdating counterexample remains an obligation for sections 02/04; the source readers refuse negative replay rather than clamp it. |
| Immutable financial history | Events allocate server sequence/known time separately from effective dates. Readers pin a read-only repeatable snapshot and filter document/allocation/reversal/refund events at all three boundaries. Included reversals alone deactivate allocations. Refunds consume source without another invoice reduction; remaps do not transfer obligations. Snapshot descriptors still need K02's actual read binding. |
| Full legal evidence and retention | Core evidence retains full parsed country input/result, dated issuer commercial profile, longest original/corrective floor, inherited hold and explicit preparation. The additive candidate requires matching evidence for every document and rejects update/delete or reduced required floor/hold. Floors are not deletion eligibility; later holds, unpaid CZ claim extension, byte retention and linked responsibilities remain section 07 integration. K01 is the remaining corrective content-binding objection. |
| GB/CZ fixes | UK standard VAT now requires dated `ukTaxPointBasis`; null/elected-basic refuse. CZ corrective event date provides retention context while recipient-effort recognition stays pending. Czech output labels reductions, and original quantity is distinguished from credited amounts. Unsupported regimes, foreign VAT and rounding-discordant partials still refuse. These are source dispositions of earlier findings, not a new official-law review or executed legal/PDF acceptance. |
| Renderer isolation | Fixed local font resources/hashes, escaped printable text, restrictive CSP, text-only PDF drawing and input/output/page bounds remain present. Frozen artifact persistence, mandatory typed legal-source consumption, issuer contact/register/event-date output and authenticated byte/range delivery are section 08 work. K01 must be fixed in the data/evidence boundary as well as any template. |
| Identity and independent authority | The inspected native models retain product commercial evidence and stable subject/agent/team references. No new UOA profile/membership authority, password store, default grant, Xero prerequisite, bank executor, customer send or public sharing path was found in this scope. Canonical policy, source and file admission remain required. |

## Brief and UI scope

This report adds no surface, telemetry, confirmation dialog or alternate workflow. The existing machine-only designation is deliberate. The required owning surfaces/doorways remain the native Finance home, issuer/series, saved-draft Issue, document Credit, settlements and outcome recovery, composed by their assigned owners. A schema, pure country acceptance or internal callback does not make those capabilities reachable or enabled.

Do not count the absence of wave-three UI/transport writers at this base as a new defect. Their independent permissions, seven-language copy, unsupported-path refusals, manual recovery and real user journeys remain completion work. There is no screenshot requirement for this report-only change, and no screenshot or visual approval is claimed.

## Parent handoff and verification limits

No exported product interface changes and no package/barrel/Turbo/locale wiring are introduced by this worker. Integrate this report only. Disposition K01 through the credit/evidence/artifact boundaries and K02 through the owning reader/access/source boundaries; coordinator assigns any shared seams. This worker has not contacted siblings or changed their ownership.

After fixes, use the focused catalog on reserved Maxis: core/ledger/rules/render for K01 and disclosure/read/core for K02, with the actual Turbo dependency path, exclusive migrated `clients_finance` database, exported `DATABASE_URL`, UTC/encryption settings and bounded compiler concurrency. Verify executed DB counts and zero unintended skips. Run worker before API where the shared test order requires it. PDF and relevant browser/native user flows remain separate manual evidence; UI suites stay local-only and never enter CI.

Worker checks are limited to checkout/base/status inspection, source/fixture review, hashing the three candidate files, report citation/scope checks and `git diff --check`. No install, build, Turbo/package/DB test, Prisma generation, server, browser, PDF/native execution or remote development/test workload ran. No test was authored. All proposed regression cases above are UNEXECUTED. Earlier foundation passes/failures are historical evidence from their named revisions, not results for this review base. No central acceptance or release claim changes.
