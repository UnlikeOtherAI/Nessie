import { ApprovalRequestRecordSchema } from '@nessie/schemas'

/** Only the exact version was proposed. The editor can advance independently. */
export const proposalReview = (
  path: string, mode: string | null,
  { agentId, organizationId, teamId, templateId }: {
    agentId: string; organizationId: string; teamId: string; templateId: string
  },
) => {
  const query = new URL(path, location.origin).searchParams
  if (!mode || query.get('agentId') !== agentId || query.get('todoTemplateId') !== templateId) return []
  const time = '2026-10-01T12:00:00.000Z'
  const rejected = mode === 'rejected'
  return [ApprovalRequestRecordSchema.parse({
    id: '66666666-6666-4666-8666-666666666131', agentId, organizationId, teamId, agentAccessCredentialId: null,
    taskId: null, projectId: null, runId: null, channelId: null,
    requesterId: agentId, requiredApproverRole: 'admin', action: 'agent.todo_template.publish',
    reason: 'Review this checklist', context: { templateId, version: 1 },
    status: rejected ? 'rejected' : 'pending', resolverId: rejected ? '11111111-1111-4111-8111-111111111111' : null,
    resolvedAt: rejected ? time : null, resolution: rejected ? 'rejected' : null, resolutionNote: null, toolName: null,
    createdAt: time, updatedAt: time, expiresAt: '2036-10-01T12:00:00.000Z',
  })]
}
