import type { Prisma } from '@prisma/client'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { isPersonalAssistantFor } from './imessage-assistant.js'
import { IMESSAGE_EXECUTOR_SELECT, imessageInForce } from './imessage-state.js'

type Client = Pick<Prisma.TransactionClient,
  'executorBinding' | 'executorAvailabilityCandidate' | 'executor' | 'executorIMessage'
  | 'executorTeamAccess' | 'executorProjectAccess' | 'executorPrivateAssignment' | 'agent'>

/**
 * `imessage.send` acts as the Mac's owner, in their own Messages
 * (docs/standards/imessage.md), so only that person's own Personal Assistant,
 * in a run made for them, may send, and only while they have iMessage
 * switched on for a computer that is theirs alone. The person and the agent
 * are the binding's consumed candidate, never anything the model says.
 * Checked when the command is created and again when the Mac collects it, so
 * a switch turned off or a share made meanwhile stops it.
 */
export const assertExecutorIMessageSendAllowed = async (client: Client, bindingId: string): Promise<void> => {
  const binding = await client.executorBinding.findUnique({
    where: { id: bindingId }, select: { operationKey: true, candidateHandleDigest: true, executorId: true },
  })
  if (binding?.operationKey !== 'imessage.send') return
  const candidate = await client.executorAvailabilityCandidate.findUnique({
    where: { handleDigest: binding.candidateHandleDigest }, select: { actorUserId: true, agentId: true },
  })
  if (!candidate) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'Executor binding provenance is no longer available.')
  }
  const executor = await client.executor.findUnique({
    where: { id: binding.executorId }, select: IMESSAGE_EXECUTOR_SELECT,
  })
  if (!executor || executor.pairingOwnerUserId !== candidate.actorUserId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.IMESSAGE_OWNER_ONLY,
      'iMessage sends from the Mac\'s owner\'s own Messages, so only a run for that person can send, '
      + 'and this run was started by someone else.')
  }
  if (!await isPersonalAssistantFor(client, candidate.agentId, candidate.actorUserId)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.IMESSAGE_OWNER_ONLY,
      'Only the owner\'s Personal Assistant sends iMessages from this Mac.')
  }
  const row = await client.executorIMessage.findUnique({ where: { executorId: executor.id } })
  if (!await imessageInForce(client, executor, row)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.IMESSAGE_OFF,
      'iMessage is switched off for this Mac, or the Mac is shared. Its owner can switch it on under Computers.')
  }
}

/** One spelling per address: an email address is compared without case, a phone number as written. */
export const normalizeIMessageHandle = (handle: string): string => {
  const trimmed = handle.trim()
  return trimmed.includes('@') ? trimmed.toLowerCase() : trimmed
}

/**
 * Whether the owner already corresponds with `handle` from this Mac: a first
 * agent-sent message to them went out before (and so was approved), or a
 * message from them arrived since iMessage was switched on, which the caller
 * checks against the owner's home (`personalIMessageConversationExists`).
 */
export const executorIMessageRecipientKnown = async (
  client: Pick<Prisma.TransactionClient, 'executorIMessageRecipient'>, executorId: string, handle: string,
): Promise<boolean> => (await client.executorIMessageRecipient.count({
  where: { executorId, handle: normalizeIMessageHandle(handle) },
})) > 0

/** After a send succeeded, the address is somebody the owner corresponds with. */
export const rememberExecutorIMessageRecipient = async (
  client: Pick<Prisma.TransactionClient, 'executorBinding' | 'executorIMessage' | 'executorIMessageRecipient'>,
  bindingId: string, handle: string,
): Promise<void> => {
  const binding = await client.executorBinding.findUnique({ where: { id: bindingId }, select: { executorId: true } })
  const row = binding && await client.executorIMessage.findUnique({
    where: { executorId: binding.executorId }, select: { executorId: true, ownerUserId: true },
  })
  if (!row) return
  await client.executorIMessageRecipient.upsert({
    where: { executorId_handle: { executorId: row.executorId, handle: normalizeIMessageHandle(handle) } },
    create: { executorId: row.executorId, handle: normalizeIMessageHandle(handle), approvedByUserId: row.ownerUserId },
    update: {},
  })
}
