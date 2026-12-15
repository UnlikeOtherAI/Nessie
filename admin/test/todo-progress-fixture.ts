import { AgentTodoRecordSchema, type AgentTodoStepStatus } from '@nessie/schemas'

export const todoAgentId = '00000000-0000-4000-8000-000000000201'
export const todoId = '00000000-0000-4000-8000-000000000202'
const stamp = '2026-10-08T11:03:53.000Z'

/** Structural API records shared by the production card render and browser checks. */
export const progressTodo = (
  statuses: AgentTodoStepStatus[] = ['completed', 'pending', 'pending', 'pending', 'pending'],
  noteIndex = 1,
) => AgentTodoRecordSchema.parse({
  id: todoId, agentId: todoAgentId, organizationId: '22222222-2222-4222-8222-222222222222',
  title: 'Hotel daily operations', status: statuses.includes('running') ? 'running' : 'open',
  activeRunId: statuses.includes('running') ? '00000000-0000-4000-8000-000000000203' : null,
  completedAt: null, createdAt: stamp, updatedAt: stamp, createdByUserId: null,
  templateId: null, templateVersion: null, triggerId: null,
  threadId: '55555555-5555-4555-8555-555555555555',
  steps: statuses.map((status, sequence) => ({
    id: `00000000-0000-4000-8000-${String(210 + sequence).padStart(12, '0')}`,
    todoId, sequence, key: `hotel-${sequence}`, status,
    title: ['Review arrivals', 'Check rooms', 'Review housekeeping', 'Review maintenance', 'Prepare handover'][sequence],
    instructions: 'Check the current operations record.',
    note: sequence === noteIndex ? 'Waiting for the room list from the hotel team.' : null,
    progress: sequence === 0 ? { done: 1, total: 5, unit: 'steps' } : null,
    completedAt: status === 'completed' ? stamp : null, updatedByActorId: null, updatedByActorType: null,
  })),
})
