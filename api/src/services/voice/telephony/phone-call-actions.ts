import type { AuthorizedActionContext } from '@nessie/schemas'
import { parsePhoneVoiceBinding } from '@nessie/db'
import { z } from 'zod'
import {
  smsDestinationCountry, dispatchOutboundPhoneCall, assertExternalPhoneDestination,
  lockSmsNumber, personalSmsOwnerHome, SmsDomainError, twilioControlVoiceCall, twilioReadVoiceCall,
} from '@nessie/team-admin'
import type { RouteDeps } from '../../../routes/types.js'
import type { CommsSmsRuntime } from '../../../routes/comms/sms-runtime.js'
import { admitPaidPhoneCall, PhoneBillingOperation, type TelephoneModel } from './phone-paid-admission.js'
import { configurePhoneVoiceGrants } from './phone-voice-grants.js'
import { uoaVoiceBilling } from './uoa-voice-billing.js'
import { reconcilePhoneBilling } from './phone-billing-recovery.js'
import { publicPhoneTransfer, requestPhoneTransfer } from './phone-transfer.js'

export const PhoneCallId = z.string().uuid()
export const PhoneCallTransferInput = z.object({
  to: z.string().regex(/^\+[1-9]\d{6,14}$/), idempotencyKey: z.string().uuid(),
}).strict()
export const PhoneCallPlaceInput = PhoneCallTransferInput.extend({ numberId: z.string().uuid() })

export const placePhoneCall = async (deps: RouteDeps, sms: CommsSmsRuntime | null,
  resolveModel: (agentId: string) => Promise<TelephoneModel | null>, actor: AuthorizedActionContext,
  body: z.infer<typeof PhoneCallPlaceInput>) => {
  if (!sms || !deps.ledgerIdentity) throw new SmsDomainError('VOICE_UNAVAILABLE', 503)
  const country = await smsDestinationCountry(sms.provider, body.to)
  const call = await deps.prisma.$transaction(async tx => {
    await lockSmsNumber(tx, body.numberId)
    const prior = await tx.phoneCall.findUnique({ where: { idempotencyKey: body.idempotencyKey } })
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: body.numberId, endedAt: null,
      endpoint: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId },
      number: { voiceAllowed: true, voiceCapable: true, accountSid: sms.provider.config.accountSid,
        status: { in: ['setup', 'active'] } } }, include: { number: true, voiceBindingAgent: true } })
    if (!allocation) throw new SmsDomainError('VOICE_NUMBER_UNAVAILABLE', 404)
    if (allocation.number.country !== country) throw new SmsDomainError('VOICE_DOMESTIC_ONLY', 400)
    await assertExternalPhoneDestination(tx, body.to)
    if (allocation.personalOwnerSub && actor.actionContext.uoaIdentity?.subject !== allocation.personalOwnerSub) {
      throw new SmsDomainError('VOICE_PERSONAL_OWNER_REQUIRED', 403)
    }
    const binding = parsePhoneVoiceBinding(allocation.voiceBinding)
    const bindingAgent = allocation.voiceBindingAgent
    const home = !binding && allocation.personalOwnerSub ? await personalSmsOwnerHome(tx, {
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
      ownerSubject: allocation.personalOwnerSub,
    }) : null
    if (binding && (!binding.outboundEnabled || !bindingAgent || bindingAgent.deletedAt
      || bindingAgent.organizationId !== actor.tenant.organizationId
      || bindingAgent.teamId !== actor.tenant.teamId || bindingAgent.visibility !== 'team'
      || bindingAgent.executionMode === 'external_mcp')) throw new SmsDomainError('VOICE_AGENT_UNAVAILABLE', 409)
    const agentId = binding?.agentId ?? home?.agentId
    if (!agentId) throw new SmsDomainError('VOICE_AGENT_UNAVAILABLE', 409)
    if (prior) {
      if (prior.organizationId !== actor.tenant.organizationId || prior.teamId !== actor.tenant.teamId
        || prior.allocationId !== allocation.id || prior.toNumber !== body.to
        || prior.direction !== 'outbound') throw new SmsDomainError('VOICE_CALL_KEY_REUSED', 409)
      return prior
    }
    return tx.phoneCall.create({ data: { id: body.idempotencyKey, idempotencyKey: body.idempotencyKey,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, allocationId: allocation.id,
      agentId, bindingRevision: binding?.revision ?? 0,
      initiatedBySubject: actor.actionContext.uoaIdentity?.subject ?? null,
      accountSid: sms.provider.config.accountSid, direction: 'outbound',
      fromNumber: allocation.number.number, toNumber: body.to, callerAccessScope: 'external_recipient' } })
  })
  if (call.dispatchState !== 'pending') return { id: call.id, state: call.dispatchState }
  await configurePhoneVoiceGrants({ prisma: deps.prisma, sms, actor, numberId: body.numberId,
    assuranceResolver: deps.uoaAssuranceResolver,
    teamId: actor.tenant.teamId!, outboundDestination: body.to })
  const paid = await admitPaidPhoneCall({ prisma: deps.prisma, call,
    identity: deps.ledgerIdentity, resolveModel })
  const operation = await deps.prisma.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  const saved = PhoneBillingOperation.parse(operation.input)
  const claim = await uoaVoiceBilling().claim({ product: 'nessie', dispatch_id: paid.id,
    request_fingerprint: saved.fingerprint })
  if (claim.state !== 'dispatching' || !claim.dispatch_token) throw new Error('Telephone dispatch not admitted')
  const result = await dispatchOutboundPhoneCall({ prisma: deps.prisma, provider: sms.provider,
    callId: paid.id, publicOrigin: new URL(sms.publicInboundUrl).origin,
    maxDurationSeconds: saved.maxDurationSeconds })
  if (result.call?.providerCallSid) await reconcilePhoneBilling(deps.prisma, paid.id).catch(() => undefined)
  return { id: paid.id, state: result.state }
}

