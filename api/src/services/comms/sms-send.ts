import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  createUoaSmsRuntime, smsDestinationCountry, SmsDomainError, startCommsSmsConversation, smsReplyDependencies,
} from '@nessie/team-admin'
import type { CommsSmsRuntime, CommsSmsReplyInput, SmsPrepaidAuthority } from '@nessie/team-admin'
import { createUoaBillingClient, UoaBillingError } from '../uoa-billing-client.js'
import { createUoaSmsBilling } from '../uoa-sms-billing.js'
import { eligibleCommsAssignees } from './access.js'

/** Why a person's SMS send is refused, as the route answers it. */
export class CommsSmsSendFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/**
 * A person's text is paid from the team's prepaid credits: UOA's machine runtime holds and settles it, and the
 * person's own billing session reserves it, for the channel's team only.
 */
export const humanSmsPrepaid = async (
  prisma: PrismaClient, sms: CommsSmsRuntime, actor: AuthorizedActionContext, teamId: string,
): Promise<SmsPrepaidAuthority> => {
  const machine = createUoaSmsRuntime()
  if (!machine) throw new CommsSmsSendFailure(503, 'PREPAID_UNAVAILABLE', 'SMS payment authority unavailable')
  const billing = createUoaSmsBilling(await createUoaBillingClient(prisma, actor), actor.tenant.organizationId)
  return { ...machine, reserve: async (binding) => {
    if (binding.teamId !== teamId) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
    const country = await smsDestinationCountry(sms.provider, binding.to)
    try { await billing.reserve(binding, country) } catch (error) {
      if (error instanceof UoaBillingError && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS') {
        throw new SmsDomainError(error.code, 402)
      }
      throw error
    }
  } }
}

/** The person may send on the channel now: a responder or manager grant, and a member of its team. */
const mayTextFrom = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpoint: { id: string; teamId: string },
) => {
  const grant = await prisma.commsEndpointGrant.findUnique({
    where: { endpointId_userId: { endpointId: endpoint.id, userId: actor.actor.actorId } }, select: { role: true },
  })
  if (grant?.role !== 'responder' && grant?.role !== 'manager') return false
  const members = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId])
  return members.some((user) => user.id === actor.actor.actorId)
}

/**
 * A person texts a customer first from the selected team's SMS channel. The conversation it opens is theirs;
 * a number that already has one on the channel answers with that conversation and sends nothing.
 */
export const startHumanSmsConversation = async (
  deps: { prisma: PrismaClient; sms: CommsSmsRuntime | null },
  actor: AuthorizedActionContext,
  input: { endpointId: string; to: string; body: string; idempotencyKey: string },
) => {
  const { prisma, sms } = deps
  const endpoint = await prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: actor.tenant.organizationId, provider: 'sms' }, select: { id: true, teamId: true } })
  if (!endpoint || !sms) throw new CommsSmsSendFailure(404, 'NOT_FOUND', 'SMS channel not found')
  if (actor.tenant.teamId !== endpoint.teamId) {
    throw new CommsSmsSendFailure(409, 'PREPAID_SCOPE_CHANGED', 'Select the team assigned to this phone number')
  }
  if (!await mayTextFrom(prisma, actor, endpoint)) {
    throw new CommsSmsSendFailure(403, 'FORBIDDEN', 'You cannot send from this channel')
  }
  const sendInput: Omit<CommsSmsReplyInput, 'conversationId' | 'streamId' | 'inReplyToMessageId'
    | 'expectedRevision' | 'expectedSendFenceRevision'> = {
    organizationId: actor.tenant.organizationId, idempotencyKey: input.idempotencyKey, body: input.body,
    author: { kind: 'person', userId: actor.actor.actorId },
    authorize: () => mayTextFrom(prisma, actor, endpoint),
    prepaid: await humanSmsPrepaid(prisma, sms, actor, endpoint.teamId),
  }
  try {
    return await startCommsSmsConversation(prisma, { ...sendInput, endpointId: endpoint.id, to: input.to },
      smsReplyDependencies(sms, sendInput))
  } catch (error) {
    if (error instanceof SmsDomainError) throw new CommsSmsSendFailure(error.status, error.code, error.message)
    throw error
  }
}
