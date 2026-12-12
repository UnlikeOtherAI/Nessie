import { recordPrivateMailRead } from './mail-presentation-access.js'
import {
  MailboxAccessError, mailboxConnectionFailureMessage,
  markMailboxNeedsReauthorization, resolveMailboxForToolCall, isCredentialRejection,
  type ReachableMailbox,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'

export const useMailbox = async (
  context: BuiltinToolRuntimeContext,
  connectionId: string | undefined,
): Promise<ReachableMailbox> => {
  const mailbox = await resolveMailboxForToolCall(context.prisma, {
    agentId: context.agentId,
    connectionId: connectionId ?? null,
    effectiveUserId: resolveEffectiveUserId(context),
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
  })
  if (mailbox.basis.scopeType === 'team' && mailbox.basis.scopeId !== resolveRunTeamId(context)) {
    throw new MailboxAccessError('MAILBOX_NOT_FOUND', 'That mailbox is outside the selected team.')
  }
  if (mailbox.basis.scopeType === 'user') recordPrivateMailRead(context, mailbox.basis.scopeId)
  else context.consumedSources?.add(mailbox.basis)
  return mailbox
}

/**
 * A provider rejection is the connection's problem and is recorded on it, so
 * the connector card shows the remedy instead of every run failing in silence.
 * Anything else — a timeout, a server briefly down — leaves the status alone.
 */
export const runAgainstMailbox = async <T>(
  context: BuiltinToolRuntimeContext,
  mailbox: ReachableMailbox,
  work: () => Promise<T>,
): Promise<T> => {
  try {
    const result = await work()
    const current = await useMailbox(context, mailbox.connection.id)
    if (current.connection.ownershipRevision !== mailbox.connection.ownershipRevision
      || current.basis.scopeId !== mailbox.basis.scopeId || current.basis.scopeType !== mailbox.basis.scopeType) {
      throw new MailboxAccessError('MAILBOX_NOT_FOUND', 'That mailbox is no longer one I can use.')
    }
    return result
  } catch (error) {
    if (isCredentialRejection(error)) {
      // The provider's own wording never travels: not to the connection row,
      // and not into this run's transcript, where a hostile mail server would
      // be writing directly into the model's context.
      await markMailboxNeedsReauthorization(context.prisma, mailbox.connection.id, mailbox.connection)
      throw new Error(
        `${mailboxConnectionFailureMessage('credential_rejected')} `
        + 'The mailbox needs reconnecting before I can use it.',
      )
    }
    throw error
  }
}
