import type { Prisma } from '@prisma/client'
import type { ImplementedExecutorOperationKey } from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/**
 * `imessage.send` belongs to one agent only: the person's own system-managed
 * Personal Assistant, acting for them (docs/standards/imessage.md). No other
 * agent assigned to the Mac is granted it, bound to it or allowed to send with
 * it, whoever asks. Each writer and reader below asks the same question.
 */
export const IMESSAGE_SEND_OPERATION = 'imessage.send' satisfies ImplementedExecutorOperationKey

type AgentClient = Pick<Prisma.TransactionClient, 'agent'>

/** The system-managed Personal Assistant that acts for `userId`: the organisation's, or one of their own. */
export const personalAssistantFor = (userId: string): Prisma.AgentWhereInput => ({
  agentKind: 'personal_assistant', systemManaged: true, deletedAt: null,
  OR: [{ ownerUserId: null }, { ownerUserId: userId }],
})

export const isPersonalAssistantFor = async (
  client: AgentClient, agentId: string, userId: string,
): Promise<boolean> => (await client.agent.count({ where: { id: agentId, ...personalAssistantFor(userId) } })) > 0

/** The operations an agent may hold on a computer whose pairing owner is `ownerUserId`. */
export const operationKeysForAgent = async (
  client: AgentClient, input: { agentId: string; ownerUserId: string; keys: ImplementedExecutorOperationKey[] },
): Promise<ImplementedExecutorOperationKey[]> =>
  !input.keys.includes(IMESSAGE_SEND_OPERATION)
    || await isPersonalAssistantFor(client, input.agentId, input.ownerUserId)
    ? input.keys
    : input.keys.filter((key) => key !== IMESSAGE_SEND_OPERATION)

/** A single grant of `imessage.send` to any agent but the owner's Personal Assistant is refused. */
export const assertOperationGrantable = async (
  client: AgentClient, input: { agentId: string; ownerUserId: string; operationKey: string },
): Promise<void> => {
  if (input.operationKey !== IMESSAGE_SEND_OPERATION
    || await isPersonalAssistantFor(client, input.agentId, input.ownerUserId)) return
  throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID,
    'Only the owner\'s Personal Assistant can send iMessages from this Mac.')
}
