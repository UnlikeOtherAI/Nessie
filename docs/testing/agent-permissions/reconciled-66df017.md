# Reconciled 66df017 inventory

Run from the clean product checkout `66df01731f961cb37dbcf08893b75d01af6ab758`. Copy `reconcile-candidate.mjs`, `materialize-candidate.mjs`, and `reverse-census-66df017.json` into one directory outside that checkout, or under an untracked path. Then run:

```sh
node /path/to/reconcile-candidate.mjs --inventory > inventory.json
node /path/to/reconcile-candidate.mjs --diff > key-diff.json
```

The scorer input SHA-256 is `679afb4ad77d30f7d06ab84d430efcceb384ec7b85500feef128c630388003ee`, reproduced twice. The previous candidate materializer enforces the exact tracked product tree. The reconciler verifies both its output digest and the reverse census input digest. Earlier frozen inventories and digests remain valid for their existing scope.

The [full-key difference](reconciled-66df017-key-diff.json) adds 48 and supersedes four previous keys, yielding 1,153 unique cases. All 41 reverse-census keys are new at the scorer's full-key granularity. Four generalized Site Agent and voice admission keys are replaced by distinct route and provider boundaries. The websocket voice replacement revalidates the current occurrence. It represents a continuation. The remaining seven additions cover the projection grant's GET and mutations, the scheduler's zero-start output, the existing voice stream's occurrence check, and two transcript compaction paths.

The 38 prior open dispositions were reviewed. Twelve now have narrower source dispositions. The production internal-event catalogue excludes fixture hooks. The learning harness and the externally driven simulator lack separate production registrations. The context-policy start, proposal, trial, activation and rollback exports have no registered product callers in the pinned source. The weekly projection GET/POST, scheduler and durable message writer establish a deterministic output path. This does not establish a same-principal direct API comparator for its internal count or commit, or close the original calendar and destination-agent comparisons.

Twenty-six prior dispositions remain open and 11 comparator or observer questions are added. The emitted inventory names the responsible product/API area for each. Agent starts require a verified responsible human. The case metadata distinguishes interactive provider occurrences, continuing work, bounded utility effects, scoped output, and no-start controls. A route declaration, scoped service effect or fixture callback does not establish authenticated API parity or observed outcomes.
