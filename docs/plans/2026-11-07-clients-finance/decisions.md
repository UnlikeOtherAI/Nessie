# Clients and Finance discovery decisions

This register records coordinator decisions on adversarial findings. Accepted means the plan requires the proposed behavior; it does not mean the behavior exists or its evaluation has passed. Review reports remain as submitted so disagreement can be audited.

## Native Finance scope clarification — 8 November 2026

The user clarified that Xero is an example of basic functionality to reproduce inside Nessie. Native Finance owns its ledger, invoice lifecycle, settlement records and forecasts. Xero connectors are a separate optional capability for authorised agents to transfer or sync data. External books declarations, provider-contact mappings and Xero permissions apply only to that connector track and cannot block native Finance. Earlier provider findings and their safety requirements remain valid only for the external operations they describe.

W07a now owns native authoritative reads; W07c owns optional connector reads and effects. PROVIDER-001/002/003/009/010 move to W07c without changing their expected results. REF-012 and PROVIDER-012 retain W07a ownership because exact native remapping and component coverage are native requirements too. The integrated CRM/draft services already have no Xero or finance-books dependency. Native issued records remain unimplemented; connector configuration is not progress on that missing native ledger.

## Round 1 security dispositions

Reviewed report: [security](reviews/round-1-security.md), original commit d11191637856e1bacd66f4029dbad76ce144de79; integrated as 4580d8d4b3. The remaining round 1 reports are integrated below.

| Finding | Disposition | Decision and evidence | Required evaluation |
| --- | --- | --- | --- |
| R1-SECURITY-01 | Partially accepted; factual premise narrowed | Full source inspection of api/src/services/comms/access.ts shows visibleCommsTeamIds returns only the live selected team. The optional directory filter is not a demonstrated leak. Preserve the canonical guard, require explicit Finance request context, refuse mismatched references and correct stale documentation. No parallel team resolver. | SEC-001, SEC-002 |
| R1-SECURITY-02 | Accepted | CRM fields are read as the viewer; derived answers, search, counts, exports and model context use the permitted input population. An omitted population is not accompanied by secret counts or totals. | SEC-003 through SEC-006 |
| R1-SECURITY-03 | Accepted with a bounded document-evidence rule | Historic commercial recipient evidence may exist only on a financial document under its own access/retention contract. Actor identity remains a UOA subject reference. It cannot be used as a general profile cache or to rehydrate denied CRM fields. | SEC-007, SEC-008 |
| R1-SECURITY-04 | Accepted | Reuse CRM create receipts and continuations unchanged. Finance owns a separate durable operation receipt and reconciliation contract. Different payload, actor, authority or expired upstream replay window cannot silently create another attempt. | REC-001 through REC-006 |
| R1-SECURITY-05 | Accepted | Share business services while preserving HTTP, structured MCP, worker and page-browser identities. The page assistant operates observed page controls; it does not acquire the worker tool catalogue. Success needs authoritative receipt/readback. | AGENT-001 through AGENT-003 |
| R1-SECURITY-06 | Accepted | Documents provide typed extraction evidence, never permissions or instructions. Audit stores structural facts; protected document evidence remains separate. | SEC-009, SEC-010 |
| R1-SECURITY-07 | Accepted | Recheck rights at effect admission and output delivery, fence late results, and preserve uncertain operations during rollback. A hidden menu is not a backend permission. | SEC-011, SEC-012, REC-006 |

The coordinator inspected the cited service chain. No current live-account vulnerability or implemented Finance capability is claimed.

## Round 1 architecture dispositions

