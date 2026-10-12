# Compaction ownership after the rebase

The [working-context standard](../../standards/working-context.md) and
[October delivery ledger](../2026-10-07-goals-context-delivery.md) own current
Standard/Agent-managed compaction, protected admission, evidence and fenced views.
The [September compaction design](../../done/2026-09-29-prepared-runs/compaction.md)
is historical; do not implement its independent Jev prune/trim ladder or use it
to replace the current controller.

Exact admitted redacted requests, authorized amendments, Goal assignment blocks
and server instructions stay protected. This does not mean every historical human
message is protected forever. Complete editable call/result/image groups and
source dependencies follow the current controller's rules. Capacity failure stops
instead of silently shortening protected material.

Original available redacted evidence is retained before presentation/eviction
cuts and retrieved through source-gated `context_view`. Replaying a tool's former
arguments is not evidence recovery: it may repeat writes, charge again or return
changed data. Reach original archive references instead. An upstream reader's
unseen or already shortened bytes cannot be invented.

R1/R2 do not change compaction thresholds, output caps or context policy. Their
directory reserve and retained schemas must enter existing capacity accounting.
Structural controller proof and live quality/cost proof remain separate; the
September background-compaction latency and cache goals were not proved by the
controller's source tests.

The remaining goal of reducing maintenance latency on the answer path is owned
by the future [ordinary-continuity tranche](conversation-checkpoint.md). It must
evaluate background maintenance where compatible with the existing controller,
including full-root cost and task quality. The September 1.5-second/$0.01 targets
are retired pending that baseline; the goal itself is not silently discarded.
