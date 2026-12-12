/** Current physical-run facts, never inferred from provider-generated call ids. */
export const workerReportEvidenceInstruction = (runId: string): string =>
  'worker_report requires version:1, state, summary and an evidence array. '
  + `Your current run evidence is ${JSON.stringify({ kind: 'run', id: runId })}. `
  + 'Use that run citation for your research trace or answer. For tool_call evidence, copy the exact '
  + 'Persisted successful tool_call id returned beneath a completed tool result; provider tool-call ids '
  + 'are different and are not persisted evidence ids. Never invent an id. A run citation or successful '
  + 'tool call does not itself verify an external effect: check the actual persisted result before claiming it. '
  + 'Record a truthful partial or blocked outcome when the requested result is incomplete.'
