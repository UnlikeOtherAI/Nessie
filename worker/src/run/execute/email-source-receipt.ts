import { agentMailSourceHash } from '@nessie/runtime'
import { readMailboxExecutionAuthority } from '../../control/agent-email/authority.js'
import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { AdmittedSourceVersion, ConsumedSourceSink } from './disclosure-basis.js'
import type { RunContext } from './types.js'

export const recordEmailSourceReceipt = (sink: ConsumedSourceSink | undefined,
  source: { id: string; subject: string; textBody: string; processingVersion: number }): void => {
  sink?.recordAdmittedVersion?.({ kind: 'email_message', id: source.id,
    version: String(source.processingVersion), hash: agentMailSourceHash(source.subject, source.textBody) })
}

/** A source moved to Spam, deleted, edited or no longer readable cannot reach another provider call. */
export const authorizeEmailSourceReceipt = async (
  prisma: PrismaClient, payload: RunExecuteJobPayload, context: RunContext, source: AdmittedSourceVersion,
): Promise<void> => {
  const message = await prisma.emailMessage.findFirst({ where: {
    id: source.id, folder: { in: ['inbox', 'sent'] }, deletedAt: null,
    mailbox: { organizationId: context.channel.organizationId,
      teamId: context.channel.owningTeamId ?? context.channel.teamId },
  }, select: { id: true, mailboxId: true, subject: true, textBody: true, processingVersion: true } })
  const userId = payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null)
  if (!message || !userId || String(message.processingVersion) !== source.version
    || agentMailSourceHash(message.subject, message.textBody) !== source.hash
    || !await readMailboxExecutionAuthority(prisma, { mailboxId: message.mailboxId,
      organizationId: context.channel.organizationId,
      teamId: context.channel.owningTeamId ?? context.channel.teamId, userId,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity }, { actorContext: payload.actorContext })) {
    throw new Error('An admitted email source was revoked or changed')
  }
}
