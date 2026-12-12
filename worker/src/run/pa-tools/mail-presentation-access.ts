import { resolveConnectedMailPresentationAccess } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'

export const prepareMailPresentation = async (
  context: BuiltinToolRuntimeContext,
  input: {
    accountId?: string
    draftId?: string
    mode: 'account' | 'thread' | 'compose'
    source: 'gmail' | 'mailbox' | 'microsoft'
  },
) => resolveConnectedMailPresentationAccess(context.prisma, {
  accountId: input.accountId,
  draftId: input.draftId,
  agentId: context.agentId,
  effectiveUserId: resolveEffectiveUserId(context),
  mode: input.mode,
  organizationId: context.channel.organizationId,
  source: input.source,
  teamId: resolveRunTeamId(context),
}, { actor: context.actorContext, admission: context.humanAuthorityAdmission })

/** Asking an agent to read a private mailbox never publishes that mailbox to its room. */
export const recordPrivateMailRead = (context: BuiltinToolRuntimeContext, userId: string): void => {
  context.consumedSources?.assembled().add({ scopeId: userId, scopeType: 'user' })
}
