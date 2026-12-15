# Native Finance foundations: security and architecture review

The foundations do not enable a native financial operation at this revision. Keep issuance, credits, settlement writers, protected agent reads and learned outputs withheld. Two source defects need disposition before their affected paths are admitted: the SQL one-action guard does not account for savepoint transaction IDs, and credit rendering can present an original unit price beside a different credited amount without identifying it as original evidence. Neither is demonstrated as an enabled end-user vulnerability here.

This is a bounded source review for the coordinator. It is not PostgreSQL acceptance, a legal opinion, a delivery/retention certification, or end-to-end security approval. The next kernel, reader and disclosure work is absent from this base and is assessed as required integration, rather than reviewed as if implemented.

## Revision, custody and scope

- Date/host: 8 November 2026, Windows Minis.
- Assigned absolute worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-e169356c.
- Branch: t3/e169356c. Initial git status --porcelain=v1 was empty.
- Exact reviewed HEAD before any write: 04326aad9d217e0b3d147ddd325bed2319a2ab0a.
- Origin: ssh://git@build1-rafiki270/UnlikeOtherAI/Nessie.git. No upstream existed initially; the report commit is pushed with its own upstream.
- Only this report is changed. No product, source, configuration, canonical migration, acceptance or release-audit file is changed.
- Ledger SQL candidate SHA-256: 938a9ce22bc081c71873a16950b61d835ffd95192d9b33c320479b6f45124451.
- Policy enum candidate SHA-256: b6bfd128b5d1c42ca2e5f771a6468803d8bc88139c217174d00d3ada1f7abd1d.

Both SQL files remain candidates outside canonical migration history. The coordinator's reported execution of 750 migrations and 13 native tables, and the 321 unrelated whole-schema differences, do not establish native drift or invariant acceptance. This worker did not observe the Maxis native-foundations-5 result and assigns no pass to it.

Instructions read: applicable AGENTS.md; native-build.md, native-wave2.md, architecture.md, implementation.md and operations.md; the native ledger/access/rules/render and Finance authority guides; the frozen assessment guide; the Clients–Finance focused catalog; testing and build-and-release standards; relevant disclosure rules and the GB/CZ annex. The local Unslop skill was read at C:/Users/ondre/Projects/nessie-skills/skills/unslop/SKILL.md. No UI was changed. ChatterBox was unavailable; no registration, inbox or reservation result is claimed.

All source citations below refer to the reviewed HEAD. Links pin that revision; later fixes require a new disposition and runtime evidence.

## Findings requiring source disposition

### F1 — The one-action-per-transaction guard overlooks savepoint inserts

**Priority:** resolve before accepting the candidate's transaction invariant. **Class:** latent candidate-storage defect; no native writer is enabled. **Evidence:** [candidate lines 226–229](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L226), [deferred validation lines 426–443](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L426).

The guard finds an earlier operation only when its tuple xmin equals pg_current_xact_id() cast to xid. PostgreSQL tuples inserted in a subtransaction can retain that subtransaction's xmin after RELEASE SAVEPOINT; pg_current_xact_id() identifies the top-level transaction. Releasing a savepoint does not make those identifiers equal. A subsequent operation in the same outer transaction can therefore evade the intended comparison. The existing bigint-to-xid wrap correction does not address this distinction.

This matters beyond the prose claim. Deferred capacity validation inspects the final transaction state, not each intermediate event prefix. If multiple actions enter one transaction, an intermediate credit event can carry the wrong cumulative tax delta while later actions bring the final totals back into agreement. Immutable sequence-based readback would then expose evidence that was never independently valid at that prefix.

**Required fix:** use a guard that identifies the owning top-level transaction across subtransactions, with rollback-safe state, or enforce the invariant through an equivalent database mechanism. Do not use a caller-controlled flag/GUC as authority or merely change the xmin cast. If the design instead permits multiple actions, it must validate every resulting event prefix and explicitly revise the contract; removing the guard alone is insufficient.

