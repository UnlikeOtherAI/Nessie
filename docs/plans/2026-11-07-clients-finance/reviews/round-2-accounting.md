# Round 2 accounting review

The revised plan closes most round-1 design omissions. Four narrower gaps still need coordinator decisions before the affected writers or schedules are enabled. These findings concern the proposed contract, not observed production failures.

Reviewed at aa2ea5e3b3189e58835c1eb71f74cd04d537913e in C:/Users/ondre/.t3/worktrees/Nessie/t3-e9069abc, branch t3/e9069abc. I read AGENTS.md, all seven plan files, the accounting round-1 report and the consolidated prior dispositions. Unslop was fetched through the GitHub connector after gh authentication failed. This report adds no new claim about connector implementation: its evidence is the exact revised plan text. Existing Finance remains a fictional in-memory mock; native Finance is proposed. DeepCRM and UOA ownership are preserved. The existing selected-team guard is not challenged.

## Prior-finding disposition

R1-ACCOUNTING-01 is closed in design: W07a–g separate reads, native issue, external issue, delivery, settlement, bank matching and import review. MONEY-006 preserves supplier-only capability truth. R1-ACCOUNTING-02 is substantially closed in design: immutable payloads, per-item receipts, uncertain contact creation and expired replay all have explicit prohibitions and cases. Reconciliation enablement order still needs the decision below. R1-ACCOUNTING-03 is closed in design for initial binding: exclusive external books and concurrent refusal are explicit. Transfer/release of that exclusive binding is unspecified; retaining exclusivity indefinitely is a safe initial restriction, so I do not demand a transfer feature.

R1-ACCOUNTING-04 is partly closed: the allocation examples now distinguish allocated credit, excess receipts and refunds, but correction effects are still undefined. R1-ACCOUNTING-05 is substantially closed: exact decimals, line rounding, adapter representability and source-total discrepancies are specified. Inclusive tax and discount ordering remain W05 prerequisite decisions, not implemented support. R1-ACCOUNTING-06 is partly closed: numbering, immutable evidence and separate delivery are explicit; the correction state machine remains incomplete. R1-ACCOUNTING-07 is substantially closed for evidence identity and imported obligation identity; native-export round trips need the additional identity rule below. Accepted decisions establish requirements only. Every evaluation remains unchecked.

## R2-ACCOUNTING-01 — high: correction adjustments have no balance contract

Evidence: architecture.md, Financial record model, permits lifecycle corrected-or-voided; Money and allocation rules defines outstanding using allocated credits/payments plus “explicit supported correction adjustments.” forecasting.md, Input and output contract, excludes voided obligations. MONEY-012 requires a supported correction path without enumerating its monetary outcomes. W07b enables issuance before W07e supplies credits and settlements.

Reproduction: issue GBP 120, allocate GBP 50 cash, then request void or replacement by a GBP 100 invoice. Excluding the original while retaining its payment allocation loses the meaning of the GBP 50. Moving that allocation silently changes its destination. Keeping both originals as collectible yields GBP 170 due. Applying both a GBP 120 void adjustment and GBP 120 credit yields negative outstanding. Each implementation can claim to follow the current prose because the supported correction rule has not been chosen.

Coordinator decision: W05 must enumerate enabled transitions and their preconditions. A safe initial option is to disable void/replacement after issue and provide only explicitly specified credit handling when W07e lands. Any supported correction must define original obligation effect, linked replacement identity, existing payment/credit treatment, refund/unapplied balance and effective/known timestamps. Exactly one economic correction mechanism may reduce the same principal.

- [ ] Add MONEY-015: issue 120, allocate 50, attempt each enabled correction and a repeated correction through two replicas. Freeze exact original/replacement due and unapplied-money expectations for the chosen rule. Assert total value conservation, one correction effect and immutable original evidence. Unsupported transitions must refuse without changing any balance.
- [ ] Extend MONEY-012: test correction racing with allocation and delivery. Record the allowed winning transition and ensure a stale precondition cannot commit after it.

## R2-ACCOUNTING-02 — high: export mapping does not explicitly suppress the mirrored obligation