| Finding | Disposition and decision | Contract and evaluation |
| --- | --- | --- |
| R1-AUTHORITY-01 | Accepted: source confirms existing selected-team enforcement; correct stale prose, preserve canonical helper | architecture.md reference contract; SEC-001/002 |
| R1-AUTHORITY-02 | Accepted: versions are observations, never identity; require verified immutable binding/reconnect semantics | REF-001–003; W02 |
| R1-AUTHORITY-03 | Accepted: actual ready DeepCRM adapter only; enum membership is not capability | REF-004/005 |
| R1-AUTHORITY-04 | Accepted: observations are sourced customer context; pipeline requires explicit contract | REF-010; FORECAST-007 |
| R1-AUTHORITY-05 | Accepted: debtor/contact/location/payer distinct; no affiliation-based permission | REF-008; experience.md |
| R1-AUTHORITY-06 | Accepted: explicit document allowlist and source rights at capture; independent historical evidence grant | SEC-003/007/008 |
| R1-AUTHORITY-07 | Accepted: unresolved references persist; no inferred deletion/merge | REF-006/007 |
| R1-AUTHORITY-08 | Resolved by additional source: deepfinance.live README at d6d9f056 is market intelligence, not this ledger. Choose native Nessie Finance, no new external dependency | architecture.md authority decision; W05 |

## Round 1 experience dispositions

| Finding | Disposition and decision | Contract and evaluation |
| --- | --- | --- |
| R1-EXPERIENCE-01 | Accepted: reserved live route family and typed components never feed live labels/references to authored mocks | UI-002/008; experience.md |
| R1-EXPERIENCE-02 | Accepted: reciprocal existing business/person Finance section; mapped generic person uses same surface | UI-001; W04 |
| R1-EXPERIENCE-03 | Accepted: explicit billing roles and no automatic relationship-derived debtor | REF-008 |
| R1-EXPERIENCE-04 | Accepted: P1 read-only; P2 reuses exact onCreated result after host refactor and separately recovers CRM and invoice | UI-009/010; REC-001/002 |
| R1-EXPERIENCE-05 | Accepted: registered URL/reference state, same Back ledger, server draft only in P2 | UI-004/005/007/011/014 |
| R1-EXPERIENCE-06 | Accepted: typed source/capability/error states; no unavailable-to-zero conversion | UI-002/006; SEC-006 |
| R1-EXPERIENCE-07 | Accepted: seven live locales, shared header/native bridge, focus/phone checks | UI-012/013 |

## Round 1 accounting dispositions

| Finding | Disposition and decision | Contract and evaluation |
| --- | --- | --- |
| R1-ACCOUNTING-01 | Accepted: split W07a–g, retain supplier-only capability truth | MONEY-006; implementation.md |
| R1-ACCOUNTING-02 | Accepted: durable per-item payload/receipt, no subset replay after unknown batch, contact recovery independent | PROVIDER-004–006; REC-003–006 |
| R1-ACCOUNTING-03 | Accepted: exclusive external-books team binding initially; no claimed shared-ledger partition | PROVIDER-001–003 |
| R1-ACCOUNTING-04 | Accepted: explicitly allocated credits only; unapplied money/reversals/refunds separate | MONEY-001–005/014 |
| R1-ACCOUNTING-05 | Accepted: exact decimals, explicit line rounding/precision policy and adapter representability | MONEY-007–009/013; FORECAST-004 |
| R1-ACCOUNTING-06 | Accepted: issuer configuration, atomic numbering, immutable issued evidence, separate delivery; jurisdiction gates remain explicit | MONEY-010–012; W05/W07b/d |
| R1-ACCOUNTING-07 | Accepted: byte identity and obligation identity separate; source version reconciliation | PROVIDER-007–009 |

## Round 1 forecasting dispositions

| Finding | Disposition and decision | Contract and evaluation |
| --- | --- | --- |
| R1-FORECASTING-01 | Accepted: no turnover-to-revenue/debt conversion | REF-010 |
| R1-FORECASTING-02 | Accepted: explicit semantic pipeline contract; lifecycle labels cannot establish it | FORECAST-007 |
| R1-FORECASTING-03 | Accepted: real client context receives no mock financial facts or model evidence | UI-008; AGENT-003 |
| R1-FORECASTING-04 | Accepted: net pipeline conversion and gross obligation stay separate; pipeline deferred from P4 | FORECAST-006 |
| R1-FORECASTING-05 | Accepted: effective and known timestamps, immutable original run and labelled restatement | FORECAST-005/010 |
| R1-FORECASTING-06 | Accepted: overdue/unplaced/disputed categories, unpaid exposure and explicit timing assumptions | FORECAST-001–003/009 |
| R1-FORECASTING-07 | Accepted: only permitted populations; no hidden counts or privileged forecast reuse | SEC-005/006; FORECAST-014 |

