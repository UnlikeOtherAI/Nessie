// Workflow cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const workflowRunsRoot = ['workflow-runs'] as const
const workflowInstallationsRoot = ['workflow-installations'] as const
const workflowInstallationListsRoot = [...workflowInstallationsRoot, 'list'] as const

export const workflowKeys = {
  failedRuns: [...workflowRunsRoot, 'failed'] as const,
  installationRuns: (installationId?: string) =>
    [...workflowInstallationsRoot, installationId, 'runs'] as const,
  installations: workflowInstallationsRoot,
  installationLists: workflowInstallationListsRoot,
  installation: (installationId?: string, workflowTemplateId?: string) =>
    [...workflowInstallationsRoot, 'selected', workflowTemplateId, installationId] as const,
  installationsForChannel: (channelId?: string) =>
    [...workflowInstallationListsRoot, channelId ?? null] as const,
  installationTriggers: (installationId?: string) =>
    [...workflowInstallationsRoot, installationId, 'triggers'] as const,
  run: (workflowRunId?: string) => [...workflowRunsRoot, workflowRunId] as const,
  runs: workflowRunsRoot,
  template: (workflowTemplateId?: string) =>
    ['workflow-templates', workflowTemplateId] as const,
  templates: ['workflow-templates'] as const,
  templateStepSamples: (workflowTemplateId?: string) =>
    ['workflow-templates', workflowTemplateId, 'step-samples'] as const,
}
