import type { TaskCommentRecord, TaskRecord, TaskTicketWorkRecord, DelegatedTicketCard } from '@nessie/schemas'

export const applyDelegatedFixture = (task: TaskRecord, comments: TaskCommentRecord[], ownerId: string) => {
  task.agentId = null
  task.runId = null
  task.assigneeAgentId = null
  task.assigneeUserId = ownerId as TaskRecord['assigneeUserId']
  task.assigneeName = 'Ondřej Rafaj'
  task.assigneeDelegated = true
  const owner = { userId: task.assigneeUserId!, name: task.assigneeName }
  for (const comment of comments) if (comment.author.kind === 'agent') {
    comment.author = { kind: 'delegated', owner }
  }
  const work: TaskTicketWorkRecord = {
    records: [], delegated: [{ owner, status: 'active' }], lastSkip: null, viewerCanEditBoard: false,
    history: [{ id: '70000000-0000-4000-8000-000000000099', eventType: 'work_started',
      agentName: owner.name, delegatedOwner: owner, byName: owner.name, byDelegatedOwner: owner,
      status: 'active', reason: null, at: '2026-10-08T12:00:00.000Z' }],
  }
  const card: DelegatedTicketCard = { taskId: task.id, owner, status: 'active' }
  return { work, card }
}