**Exact parent reproduction, unexecuted here:** under READ COMMITTED and the required ledger lock, create one complete valid series.create operation/root/event inside SAVEPOINT a; release it; attempt a second complete action inside SAVEPOINT b; release and commit. The second action must refuse and leave no accepted second event or counter increment. Also exercise a rolled-back first savepoint followed by one legitimate action, nested/released savepoints, and ordinary two-action insertion. For credit-prefix coverage, use original net 0.03/tax 0.01 and attempt first net 0.01/tax 0.01 followed by net 0.01/tax 0.00 in one outer transaction: the incorrect first prefix must never commit. The authored ledger suite has no SAVEPOINT case. Preserve any failing receipts/events and logs in the isolated test database; do not edit them away.

The defect is established by the transaction-ID comparison in source; its PostgreSQL reproduction and final repair remain the coordinator's responsibility. This review does not claim a database exploit was executed.

### F2 — Credit output can label original unit prices as the credit's own prices

**Priority:** resolve before admitting customer credit output. **Class:** latent renderer integrity defect, not executable HTML or financial mutation. **Evidence:** [credit fixture lines 47–57](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/test/finance-native-render.test.ts#L47), [snapshot validation lines 59–66 and 83–102](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-render/validate.ts#L59), [display lines 86–99](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-render/content.ts#L86).

The committed credit fixture changes the accepted net/tax/gross to 10.00/2.10/12.10, while retaining the invoice content's quantity 1, unit price 100 and discount 0. The renderer accepts that composition: it checks component conservation, identities and upper bounds, but not the relationship between those displayed commercial inputs and the credited basis. The credit Lines section prints Unit price: 100 CZK beside Credited net: 10.00 CZK. The separate original-versus-credit table does not identify that first price as an original price. The later tiny-credit fixture has the same inconsistency.

This expected output follows directly from the fixture and template; no PDF or browser was run in this review. The renderer intentionally does not recalculate historical tax, which is correct. That does not make two differently based amounts safe to label as the same line's price evidence.

**Required fix:** define one coherent accepted credit display contract. Either provide and validate the reduction's own quantity/price/discount basis, or explicitly label retained original inputs as original and render credited net/tax as separate reduction evidence. Use the immutable original and accepted correction evidence; do not use current CRM/issuer data or today's tax recalculation to repair it. The future persisted adapter must bind that display to the same accepted credit and render commitment.

**Exact parent verification, unexecuted here:** retain the 100-to-10 fixture and the tiny-credit case; inspect both printable HTML and extracted/visually rendered PDF. Require an unambiguous original-versus-credit price basis, unchanged exact totals, and original line/component references in machine evidence. Add a malformed invoice composition case as well, so a trusted-snapshot adapter cannot silently join an accepted calculation to unrelated commercial inputs. This is a test of truthful output, not permission to issue the fixture.

## Authority assessment at the pinned base

### Human identity and selected-team boundary

[finance-native-access.ts](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-access.ts#L77) snapshots the original actor/tenant/routing values while preserving the private carrier through object spreads. [actor-human-authority.ts](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/packages/runtime/src/actor-human-authority.ts#L5) binds a private Symbol to the app-owned admission and scope. JSON/Zod or public UUIDs cannot recreate it. Re-preparation uses the original factory before locks; consumption refuses carrier/scope mismatch and receipt expiry. The native rule context's operationId is an effect reference, not a fabricated human receipt.

[requireFinanceHumanAccess](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-authority.ts#L31) derives roles from consumed canonical entitlement, checks the selected team and retains the existing platform-superAdmin pilot condition. The pilot condition is an additional restriction, not a policy bypass. Native resource/action policy still applies. UOA-bound admission does not read local membership rows as authority; unbound local installations retain their existing active membership path. The new ledger models retain stable actor/subject references and commercial issuer/document facts, not UOA email, avatar, password, membership or a second org hierarchy.

The shared [UOA admission](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/packages/runtime/src/uoa-human-admission.ts#L181) uses bounded in-memory entitlement decisions and locks original custody on consumption. Remote-only changes can remain within its absolute, at-most-60-second decision window; this is not instantaneous upstream revocation. Native services must not extend that deadline to release an old result. No additional identity cache or mirror is warranted.

### Policy, tools, runs and approval are separate decisions

The native helper removes ambient project/channel/tool scopes for business policy and evaluates the exact native resource/action independently. It does not require Xero/books or invent a view grant for every write. Owner/admin role bindings remain subject to canonical deny-overrides policy; neither role gains another team's data.

For delegated work, [lines 113–135](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-access.ts#L113) check a current running, uncancelled/unpaused run; immutable authorizationOrigin; owning channel/team; live agent/team; exact explicit tool grant; and the actual agent's own policy without sponsor roles. Caller-supplied IDs select records to compare, not authority. The service actor path and unsupported external-agent credentials refuse. The original actor identity remains attribution.

Conditional approval currently refuses with approval_required. No raw actor approval field satisfies business admission. The missing verified consent/card adapter is a withheld capability gap, not an approval bypass. Future integration must bind the real decision to exact action, canonical intent/hash and run lineage and consume it once through existing approval machinery. Do not add a Finance approval queue or blanket confirmation to every operation.

### Preparation, transaction use and protected release

The helper prepares outside locks and its consume method performs no remote admission refresh. [withFinanceNativeRead](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-access.ts#L142) rechecks before work and at both success and failure delivery. The native guard emits only structural errors. These are useful internal boundaries; there is no owning financial transaction in this base that proves they are called after every wait, immediately before effects and before commit.

The next kernel must settle the local revocation race explicitly. Native consume queries policy, run status and tool policy using ordinary reads; it does not itself lock those rows or fence a grant/run generation. Repeating consume narrows a race but does not serialize a policy deletion or cancellation immediately after the final check with commit. Custody FOR SHARE already has stronger transaction behavior. Exercise a barrier after the last policy/run read and before mutation/commit, then revoke/cancel on another connection. Define which operation wins through the canonical admission protocol, using shared locks or a supported generation fence with consistent lock order. Do not claim this helper alone provides that protocol. This is assigned kernel integration, not a demonstrated enabled writer flaw.

A committed effect and its delivery are separate. If the final output check fails, preserve the receipt and immutable effect. A newly admitted same-original attempt may recover; an independently healthy login must not release an old revoked attempt. A successor can perform currently authorised read-only recovery under their own attribution, without replaying the original writer's identity or key as a new effect.

## Ledger invariants and their limits

The [13 Prisma models](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/prisma/schema.prisma#L16670) and candidate expose a selected-team ledger with restrictive foreign keys. Effect links include ledgerId. Binding references are checked against the ledger's org/team. UUID possession does not authorise a record, source, attachment or operation. Source retirement, CRM field visibility and file access remain canonical service checks; the SQL reference function does not establish those facts.

The following protections are present in source, with actual PostgreSQL acceptance still unclaimed here:

| Invariant | Source assessment and required integration |
| --- | --- |
| Key/hash/original actor | Unique ledgerId/key spans all actions and actors. A uniqueness error alone is not authenticated idempotent replay: the kernel must look up the original receipt under the ledger lock, compare action, version, canonical parsed-intent hash and original human/agent attribution before stale-revision checks. A changed actor/action/hash is collision; a successor's authorised readback does not transfer write authority. |
| One source draft | Unique source_draft_id fences every saved revision and operation key, in addition to the immutable source revision FK. The authored case changes the saved draft revision and expects another issue to fail without consuming a number. A second invoice needs a distinct draft; correction uses credit. |
| Number/evidence immutability | Documents/components/associations/operations/events refuse updates/deletes. The locked series assigns numbers and advances its counter transactionally; deferred checks reject unexplained gaps. The counter rolls back on failure. No number or render should escape before commit. F1 remains a transaction-boundary objection. |
| Lock order | Invoice issue must acquire the existing draft-team advisory lock, then native ledger lock, then rows; other native actions take native lock before rows. READ COMMITTED is enforced, and a row-first busy writer refuses 55P03. The kernel must include custody, binding, grant/run and configuration locks in one audited order and retry only in a new transaction. |
| Credit capacity | Original line/component IDs, cumulative positive net/tax capacity and proportional rounding are checked independently of allocation/refund. Issued-credit reversal is absent. The storage calculator can accept a generic tiny partial that GB/CZ rules refuse; that is deliberate layering, so the actual credit service must admit both rules and capacities. |
| Debtor versus remap | Economic debtor remains immutable. Initial association equals it; later reviewed associations append revisions. Allocation compares original debtor, issuer, currency and native source/destination, not the latest CRM association. Third-party payer is independent of beneficiary/debtor. |
| Refund versus invoice due | Only active payment/credit allocations reduce due. Refunds consume available source and do not reduce invoice again. Full credit 120 after paid 50 can allocate 70, leave 50 credit and separately record an observed refund. Refund/allocation reversal does not restore correction capacity. Manual refund evidence does not execute a bank payment. |
| Duplicate evidence | Manual sourceKey is unique in its receipt/refund kind independently of the operation key. Byte hashes, names and matching amounts cannot prove commercial identity. Optional mirrors/imports stay off until canonical correlation and single-writer ownership are supported. |
| History | Server-known sequence/time and effective dates are retained separately. Reader replay must pin throughSequence and include reversals only inside the same known/effective event set. A future reversal cannot erase an earlier balance. No native reader at this base establishes these results. |

### Historical backdating is explicitly not admitted by current-capacity checks

[Candidate lines 406–423](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-ledger.sql#L406) validate current active allocations/refunds and elementary date ordering. They do not validate every affected effective-time prefix. This is documented and assigned to the next kernel, not a newly enabled vulnerability.

A concrete acceptance case: invoice and receipt each 120; allocate 120 effective 1 November; reverse effective 10 November; later attempt another 120 allocation effective 5 November. Current totals permit the second allocation, but replay from 5–9 November consumes 240. A refund effective 5 November after that later reversal can similarly overdraw historical source capacity. The kernel must refuse unsupported backdating or prove every affected source/destination interval under the same transaction lock. Do not clip a negative historical result to zero, silently change the date or erase old events. Readers must preserve both effective and as-known meanings.

## Legal, commercial-profile, retention and customer-availability evidence

The pure rules correctly restrict their version to supported 2026 domestic completed GB Ltd/CZ s.r.o. B2B cases. They refuse foreign VAT without supported local-tax policy, unsupported tax regimes, and rounding-discordant partial credits. Non-VAT currencies remain independent of country. Generic money is unchanged. Accepted evidence still has issueReadiness: unavailable and requires current service admission, a real correction service and ledger/retention admission. Its operationId and hashes are references/commitments, not proof of supply or human authority.

The storage/configuration contracts cannot yet reproduce all accepted legal inputs. [Issuer configuration](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/packages/schemas/src/finance-issuer.ts#L25) contains basic commercial identity, country/currency and policy references. It does not contain the dated VAT/legal profile, issuerContact, Czech register/responsibility reference, accepted supply/tax-point facts, recipient agreement, accounting/VAT periods, retention floors/holds or actual availability evidence. The native document retains content/calculation/policy references/evidenceHash, but not the complete original native rule input and result. A hash cannot reconstruct them for later credit validation or legal output.

This is a known withheld evidence-storage gap assigned to the next kernel. Persist the exact accepted product commercial facts, legal-rule input/result, provenance and versions alongside the actual operation; retain original and corrective contexts separately. Do not obtain issuer details from the UOA team label or save human profiles. Changing the issuer commercial configuration later must not change issued evidence or resurrect a retired CRM binding.

No retention/hold service, original-byte preservation/export/backup proof, erasure impact process or retention admission is established here. The computed GB/CZ dates are minimum floors, not deletion permission. Blanket SQL immutability does not prove legally sufficient retention, accessible originals or lawful erasure handling. Minimum floors and holds must survive storage and recovery; namespace teardown must preserve duplicate barriers and uncertainty under the applicable policy. The temporary-intent 30-day default is not the legal lifetime of issued evidence.

[Issue preflight](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-rules/issue.ts#L101) expressly requires customer availability/transmission. Planned availability equal to the issue date and a prepared PDF do not prove that event. An issuer's own download is not customer availability. No live availability/transmission service or evidence workflow is present; no email, portal or public share should be invented to fill the gap. The next owner must represent prepared/authorised evidence separately from actual accepted customer availability and retain failed/unknown attempts. A failed delivery never permits another invoice or recycled number. The independent country reviewer owns further legal interpretation; this review does not certify it.

## Renderer and protected output

The renderer reads fixed local packaged Noto font paths, verifies their two pinned hashes, embeds subsets and accepts no input asset URL/path. PDF draws text only. HTML escapes commercial values and carries a fixed hash-bound stylesheet CSP with resource classes disabled. Controls/bidi overrides and remaining combining marks refuse; input/output/page limits exist. Structural render errors do not include raw commercial input, credentials, file paths or provider diagnostics. Metadata excludes actor profiles and commercial names. No active-content or remote-resource source path was found in these modules. F2 concerns truthful display, not script execution.

Those properties do not admit byte delivery. There is no native document/FileService snapshot adapter, persisted render attempt/receipt or authenticated byte/range route at this base. The parent must bind immutable document version, renderVersion, canonical input hash, exact bytes and output hash to the same authorised source. Missing font recovery must retry that render, leaving the accepted document and number intact. An HTML alternative is a distinct format, not a successful PDF receipt. Packaged production runtime/font/license availability and visual layout remain unverified by this review.

For each new preview/download/range/reopen/queued delivery, recheck current selected-team Finance/file authority. Do not turn hash possession, a storage key or old capability URL into a grant. Apply private/no-store handling appropriate to protected responses, safe filename/content disposition and nosniff; sandbox inline printable HTML through the existing document surface. Test revoked requests, held success/error delivery, stale range requests and missing-font recovery. Already delivered copies cannot be retracted, and a stream admitted before revocation must be described as prior delivery rather than claimed erased.

## Source disclosure and future actual doorways

[Native source delivery currently refuses](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-native-access.ts#L51) for agent/tool contexts before protected read work. This is necessary: [AdmittedSourceVersion](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/worker/src/run/execute/disclosure-basis.ts#L46) has no native Finance source/version kind, and [context reauthorisation](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/worker/src/run/execute/context-source-authority.ts#L78) has no corresponding Finance policy/source recheck. Merely extending the enum would be unsafe: unhandled non-knowledge kinds currently continue through that loop. Exact source retirement and authority resolution must land together.

Business consume success must not release amounts, filenames, receipts, hidden counts, error details or previews into an agent context. The next disclosure owner must represent the exact document/version and policy lineage, register it before any content enters ConsumedSourceSink, and reauthorise it through checkpoints/restart/delegation, streaming, result readback and the next model boundary. No team stamp, boolean, fabricated requester, fake knowledge version or empty sink substitutes for that contract. Missing representation must retain the existing refusal.

A live authorised person's requested share can become the destination room's own content under the existing standard; do not add blanket approval or source-filter legitimate prior room history. Scheduled/sponsored/delegated work has no live requesting person and remains limited to its destination audience. Independently protected artifacts still reauthorise on reopen. The maximum 30-second visible-view lease and foreground revalidation are separate UI work and do not follow from a server receipt's deadline.

No native financial reader, kernel or actual user doorway is present in the searched API/worker/admin source. The required future surfaces are concrete:

| Capability | Owning surface and contextual doorways to verify after implementation |
| --- | --- |
| Issuer configuration | Selected-team Finance settings, reached from the saved draft's blocked issue state. |
| Issue and outcome recovery | CRM-linked saved draft → issue review → immutable invoice detail/receipt; response-loss retry from that draft and Finance Activity → Needs attention. |
| Correction | Invoice detail → supported full/partial credit → credit detail; reachable before issue enablement, with unsupported partial recovery preserving the request. |
| Settlement/allocation/refund records | Invoice/client Finance context and the shared settlement view; source capacity and separate observed outflow evidence, without bank execution. |
| Private document output | Invoice/credit detail → authenticated preview/download/range; source/current-access failure and same-document render retry. |
| Native read/schedule | Shared Finance inventory/client-filtered views and saved run/source drill-through; complete native coverage must not claim complete external books or resolved dispute partitions. |
| Agent parity | The same canonical services under actual human/run/tool/source authority, only after the source adapter and protected output are supported. |

These are required delivery locations, not a request for duplicate screens or unsupported disabled controls. UI owners must use the existing navigation/design system and verify changed states locally/headless. There is no native app change in this report that warrants an app build or installation.

## Frozen statistical assessment

The statistics code computes evidence rather than trusting confidence claims: exact bigint money; debtor-wide multiplicities shared over time; prespecified circular weekly blocks; paired portfolio errors recomputed inside each draw; horizon-specific support; frozen seeds/method hashes; conservative finite-resampling ranks; and a Wilson envelope against degenerate coverage. Missing support/intervals and the 40,000,000-term per-cell budget withhold computation rather than silently reduce repetitions. The method's eight-effective-block floor is a reviewed choice, not proof of independent support; debtor labels cannot prove independent businesses or stationary dependence.

[Assessment initialization](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-forecast-admission/index.ts#L25) fixes inference/promotion to unavailable, and [cell results](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/04326aad9d217e0b3d147ddd325bed2319a2ab0a/api/src/services/finance-forecast-admission/metrics.ts#L94) always retain admission: withheld, even when numerical gates pass. Learned timing/risk and pipeline remain unsupported. No path here converts computed evidence into serving authority.

The boundary comparison accepts trusted-server snapshots but cannot authenticate its verified booleans or prove complete native labels. Native event/label adapters, training-use authority, an immutable campaign/untouched-holdout registry, source/model/baseline provenance, real mature history, retained artifacts and delivery revocation remain absent. Those are already-withheld capability gaps. A caller fabricating a boundary cannot use this module to enable inference. The independent statistical reviewer owns methodological adequacy; numerical reproducibility and a passing synthetic fixture alone cannot grant promotion.

## Parent verification and disposition handoff

No package/Turbo suite, database, install, generation, build, server, browser, native job, PDF rendering, live financial effect, bank execution, customer message or production action ran here, locally or by SSH. No test was authored outside the report-only scope. Source reads, Git inspection and candidate hashing ran through Node fs/execFile because exec_command was denied with Access is denied. No application dist was used.

The existing focused tasks are registered in the catalog: test:finance-native-ledger, test:finance-native-access, test:finance-native-rules, test:finance-native-render and test:finance-forecast-admission, with their documented schemas/API filters. Parent execution must use the reserved Maxis run, an exclusive migrated clients_finance DATABASE_URL, TZ=UTC, the hosted test encryption ring and local force/cache discipline. An absent URL or skipped DB case is not verification. The two findings require additional focused cases in their normal existing package discovery; this report adds no shared wiring.

The coordinator's source dispositions should record F1/F2 separately from the planned gaps, identify the fixing revision and cite the actual result. In addition to the candidate/baseline drift comparison and existing suites, the decisive new cases are:

1. F1 savepoint and invalid-credit-prefix reproduction/repair, preserving rollback/number/sequence evidence.
2. F2 coherent credit price-basis output in HTML and PDF, including first/continuation/final pages where changed.
3. Real two-service overlapping same-key replay; changed hash/action/original actor collision; same draft across revisions/keys; response loss after commit; output denial without lost receipt.
4. Under-lock custody withdrawal/expiry plus final-check policy/run/tool revocation races, with overlap proved by barriers and no remote preparation under locks.
5. Effective/as-known historical allocation/reversal/refund cases, original debtor versus reviewed remap, and cross-team/source/currency refusal without altered rows.
6. Persistence/readback of full legal input/result and dated commercial profile, retention floor/hold and availability evidence, followed by correction/render after current issuer/CRM data changes.
7. Real authenticated preview/range/reopen and retained agent-context source revocation only after those interfaces exist. Preserve live requested-share versus unattended-destination behavior.

The exact source pin and candidate digests above bound this report. Heavy runtime/manual verification, canonical migration admission, finding dispositions and final release decisions remain with the coordinator. No central acceptance item is completed by this document.
