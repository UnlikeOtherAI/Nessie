// Workflow cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const scope = (generation?: string) => generation ? [generation] : []
const workflowRunsRoot = ['workflow-runs'] as const

export const workflowKeys = {
  failedRunCount: [...workflowRunsRoot, 'failed', 'count'] as const,
  failedRuns: [...workflowRunsRoot, 'failed'] as const,
  installation: (id?: string) => ['workflow-installations', 'detail', id] as const,
  installationRuns: (installationId?: string) =>
    ['workflow-installations', installationId, 'runs'] as const,
  installations: ['workflow-installations'] as const,
  installationsForChannel: (channelId?: string, generation?: string) =>
    ['workflow-installations', channelId ?? null, ...scope(generation)] as const,
  installationTriggers: (installationId?: string) =>
    ['workflow-installations', installationId, 'triggers'] as const,
  run: (workflowRunId?: string, generation?: string) =>
    [...workflowRunsRoot, workflowRunId, ...scope(generation)] as const,
  runs: workflowRunsRoot,
  template: (workflowTemplateId?: string, generation?: string) =>
    ['workflow-templates', workflowTemplateId, ...scope(generation)] as const,
  templates: ['workflow-templates'] as const,
  // Kept outside ['workflow-templates'] so autosaving a template does not
  // invalidate and refetch step samples; only recording a test run invalidates them.
  templateStepSamples: (workflowTemplateId?: string, generation?: string) =>
    ['workflow-step-samples', workflowTemplateId, ...scope(generation)] as const,
}
