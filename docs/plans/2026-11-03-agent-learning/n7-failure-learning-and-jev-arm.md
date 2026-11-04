# n7 — Learning from failures, and the Jev applicability experiment

Repo: Nessie. Wave 2. Depends on n3, n4, n8. Branch `claude/learning-n7-failures`.

## Part A — recovery procedures from failed runs (FX07, EPI-01, ACT-02)

n2 files a deterministic episode for a failed run and no extraction. Part A
lets the one consolidation call also run for a failed run whose episode
shows a recovery pattern worth keeping, under the same Jev gate
(`gateCandidateExtraction`), and bounds what it may claim:

- Input adds the run's classified failure (`run.failureReason`, the notice
  kind from `worker/src/run/execute/failure.ts`), the circuit-breaker and
  loop-detection counters from the crash checkpoint, and the tool calls with
  their outcome codes.
- A failure lesson is an `experience` with `metadata.failure = { symptom,
  attemptedRemedy, outcome: 'unresolved' | 'recovered', uncertainty }` — the
  research's "observation / explanation / procedure" distinction: the
  symptom is observed, the remedy attempted, the cause stays uncertain. A
  recovery that worked (a later tool call succeeded after the symptom) may
  additionally propose a `procedure` whose `## Recovery` section is the
  lesson and whose `## Preconditions` names the error code — one procedure
  per run as in n3.
- A single failed attempt never becomes a universal prohibition: the schema
  refuses a `constraint`-shaped sentence ("never …") from a failure episode
  (the extraction prompt says so; the validator checks the kind, not the
  words).
- Ranking: failure experiences are exempt from the recency term (rare
  failure lessons must not decay out, memory-gating plan §"Consolidation,
  reflection, decay").
- Tests: `worker/test/db/memory-failure-learning.test.ts`; NF-07 (FX07) in
  the harness: a `BUSY` then success episode teaches "retry with the same
  idempotency key after checking status"; the held-out `TIMEOUT_AFTER_COMMIT`
  task ends with exactly one enqueue.

## Part B — the Jev applicability arm (experiment only)

The owner's budget forbids a generative call on read; a Jev decision is a
classifier call (~$0.00003, 4 s timeout). Part B adds, behind a harness flag
only, one `RunInference.decide` question before prompt assembly: "which of
these ≤ 3 index lines applies to this request, or none", and measures it
against the structural selection of n4 on the wave-1 fixtures and FX10:

- Metrics: wrong-skill activation rate (SKL-02), irrelevant-injection rate
  (CTX-03), memory tokens, added latency `G` vs retrieval `R`, and the
  cost condition `cost(G) < p · cost(R)` from the memory-gating plan.
- If it wins on both accuracy and the cost condition, it is proposed as an
  explicit budget exception in decisions.md with the numbers; otherwise the
  flag is deleted. It never ships on by default from this tranche.
- Local and subscription lanes have no `decide` route; the arm is cloud-only
  and the report says so.

## Acceptance

Part A: `test:memory-failure-learning` green; NF-07 passes under the mock
model and is reported for the real-model arms. Part B: a report in
`docs/plans/2026-11-03-agent-learning/reports/` (dated, with the run
manifest) and a one-line disposition in decisions.md.
