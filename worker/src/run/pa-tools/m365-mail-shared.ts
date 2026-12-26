import { createHash } from 'node:crypto'
import type { FetchLike } from '@nessie/comms-microsoft'
import { safeFetch } from '@nessie/runtime'
import type { MicrosoftCapabilityId } from '@nessie/schemas'
import {
  selectUserMicrosoftConnection,
  signaturePersonName,
  type Actor,
  type ConnectedMailDeps,
  type ConnectedMailSendDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import type { SaveMailAttachmentDeps } from './mail-attachment-save.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import {
  explainMicrosoftCredentialFailure,
  recordMicrosoftRead,
  resolveMicrosoftActingUserId,
} from './microsoft-access.js'
import { MICROSOFT_365_LINK } from './settings-links.js'

export type M365MailDependencies = {
  fetch?: FetchLike
  saveDeps?: SaveMailAttachmentDeps
}

export const AccountOnlySchema = z.object({ accountId: z.string().uuid().optional() }).strict()

export const serviceDepsFor = (
  context: BuiltinToolRuntimeContext,
  deps: M365MailDependencies = {},
): ConnectedMailSendDeps => ({
  encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
  fetchImpl: (deps.fetch ?? safeFetch) as unknown as ConnectedMailDeps['fetchImpl'],
  signaturePersonName: signaturePersonName(context.prisma, context.actorContext, context.personDisplays),
})

export const mailActorFor = (context: BuiltinToolRuntimeContext, userId: string): Actor => ({
  gmailAgentId: context.agentId,
  organizationId: context.channel.organizationId,
  teamId: resolveRunTeamId(context),
  userId,
})

export const deterministicKey = (
  prefix: string,
  context: Pick<BuiltinToolRuntimeContext, 'run' | 'toolCallId'>,
  args: unknown,
) => {
  const source = context.toolCallId
    ? `${prefix}:${context.run.id}:${context.toolCallId}`
    : `${prefix}:${context.run.id}:${createHash('sha256').update(JSON.stringify(args)).digest('hex')}`
  const bytes = createHash('sha256').update(source).digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Resolve one Microsoft 365 mail account through BOTH Microsoft capability
 * selection AND per-agent `MailboxAgentAccess` grant, and stamp `user` read scope
 * before any Graph call.
 */
export const resolveM365AccountForAgent = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: Extract<MicrosoftCapabilityId, 'mail.read' | 'mail.write' | 'mail.send'>,
  requestedAccountId?: string,
): Promise<{ accountId: string; userId: string }> => {
  const userId = resolveMicrosoftActingUserId(context)
  const organizationId = context.channel.organizationId
  const teamId = resolveRunTeamId(context)
  recordMicrosoftRead(context, userId)
  recordPrivateMailRead(context, userId)

  let selected: { id: string }
  try {
    selected = await selectUserMicrosoftConnection(context.prisma, {
      capabilityId,
      ...(requestedAccountId ? { connectionId: requestedAccountId } : {}),
      organizationId,
      teamId,
      userId,
    })
  } catch (error) {
    return explainMicrosoftCredentialFailure(context, capabilityId, userId, error)
  }

  const grant = await context.prisma.commsConnection.findFirst({
    where: {
      id: selected.id,
      mailboxAgentAccess: { some: { agentId: context.agentId, ownerUserId: userId } },
      organizationId,
      ownerUserId: userId,
      provider: 'microsoft',
      teamId,
    },
    select: { id: true },
  })
  if (!grant) {
    throw new Error(
      `This agent is not granted access to that Microsoft 365 mailbox. Enable it under Agents with access `
      + `in Mail settings or on ${MICROSOFT_365_LINK}.`,
    )
  }
  return { accountId: grant.id, userId }
}
