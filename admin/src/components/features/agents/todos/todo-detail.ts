import {
  AgentTodoStepStatusSchema, hasPersonalAgentTodoScope,
  type AgentTodoRecord, type AgentTodoTemplateRecord, type AgentTodoTemplateStepInput,
} from '@nessie/schemas'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import type { ApprovalRequest } from '../../../../facades/approvals/hooks'

export const STEP_STATUSES = AgentTodoStepStatusSchema.options

export const todoCanStart = (todo: Pick<AgentTodoRecord, 'status' | 'activeRunId'>): boolean =>
  !todo.activeRunId && (todo.status === 'open' || todo.status === 'running')

export function todoChannels(agent: AgentRecord, channels: ChannelRecord[], visibility?: 'private' | 'team') {
  const personal = hasPersonalAgentTodoScope(agent)
  const home = (channel: ChannelRecord) => channel.type === 'dm'
    && channel.visibility === 'private' && !channel.isGroupDm && !channel.dmUserId
  const bound = channels.filter(channel => agent.channelIds.includes(channel.id))
  const scheduleChannels = bound.filter(channel => (visibility !== 'private' || home(channel))
    && (!personal || channel.systemChannelType ===
      (agent.agentKind === 'personal_assistant' ? 'personal_assistant' : 'system_agent')))
  return {
    privateHomeAvailable: personal || bound.some(home),
    scheduleChannels,
    // Run now posts immediately and requires the reader's own channel membership.
    runnableChannels: scheduleChannels.filter(channel => channel.viewerIsMember),
  }
}

/** A missing choice never silently reroutes a run to the first room in the list. */
export function todoRunTarget<T extends { id: string }>(
  rooms: readonly T[], chosenId: string, linkedId?: string,
): T | undefined {
  if (chosenId) return rooms.find(room => room.id === chosenId)
  return rooms.find(room => room.id === linkedId) ?? (rooms.length === 1 ? rooms[0] : undefined)
}

export const canChangeTodo = (
  todo: AgentTodoRecord,
  agent: AgentRecord,
  currentUserId: string | undefined,
  isOrganizationAdmin: boolean,
): boolean =>
  isOrganizationAdmin || Boolean(currentUserId && (hasPersonalAgentTodoScope(agent)
    || todo.createdByUserId === currentUserId || agent.ownerUserId === currentUserId))

export const proposalFor = (
  requests: ApprovalRequest[] | undefined, template: AgentTodoTemplateRecord,
): ApprovalRequest | undefined => {
  if (template.status !== 'draft' || template.authorType !== 'agent') return undefined
  return requests?.find(approval => approval.action === 'agent.todo_template.publish'
    && approval.agentId === template.agentId && approval.context?.templateId === template.id
    && approval.context.version === template.version)
}

export function todoFromTemplate(
  agentId: string, source: AgentTodoTemplateRecord | undefined,
  value: { title: string; steps: AgentTodoTemplateStepInput[]; visibility: 'private' | 'team' },
) {
  const visibility = source?.visibility === 'private' ? 'private' as const : value.visibility
  const unchanged = source && value.title === source.name && value.steps.length === source.steps.length
    && value.steps.every((step, index) => step.title === source.steps[index]?.title
      && step.instructions === source.steps[index]?.instructions)
  return unchanged ? { agentId, templateId: source.id, visibility }
    : { agentId, title: value.title, steps: value.steps, visibility }
}
