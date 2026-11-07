# Clients and Finance discovery decisions

This register records coordinator decisions on adversarial findings. Accepted means the plan requires the proposed behavior; it does not mean the behavior exists or its evaluation has passed. Review reports remain as submitted so disagreement can be audited.

## Round 1 security dispositions

Reviewed report: [security](reviews/round-1-security.md), original commit d11191637856e1bacd66f4029dbad76ce144de79; integrated as 4580d8d4b3. Other round 1 reports remain pending.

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
