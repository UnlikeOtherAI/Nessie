---
name: code-review
description: Perform a cold, independent code review split into separate Spec, Standards/Smells, and Past Corrections axes without merging or hiding findings.
---

# Independent code review

Review the actual diff cold — treat the implementer's summary as untrusted testimony.

Report three separate sections without reranking or collapsing them:
1. **Spec & behavior:** Does the diff satisfy every acceptance criterion and negative case? Flag missing requirements or scope creep.
2. **Standards & design:** Check team and project `development.md`, deep-module boundaries, and code smells (duplication, leaky abstractions, tautological tests, unhandled error paths). Treat smells as judgment calls grounded in repo norms.
3. **Past corrections check:** Call `correction_list` and evaluate whether any active correction applied to this change. Call `correction_verify` (`kept` or `recurred`) for each applicable correction with concise evidence.

Always state Merge Danger (`two-way` vs `one-way` door, blast radius) and any missing evidence plainly.
