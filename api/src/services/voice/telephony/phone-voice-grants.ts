import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { parsePhoneVoiceBinding } from '@nessie/db'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { BILLING_VOICE_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { lockSmsNumber, personalSmsOwnerHome, SmsDomainError, resolveSelectedTeamManagement,
  twilioSetVoiceWebhook, type CommsSmsRuntime } from '@nessie/team-admin'
import { createUoaBillingClient, createUoaBillingSubjectBody } from '../../uoa-billing-client.js'
import { uoaVoiceBilling, VoiceGrantSchema } from './uoa-voice-billing.js'
import { z } from 'zod'

export const StoredVoiceGrant = z.object({
  sponsorOrigin: AuthorizedActionContextSchema.optional(), allocationId: z.string().uuid(), numberId: z.string().uuid(),
  resourceId: z.string(), agentId: z.string().uuid(), revision: z.number().int(),
  bindingRevision: z.number().int().nullable(), ownerSubject: z.string().nullable(),
  direction: z.enum(['inbound', 'outbound']), destinations: z.array(z.string()), grantId: z.string().nullable(),
  // Grants made before calls could outlast four minutes carry no duration; they were 240 seconds.
  maxDurationSeconds: z.number().int().optional() })

/** The longest call one grant may fund: Twilio's own maximum call length and
 * UOA's voice protocol maximum. Each call still reserves only what its
 * organisation's credits cover; see `reservePhoneCallTime`.
 */
export const PHONE_CALL_MAX_SECONDS = 14_400

const grantKey = (allocation: string, revision: number, direction: string) => {
  const hex = createHash('sha256')
    .update(`voice-grant:${allocation}:${revision}:${direction}:${PHONE_CALL_MAX_SECONDS}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** Number selection is the explicit prepaid consent doorway. UOA owns the
 * grant; this operation log retains only its scoped reference for recovery.
 */
export const configurePhoneVoiceGrants = async (input: {
  prisma: PrismaClient; sms: CommsSmsRuntime; actor: AuthorizedActionContext; numberId: string; teamId: string
  outboundDestination?: string; assuranceResolver: UoaAssuranceResolver
}) => {
  const { prisma, sms, actor, numberId, teamId, assuranceResolver } = input
  const machine = uoaVoiceBilling()
  const access = await resolveSelectedTeamManagement(prisma, actor, { assuranceResolver })
  if (actor.actor.actorType !== 'user' || !actor.actionContext.uoaIdentity || !access.canManageTeam || !access.isTeamMember || access.teamId !== teamId) {
    throw new SmsDomainError('FORBIDDEN', 403)
  }
  const allocation = await prisma.smsAllocation.findFirst({ where: { numberId, endedAt: null,
    endpoint: { organizationId: actor.tenant.organizationId, teamId } },
  include: { number: true } })
  if (!allocation?.number.providerSid) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  const number = allocation.number
  const voiceBinding = parsePhoneVoiceBinding(allocation.voiceBinding)
  const home = allocation.personalOwnerSub && !voiceBinding
    ? await personalSmsOwnerHome(prisma, { organizationId: actor.tenant.organizationId,
      teamId, ownerSubject: allocation.personalOwnerSub }) : null
  const agentId = voiceBinding?.agentId ?? home?.agentId
  const revision = number.revision
  const existing = await prisma.smsOperation.findMany({ where: { numberId, kind: 'voice_grant',
    state: { in: ['active', 'pending', 'retiring'] } } })
  const directions: Array<'inbound' | 'outbound'> = input.outboundDestination ? ['outbound'] : ['inbound']
  // A shorter grant is replaced only where this request grants anew, so an
  // outbound call never takes the number's inbound grant away.
  const replacing = (frozen: z.infer<typeof StoredVoiceGrant>) => frozen.maxDurationSeconds !== PHONE_CALL_MAX_SECONDS
    && directions.includes(frozen.direction)
    && (frozen.direction === 'inbound' || frozen.destinations.includes(input.outboundDestination ?? ''))
  for (const operation of existing) {
    const frozen = StoredVoiceGrant.parse(operation.input)
    if (number.voiceAllowed && frozen.allocationId === allocation.id
      && frozen.bindingRevision === (voiceBinding?.revision ?? null)
      && frozen.ownerSubject === allocation.personalOwnerSub && frozen.agentId === agentId
      && !replacing(frozen)) continue
    await prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'retiring' } })
    if (frozen.grantId) await machine.grantRevoke({ product: 'nessie', grant_id: frozen.grantId })
    await prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'retired' } })
  }
  const voiceUrl = new URL('/api/voice/telephone/incoming', sms.publicInboundUrl).toString()
  if (!number.voiceAllowed) {
    await twilioSetVoiceWebhook(sms.provider, { sid: number.providerSid!, phoneNumber: number.number,
      url: voiceUrl, enabled: false, voiceOnly: number.smsCapable === false })
    return
  }
  if (!agentId) throw new SmsDomainError('VOICE_DESTINATION_REQUIRED')
  const acquired = await prisma.smsOperation.findFirst({ where: { numberId, kind: 'acquire', state: 'succeeded' } })
  if (!acquired) throw new SmsDomainError('VOICE_BILLING_UNAVAILABLE', 503)
  const billing = await createUoaBillingClient(prisma, actor, { assuranceResolver })
  for (const direction of directions) {
    const key = grantKey(allocation.id, revision, `${direction}:${input.outboundDestination ?? ''}`)
    const frozen = { sponsorOrigin: captureHumanAuthorityReference(actor), allocationId: allocation.id,
      numberId, resourceId: acquired.id,
      agentId, revision, bindingRevision: voiceBinding?.revision ?? null,
      ownerSubject: allocation.personalOwnerSub, direction,
      destinations: input.outboundDestination ? [input.outboundDestination] : [], grantId: null,
      maxDurationSeconds: PHONE_CALL_MAX_SECONDS }
    const operation = await prisma.smsOperation.upsert({ where: { organizationId_key: {
      organizationId: actor.tenant.organizationId, key,
    } }, create: { organizationId: actor.tenant.organizationId, actorUserId: actor.actor.actorId,
      numberId, key, kind: 'voice_grant', state: 'pending', input: frozen }, update: {} })
    if (operation.kind !== 'voice_grant') throw new SmsDomainError('OPERATION_KEY_REUSED')
    if (operation.state === 'active') {
      // Reconfirm a grant created before the sponsor proof was retained.
      if (operation.actorUserId === actor.actor.actorId && !StoredVoiceGrant.parse(operation.input).sponsorOrigin) {
        await prisma.smsOperation.updateMany({ where: { id: operation.id, state: 'active' },
          data: { input: { ...(operation.input as Prisma.InputJsonObject), sponsorOrigin: frozen.sponsorOrigin } } })
      }
      continue
    }
    if (operation.actorUserId !== actor.actor.actorId) throw new SmsDomainError('FORBIDDEN', 403)
    if (operation.state !== 'pending') throw new SmsDomainError('VOICE_GRANT_RETIRED')
    const grant = VoiceGrantSchema.parse(await billing.post(BILLING_VOICE_PATHS.grant, {
      ...createUoaBillingSubjectBody(billing.subject), idempotency_key: operation.id,
      number_id: acquired.id, allocation_id: allocation.id, delegate_id: agentId, direction,
      purpose: 'agent_call', max_duration_seconds: PHONE_CALL_MAX_SECONDS, max_concurrent_calls: 1,
      destinations: frozen.destinations,
    }))
    if (grant.number_id !== acquired.id || grant.allocation_id !== allocation.id
      || grant.delegate_id !== agentId || grant.direction !== direction
      || grant.purpose !== 'agent_call' || grant.state !== 'active') {
      throw new SmsDomainError('VOICE_GRANT_INVALID', 502)
    }
    const admitted = await prisma.$transaction(async tx => {
      await lockSmsNumber(tx, numberId)
      const current = await tx.smsAllocation.findFirst({ where: { id: allocation.id, endedAt: null,
        number: { revision, voiceAllowed: true } } })
      // Retain a returned grant even if the binding changed, so a retry can revoke it.
      await tx.smsOperation.update({ where: { id: operation.id }, data: {
        state: current ? 'active' : 'retiring', input: { ...frozen, grantId: grant.id } as Prisma.InputJsonObject,
      } })
      return Boolean(current)
    })
    if (!admitted) {
      await machine.grantRevoke({ product: 'nessie', grant_id: grant.id })
      throw new SmsDomainError('REVISION_CHANGED')
    }
  }
  await twilioSetVoiceWebhook(sms.provider, { sid: number.providerSid!, phoneNumber: number.number,
    url: voiceUrl, enabled: true, voiceOnly: number.smsCapable === false })
}