Evidence: architecture.md, Provider integration, says native documents exported later retain mapping and a one-way ownership policy. It separately permits external projections. PROVIDER-008 covers provider/PDF duplicates, but neither it nor W07a defines aggregate membership for an exported native invoice returned by provider ingestion.

Reproduction: native invoice N is GBP 120. Export creates provider invoice X and records N→X. Next sync imports X with a different authority/document identity. Both identities are valid under the stated ingestion keys. A team schedule may now show GBP 240. If X later reports a GBP 50 payment, treating that as an independent external writer can instead show N due 120 and X due 70. Single-writer language alone does not specify which projection contributes or how settlement observations enter the native owner.

Coordinator decision: initially disable native exports unless a canonical economic identity and mirror policy are defined. If exports are supported, enforce one contributing obligation across N and X, retain external evidence separately, and name the authoritative settlement path. Conflicting provider edits require a visible discrepancy, not another obligation or silent owner switch.

- [ ] Add PROVIDER-011: issue native 120, export, lose export response, reconcile, then ingest X twice and change its payment upstream. Assert one obligation and exact expected due under the declared settlement policy; verify source drill-through and export/schedule totals. Repeat with an unrelated genuine provider invoice for 120 to prove the mapping does not suppress legitimate debt.

## R2-ACCOUNTING-03 — high: external writers can precede the named reconciliation package

Evidence: W07c promises partial/unknown reconciliation but depends on W07a, while W07f explicitly owns bank matching and reconciliation and depends on W07e. REC-006 promises recovery during rollback. The plan does not clearly divide operation-outcome reconciliation from account/settlement reconciliation.

Reproduction: release W07c before W07e/f. A provider commits an invoice and loses the response. The operation is correctly frozen as unknown, but the only named reconciliation package is unreleased. Contact uncertainty can block even draft creation. Durable uncertainty prevents duplicates but does not itself provide a reachable recovery mechanism.

Coordinator decision: explicitly assign operation-outcome reconciliation, its worker/restart lifecycle and authorised review doorway to W07c before external dispatch is enabled. Keep statement matching in W07f. For an endpoint without authoritative correlation, require a documented blocked/review outcome; do not promise automatic resolution.

- [ ] Extend REC-004/006 and PROVIDER-004/006: deploy only W07c prerequisites, inject lost contact and invoice responses, restart and disable new writes. Use the shipped recovery doorway. Assert preserved receipts, bounded retries and authoritative resolution where supported, or an honest unresolved state without fresh effects. W07f must not be a hidden prerequisite.

## R2-ACCOUNTING-04 — medium: partial provider projections need an aggregate admission rule

Evidence: forecasting.md requires complete/partial/stale/unavailable distinctions; OPS-006 prohibits complete totals from partial pages. PROVIDER-009 requires drift reconciliation. No case tests a successfully read invoice whose payment or credit subprojection is incomplete.

Reproduction: provider invoice gross 120 is fetched successfully; payment pagination supplies 50, then its remaining page fails. Credit retrieval fails too. Computing 70 as outstanding treats unknown settlement as absent even though the invoice list itself is complete. A generic partial badge does not establish whether 70 is a subtotal, an upper bound or a collectible amount.

Coordinator decision: define completeness per economic component and source cutoff. Admit outstanding only from an authoritative provider remaining-balance field or a reconciled complete set of required components. Otherwise withhold that contribution or explicitly label the permitted partial measure; do not call it exact due.

- [ ] Add PROVIDER-012: complete invoice page with truncated payment/credit pages, inconsistent cutoffs and recovery on retry. Assert no complete-zero or exact-outstanding claim from missing components, no double settlement after recovery, and an exact 50 due only when the 120/50/20 authoritative fixture is complete. Preserve the original partial calculation manifest.

## Remaining gates and verification limits

Resolve these four contracts in W05/W07 ownership and the acceptance register before enabling affected capabilities. Preserve native numbering/render failure tests, provider expiry and batch cases, exclusive-book concurrency, exact rounding, and import identity tests already added. No build, server, provider call, legal review, browser journey or automated evaluation ran for this documentation review. No acceptance box is claimed passed.