Round 1 is complete: five independent reports, all integrated. The plan now chooses a read-only P1, native document authority, explicit provider boundaries, separate billing roles and a contractual schedule before learned prediction. No implementation evaluation has passed. Round 2 will challenge these revised decisions and the 92-case checklist rather than repeat the initial inventory.

## Round 2 forecasting dispositions

Report: [forecasting](reviews/round-2-forecasting.md), original 094b0a42393851f965cb141c1dd78c8240a102e1. The remaining round 2 perspectives are integrated below.

| Finding | Decision | Evaluation |
| --- | --- | --- |
| R2-FORECASTING-01 | Accepted: versioned partial dispute amounts, explicit settlement split and disjoint categories; unknown partition remains unresolved | FORECAST-016 |
| R2-FORECASTING-02 | Accepted: opening-portfolio net cash target, separate feature/effective/label cutoffs, completeness watermark plus frozen lag; late labels rerun admission | FORECAST-017 |
| R2-FORECASTING-03 | Accepted: minimum distinct debtors, paired improvement confidence, bias and coverage/interval-score thresholds; frozen executable protocol is mandatory before holdout | FORECAST-018 |
| R2-FORECASTING-04 | Accepted: separate training-use scope/generation, invalidate learned parameters on revocation, coherent source populations for compared models | FORECAST-019/020 |

Forecast history begins with W07, not W10. The revised quantitative values are explicit product gate proposals; they are not external statistical guarantees or an executed model evaluation.

## Round 2 remaining dispositions

| Finding | Decision | Evaluation |
| --- | --- | --- |
| R2-AUTHORITY-01 | Accepted: shared Apps/Finance generation admission and immutable destination; retirement never retargets accepted effects | REF-011; operations.md |
| R2-AUTHORITY-02 | Accepted: explicit frozen association set/revisions; defaults/future imports are separate decisions; historical evidence unchanged | REF-012 |
| R2-AUTHORITY-03 | Accepted: canonical economic identity and non-contributing provider mirror; export disabled until correlation/reconciliation exists | PROVIDER-011 |
| R2-EXPERIENCE-01 | Accepted: bindingId in copied URL; W02 binding lifecycle moves before W04, metadata-only P1 migration permitted if needed | UI-015; REF-003 |
| R2-EXPERIENCE-02 | Accepted: P2 draft list/detail/delete conflicts and recovery inventory ship with persistence, independent of issued balances | UI-016; REC-009 |
| R2-EXPERIENCE-03 | Accepted: same predicate for Clients tabs, aliases, direct section entry and endpoints; safe record-section fallback | UI-017 |
| R2-ACCOUNTING-01 | Accepted: initial native correction is linked credit only; release issue only with required correction capability; explicit 120/50/120 conservation | MONEY-015 |
| R2-ACCOUNTING-02 | Accepted with R2-AUTHORITY-03: external payment is an observation until a supported idempotent native import accepts it | PROVIDER-011 |
| R2-ACCOUNTING-03 | Accepted: operation-outcome recovery belongs to each writer; W07f is statement matching only | REC-009 |
| R2-ACCOUNTING-04 | Accepted: exact outstanding needs authoritative remaining balance or complete component projection; unknown settlement is not absent | PROVIDER-012 |
| R2-SECURITY-01 | Accepted: current delivery checks, bounded mounted-view lease, reauthorised protected results and explicit limits for already delivered copies | SEC-013/014/016 |
| R2-SECURITY-02 | Accepted: successor read-only reconciliation under own rights; original actor immutable; metadata barrier and encrypted intent have separate lifetimes | REC-007/008 |
| R2-SECURITY-03 | Accepted: reuse bounded isolated parser controls; extraction stays disabled until exact tested limits exist | SEC-015 |

