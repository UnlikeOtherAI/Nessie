import type { CommsConversationSummary } from '@nessie/schemas'

/*
 * Who is answering a conversation, as the Inbox row's bottom-right slot says
 * it. A person always wins: an assignee is named even while an agent is
 * attached, because an assigned conversation wakes no agent. Only then does
 * the agent that is answering — or the one that asked for help — take the
 * slot, and otherwise nobody has it. A personal channel's conversation is
 * never assigned: it is its owner's, so the slot says Only you.
 */

export type QueueRowOwner =
  | { kind: 'only_you' }
  | { kind: 'person'; name: string }
  | { kind: 'agent'; name: string }
  | { kind: 'agent_needs_help'; name: string }
  | { kind: 'unassigned' }

const ANSWERING_STATES = new Set(['on', 'working', 'awaiting_approval'])

export const queueRowOwner = (
  conversation: Pick<CommsConversationSummary, 'assignedUserLabel' | 'automation'>
    & Partial<Pick<CommsConversationSummary, 'audience'>>,
): QueueRowOwner => {
  if (conversation.audience === 'personal') return { kind: 'only_you' }
  if (conversation.assignedUserLabel) return { kind: 'person', name: conversation.assignedUserLabel }
  const { agent, state } = conversation.automation
  if (agent && ANSWERING_STATES.has(state)) return { kind: 'agent', name: agent.name }
  if (agent && state === 'paused_by_agent') return { kind: 'agent_needs_help', name: agent.name }
  return { kind: 'unassigned' }
}
