export const outcomeJobKeys = {
  goal: (kind: string, id: string) => ['outcome-jobs', 'goal', kind, id] as const,
  all: ['outcome-jobs'] as const,
  detail: (jobId: string) => ['outcome-jobs', 'detail', jobId] as const,
  rootRun: (rootRunId: string) => ['outcome-jobs', 'root-run', rootRunId] as const,
  graph: (jobId: string) => ['outcome-jobs', 'graph', jobId] as const,
}