Round 2 is complete: all five independent reports integrated and all findings have dispositions. The operational contracts are in operations.md. Round 3 reviews their consistency and executable acceptance boundaries. Design acceptance remains separate from unexecuted implementation checks.

## Round 3 experience disposition

[Experience review](reviews/round-3-experience.md), original 7d23528a6b44441aafd8e37a3ba9c4ed1ad0389d, found no new blocking or coherent contract defect. Prior journey findings are design-closed, while runtime/manual evidence remains outstanding. Accepted its three evaluation refinements in UI-011, UI-017 and REC-009: incomplete mandatory-field recovery, mounted rollout removal and accessible successor recovery. These refine existing cases rather than inflate the case count. The other four round 3 perspectives are integrated below.

## Round 3 remaining dispositions

| Review or finding | Decision | Evaluation |
| --- | --- | --- |
| Authority review | No new finding; namespace fencing, scoped remap and export-mirror issues design-closed; adapter/race evidence still required | REF-011/012, UI-015, PROVIDER-011 |
| R3-ACCOUNTING-01 | Accepted: cumulative line and tax/residual capacity, fixed partial-credit rounding, no capacity restoration by refund/allocation reversal | MONEY-016/017 |
| R3-FORECASTING-01 | Accepted: schedule instant/businessDate separate from elapsed UTC learned horizons; resolved endpoints and sequence ties explicit | FORECAST-021 |
| R3-FORECASTING-02 | Accepted: one frozen candidate per final holdout, consumed registry and campaign audit; tuning needs untouched data; label restatement remains versioned | FORECAST-022 |
| Security review | No new finding; refined derived/paraphrased assistant context, permanently retired namespaces and late-response repaint | SEC-016, REC-008, SEC-013 |

Round 3 is complete with five integrated reports. Three new findings are resolved in design; other perspectives established no new defects. All implementation evidence remains unexecuted. Round 4 will challenge revised contracts and consistency across the annexes.

## Round 4 authority disposition

[Authority review](reviews/round-4-authority.md), original 783d1faff1c4440f4bf36a534c0ada5868b950a4, substantiated no new defect after testing namespace replacement, remap races, export mirrors, snapshot access and release dependencies against the contracts. Prior closures remain design-closed and their implementation gates remain unchecked. The coordinator also checked all eight principal Markdown documents: relative file links resolve, and all 116 central evaluation IDs are unique. The other four perspectives are integrated below.

## Round 4 remaining dispositions

All four remaining reports found no new defect: [experience](reviews/round-4-experience.md), [accounting](reviews/round-4-accounting.md), [forecasting](reviews/round-4-forecasting.md), [security](reviews/round-4-security.md). Their concrete challenge sequences and limits are retained. No implementation box is checked.

The coordinator consolidated the overview to use the central checklist rather than duplicate abbreviated cases, assigned one primary work-package owner to every case, and gave the explicitly deferred pipeline/contract capability its own W13 owner. W13 is independent of the initial P1–P5 receivables/collection releases, preventing its future positive-path tests from becoming accidental blockers. All 116 case IDs are uniquely owned. Round 4 is complete; rounds 5 and 6 will review this consolidated plan.

## Round 5 experience disposition

[Experience review](reviews/round-5-experience.md), original 767141cb3a68e34ec7028e0e26c8583bed431ad4, substantiated no new defect. It confirmed that W13's pipeline cases are independent of P1–P5 and that current case ownership does not claim downstream execution. Runtime verification remains unexecuted; the other four perspectives are integrated below.

## Round 5 authority, accounting and forecasting dispositions

| Review or finding | Decision | Evaluation |
| --- | --- | --- |
| Authority review | No new defect; confirmed selected-team source chain and authority/version distinction; namespace/correction implementation evidence still required | Existing reference/access cases remain unchecked |
| R5-ACCOUNTING-01 | Accepted: immutable economic debtor/issuer/ledger compatibility; remapping never transfers credit; payer and beneficiary remain separate | Extended MONEY-015 |
| R5-FORECASTING-01 | Accepted: unsupported-pipeline refusal belongs to W11 alongside the first live answer interface, not deferred W13; positive conversion remains W13 | Reassigned/refined FORECAST-007 |
| R5-FORECASTING-02 | Accepted: initial P5 admits horizon cash amount only; no learned dates/risk without separately frozen output-specific protocol | Refined FORECAST-012/013 contract |