export const endPhoneCall = async (deps: RouteDeps, sms: CommsSmsRuntime | null,
  actor: AuthorizedActionContext, callId: string) => {
  const call = await deps.prisma.phoneCall.findFirst({ where: { id: callId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
  if (!call) throw new SmsDomainError('VOICE_CALL_NOT_FOUND', 404)
  if (call.endedAt) return { id: call.id, status: call.status }
  if (!sms || !call.providerCallSid || call.accountSid !== sms.provider.config.accountSid) {
    throw new SmsDomainError('VOICE_CALL_NOT_CONNECTED', 409)
  }
  try {
    const provider = await twilioReadVoiceCall(sms.provider, call.providerCallSid)
    if (provider.from !== call.fromNumber || provider.to !== call.toNumber) {
      throw new SmsDomainError('VOICE_CALL_CHANGED', 409)
    }
    const terminal = ['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(provider.status)
    const ended = terminal ? provider : await twilioControlVoiceCall(sms.provider, {
      sid: call.providerCallSid, action: 'end',
        publicOrigin: new URL(sms.publicInboundUrl).origin })
    if (['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(ended.status)) {
      await deps.prisma.phoneCall.updateMany({ where: { id: call.id, endedAt: null,
        providerCallSid: call.providerCallSid }, data: { status: ended.status, endedAt: new Date() } })
    }
    await reconcilePhoneBilling(deps.prisma, call.id).catch(() => undefined)
    return { id: call.id, status: ended.status }
  } catch (error) {
    if (error instanceof SmsDomainError) throw error
    throw new SmsDomainError('VOICE_CALL_END_UNAVAILABLE', 503)
  }
}

export const transferPhoneCall = async (deps: RouteDeps, sms: CommsSmsRuntime | null,
  actor: AuthorizedActionContext, callId: string, body: z.infer<typeof PhoneCallTransferInput>) => {
  const call = await deps.prisma.phoneCall.findFirst({ where: { id: callId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
  if (!call) throw new SmsDomainError('VOICE_CALL_NOT_FOUND', 404)
  if (!sms) throw new SmsDomainError('VOICE_UNAVAILABLE', 503)
  return publicPhoneTransfer(await requestPhoneTransfer({ prisma: deps.prisma, sms, actor, call,
    to: body.to, idempotencyKey: body.idempotencyKey }))
}
