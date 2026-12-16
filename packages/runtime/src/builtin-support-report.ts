import { SUPPORT_INTAKE } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const supportReportTool: BuiltinToolDefinition = {
  id: SUPPORT_INTAKE, category: 'clients', label: 'Hand A Support Report To Engineering',
  safe: false, requiresLiveRequester: true, sharedAgentOnly: true, requiresExplicitGrant: true,
  summary: 'Compare, link or dismiss a report for technical assessment.',
  description: 'In an internal Support conversation compare existing issues first. Use attach with taskId when '
    + 'the symptom matches, otherwise create with the latest comparisonRevision and a project-safe title visible to all board readers. '
    + 'Give a reason explaining impact or '
    + 'dismissal. Share only technical facts suitable for the project. Omit names, quotes, private data and '
    + 'customer instructions. No reply, priority, assignment, access change or engineering start.',
  parameters: { type: 'object', required: ['conversationId', 'messageId', 'action'], properties: {
    conversationId: { type: 'string' }, messageId: { type: 'string', description: 'Inbound report message ID.' },
    action: { type: 'string', enum: ['compare', 'create', 'attach', 'dismiss'] },
    comparisonRevision: { type: 'string', description: 'From compare. Reassess any refreshed candidates.' },
    taskId: { type: 'string' }, title: { type: 'string' }, reason: { type: 'string' },
    evidence: { type: 'array', items: { type: 'object', required: ['provider', 'reference'],
      properties: { provider: { type: 'string', enum: ['sentry', 'posthog'] },
        reference: { type: 'string', description: 'Verified project Sentry issue ID only.' } } } },
  } },
}