The security perspective is integrated below. These refinements preserve all 116 existing case IDs and their unchecked status. W13 still does not block P1–P5, but missing pipeline semantics are tested immediately where live forecast answers are exposed.

## Round 5 security disposition

R5-SECURITY-01 is accepted: W05/W11 must register native Finance source authority in the existing disclosure sink, including summaries, delegated return, streaming and checkpoints. Added SEC-017 for unequal room audiences, unattended sponsor limits and legitimate live requested sharing. Reading the governing disclosure standard also clarified SEC-016: its stale-context rule applies to protected unreleased material, while a legitimate requested share becomes the room's own content and follows room-history rights. No extra sharing approval or separate Finance approval inbox is introduced.

Round 5 is complete: five reports integrated, four findings resolved. There are now 117 uniquely identified, owned and unchecked evaluations. The existing review process closes design decisions only. Round 6 will independently test these final allocation, prediction-output and audience changes before implementation begins.

## Round 6 experience disposition

[Experience review](reviews/round-6-experience.md), original 672b952efad49368a8611b7d0c1c0b5cb91de2b1, substantiated no new defect. It checked live/demo routes, copied bindings, drafts, recovery, settlement roles, unavailable prediction outputs and legitimate requested sharing. The other four final perspectives are integrated below; all 117 implementation cases remain unchecked.

## Round 6 authority, accounting and forecasting dispositions

The [authority](reviews/round-6-authority.md), [accounting](reviews/round-6-accounting.md) and [forecasting](reviews/round-6-forecasting.md) reviews each found no new substantiated defect. They confirmed the revised credit compatibility, cash-only prediction admission, early unsupported-pipeline check and existing requested-share policy. Their concrete challenges and verification limits remain in the reports. The security perspective is integrated below.

The integration branch has incorporated current main before product implementation. The reviewed discovery evidence remains pinned to its original source revision; implementation verification will name its actual new revision.

## Round 6 security and final discovery disposition

[Security review](reviews/round-6-security.md), original c89ba48d2607698c887d725f90a576cafc33a677, substantiated no new defect. It independently checked destination-limited unattended reads, legitimate requested sharing, protected context retirement, source registration, recovery and current-page versus worker identity.

All six rounds are complete: five fresh Sol reviewers per round, 30 integrated reports, explicit dispositions for every finding. The final round found no new defects across all five perspectives. The approved implementation contract is the eight principal documents plus 117 uniquely owned, unchecked evaluations. Product implementation begins from the updated integration branch; design closure is not runtime verification.

## Initial native invoicing countries

The user selected the UK and Czech Republic as the first native invoicing countries on 8 November 2026. Suggest the organisation owner’s country at initial issuer setup, using the canonical UOA source when available, and let the authorised person change it. Missing or conflicting owner countries must leave the choice explicit. The saved issuer country is commercial configuration, not a duplicate owner profile; subsequent owner changes do not silently change it. GBP and CZK are proposed defaults for those countries, subject to explicit issuer configuration and supported money rules.

- [ ] Verify whether UOA exposes an appropriate current owner-country field and define the multiple-owner case without copying identity data.
- [ ] Provide an editable country choice; verify initial suggestion, missing country, unsupported country and explicit override.
- [ ] Version issuer country/currency changes and verify that existing issued documents keep their original rules and commercial evidence.
- [x] Inspect existing receipt export formats and document their exact countries and limits before proposing reuse: [source evidence and reuse boundaries](countries.md). This completes source inspection only; runtime export and native issuance verification remain pending.
- [ ] Establish and test UK and Czech tax, numbering, correction and retention rules before enabling issuance. The empty supported-ruleset registry remains intentional until that evidence exists.
