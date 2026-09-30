**APPROVE — implementation plan only.**

Reviewed package `859329d912b04464c078d3386cdd41cbcb5ce922` against refreshed source baseline `6a87572c46534da46e9d2090b8e9dd204679c5bb`, in the assigned read-only worktree. I found no remaining material planning blocker.

All four original findings are resolved:

1. **Transaction-proof replay:** `transaction-and-audit-contracts.md` binds each assertion to the actual database identity, backend PID and full transaction ID obtained after `BEGIN`. Fresh proofs are required for retries, and captured-token replay across pooled transactions is explicitly tested.

2. **Exceptional brokers:** `control-plane-contracts.md` replaces broad categories with closed operations, authority requirements, projections, immutable kinds and restricted roles. It covers the original 17 mixed and seven opaque tables; `ToolGrant` is now entirely team content. Directory-first provisioning resolves the bootstrap privilege contradiction. Queue receipt authentication, claim fencing, callback source binding, and the 62 maintenance/startup operations have concrete admission contracts.

3. **Ownership and references:** `relation-integrity.md` and the JSON manifest now disposition the declared relationships, scalar references, discriminated unions and derived fields. They require conjunctive parent validation, preserve narrower resource permissions, and propagate quarantine through dependent content. The inverse `Team.projectId` link is usable only as rigorously checked offline migration evidence; it is retired from serving code.

4. **Historical audit integrity:** Separate `owningTeamId` enforcement preserves v1 signed fields and hashes. Complete legacy verification stays offline; selected-team verification distinguishes individual legacy hashes from chain adjacency. New v2 chains have independent team anchors, tips and locking.

The follow-up admission corrections are also resolved. Fresh UOA authorization remains mandatory for every incoming request, without a cross-request positive cache. Authenticated content transactions explicitly use `READ COMMITTED`, replacing the existing executor-management repeatable-read transaction. Statement-admission expiry, bounded duration, between-statement revocation/fence tests, and renewed checks before external effects are specified.

The remaining cross-system contracts are coherent:

- Restricted Prisma and native-pg interfaces use the actual pinned transaction, with no exported unchecked content connection.
- Queue discovery returns bounded metadata; payload hydration follows authenticated claim admission.
- NOTIFY carries references only; subscriber scope and generation govern hydration, delivery and replay.
- File delivery uses the authenticated gateway; legacy storage capabilities must be drained or expired.
- Browser/native caches, drafts, outboxes, menus, callbacks and push destinations retain immutable scope and generation.
- Org funding and storage enforcement use narrowly defined numeric predicates without returning sibling usage.
- UOA identity remains authoritative; local-only directory assets have a separate bounded store.
- Ambiguous history is preserved and quarantined rather than copied or guessed.
- Rollout drains old serving generations, installs restricted credentials and fails closed. Existing UI surfaces remain the entry points; no additional isolation UI is planned.

I ran the **source-only** manifest validator successfully. It reported:

- 295 models and 730 Prisma relationships.
- Nine SQL-only FK entries.
- 636 scalar references.
- 208 JSON/vector fields and 50 closed unions.
- Matching schema hash and valid source anchors.

This validates the planning inventory's checked structure, not deployed enforcement. Implementation must still supply the promised real restricted-role PostgreSQL tests, actual Prisma/native-pg pool tests, migration/quarantine and audit fixtures, registered-route coverage, headless browser/native-flow evidence, and live catalogue/role checks. In particular, source validation cannot prove production role safety or the absence of manually created database objects.

**No application tests, migrations, servers, live database changes or production verification were performed during this review.** The worktree remains unchanged apart from the authorized fast-forward. This approval closes my planning review; it does not establish implementation or production completion, and the independent Kimix approval remains a separate gate.
