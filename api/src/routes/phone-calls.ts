import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authorizePhoneCalls, resolvePhoneCallAccess } from './phone-call-access.js'
import { mayReadPhoneTranscript, phoneCallListWhere } from '../services/voice/telephony/phone-call-transcript.js'
import { registerPhoneCallLifecycleRoutes } from './phone-call-lifecycle.js'
import { recoverPhoneTransfers } from '../services/voice/telephony/phone-transfer-recovery.js'
import { smsDestinationCountry, dispatchOutboundPhoneCall,
  assertExternalPhoneDestination, lockSmsNumber, personalSmsOwnerHome, SmsDomainError,
  twilioControlVoiceCall, twilioReadVoiceCall } from '@nessie/team-admin'
import { parseInput, sendApiError } from '../lib/api.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { admitPaidPhoneCall, PhoneBillingOperation, type TelephoneModel } from
  '../services/voice/telephony/phone-paid-admission.js'
import { configurePhoneVoiceGrants } from '../services/voice/telephony/phone-voice-grants.js'
import { uoaVoiceBilling } from '../services/voice/telephony/uoa-voice-billing.js'
import { reconcilePhoneBilling } from '../services/voice/telephony/phone-billing-recovery.js'
import { readPhoneCallUsage } from '../services/voice/telephony/phone-call-usage.js'

export const registerPhoneCallRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
  resolveModel: (agentId: string) => Promise<TelephoneModel | null>) => {
  registerPhoneCallLifecycleRoutes(app, deps, sms)
  let recovering = false
  const recover = async () => {
    if (recovering) return
    recovering = true
    try {
      if (sms) await recoverPhoneTransfers(deps.prisma, sms)
      const operations = await deps.prisma.smsOperation.findMany({ where: { kind: 'voice_call',
        state: 'active' }, orderBy: { updatedAt: 'asc' }, take: 20 })
      for (const operation of operations) {
        await reconcilePhoneBilling(deps.prisma, operation.key).catch(() => undefined)
        await deps.prisma.smsOperation.updateMany({ where: { id: operation.id, state: 'active' },
          data: { updatedAt: new Date() } })
      }
    } finally { recovering = false }
  }
  const timer = setInterval(() => { void recover().catch(() => undefined) }, 30_000)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
  app.get('/api/voice/telephone/calls', async (request, reply) => {
    const access = await resolvePhoneCallAccess(deps, request, reply, false)
    if (!access) return reply
    const { actor } = access
    const calls = await deps.prisma.phoneCall.findMany({ where: phoneCallListWhere({
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
      subject: actor.actionContext.uoaIdentity?.subject ?? null, canManageTeam: access.canManageTeam,
    }), orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, direction: true, fromNumber: true, toNumber: true, status: true,
      billingState: true, dispatchState: true, createdAt: true, answeredAt: true, endedAt: true, agentId: true,
      callerSubject: true, initiatedBySubject: true, durationSeconds: true, consumedCredits: true,
      transfer: { select: { id: true, toNumber: true, state: true, providerStatus: true,
        billingState: true, deadline: true, createdAt: true, durationSeconds: true,
        consumedCredits: true } } } })
    return { calls: calls.map(({ callerSubject, initiatedBySubject, transfer, consumedCredits, ...call }) => ({ ...call,
      participantSubject: call.direction === 'inbound' ? callerSubject : initiatedBySubject,
      consumedCredits: consumedCredits?.toString() ?? null,
      historyAvailable: mayReadPhoneTranscript({ ...call, callerSubject, initiatedBySubject },
        actor.actionContext.uoaIdentity?.subject ?? null),
      transfer: transfer ? { id: transfer.id, to: transfer.toNumber, state: transfer.state,
        status: transfer.providerStatus, billingState: transfer.billingState,
        deadline: transfer.deadline, createdAt: transfer.createdAt,
        durationSeconds: transfer.durationSeconds,
        consumedCredits: transfer.consumedCredits?.toString() ?? null } : null,
    })) }
  })
  app.get('/api/voice/telephone/usage', async (request, reply) => {
    const access = await resolvePhoneCallAccess(deps, request, reply)
    if (!access) return reply
    const query = parseInput(z.object({ month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/).optional() })
      .strict(), request.query, reply, 'query')
    if (!query) return reply
    const month = query.month ?? new Date().toISOString().slice(0, 7)
    return readPhoneCallUsage(deps.prisma, { organizationId: access.actor.tenant.organizationId,
      teamId: access.actor.tenant.teamId!, month })
  })
  app.post('/api/voice/telephone/calls', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const body = parseInput(z.object({ numberId: z.string().uuid(), idempotencyKey: z.string().uuid(),
      to: z.string().regex(/^\+[1-9]\d{6,14}$/) }).strict(), request.body, reply)
    if (!actor || !body) return reply
    if (!sms || !deps.ledgerIdentity) return sendApiError(reply, 503, 'VOICE_UNAVAILABLE', 'Calling unavailable')
    try {
      const country = await smsDestinationCountry(sms.provider, body.to)
      const call = await deps.prisma.$transaction(async tx => {
        await lockSmsNumber(tx, body.numberId)
        const prior = await tx.phoneCall.findUnique({ where: { idempotencyKey: body.idempotencyKey } })
        const allocation = await tx.smsAllocation.findFirst({ where: { numberId: body.numberId, endedAt: null,
          endpoint: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId },
          number: { voiceAllowed: true, voiceCapable: true, accountSid: sms.provider.config.accountSid,
            status: { in: ['setup', 'active'] } } }, include: { number: true, voiceBinding: { include: { agent: true } } } })
        if (!allocation) throw new SmsDomainError('VOICE_NUMBER_UNAVAILABLE', 404)
        if (allocation.number.country !== country) throw new SmsDomainError('VOICE_DOMESTIC_ONLY', 400)
        await assertExternalPhoneDestination(tx, body.to)
        if (allocation.personalOwnerSub && actor.actionContext.uoaIdentity?.subject !== allocation.personalOwnerSub) {
          throw new SmsDomainError('VOICE_PERSONAL_OWNER_REQUIRED', 403)
        }
        const binding = allocation.voiceBinding
        const home = !binding && allocation.personalOwnerSub ? await personalSmsOwnerHome(tx, {
          organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
          ownerSubject: allocation.personalOwnerSub,
        }) : null
        if (binding && (!binding.outboundEnabled || binding.agent.deletedAt
          || binding.agent.organizationId !== actor.tenant.organizationId
          || binding.agent.teamId !== actor.tenant.teamId || binding.agent.visibility !== 'team'
          || binding.agent.executionMode === 'external_mcp')) throw new SmsDomainError('VOICE_AGENT_UNAVAILABLE', 409)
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
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code,
        error.code === 'VOICE_DOMESTIC_ONLY' ? 'Calls are limited to the number’s own country.'
          : error.code === 'VOICE_AGENT_DESTINATION_BLOCKED' ? 'This destination cannot be called.'
          : error.code === 'VOICE_CALL_KEY_REUSED' ? 'This call request key belongs to a different call.'
            : 'The selected number or call responder is unavailable.')
      return sendApiError(reply, 503, 'VOICE_UNAVAILABLE', 'The call could not be admitted. No automatic redial was attempted.')
    }
  })
  app.post('/api/voice/telephone/calls/:callId/end', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const params = parseInput(z.object({ callId: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!actor || !params) return reply
    const call = await deps.prisma.phoneCall.findFirst({ where: { id: params.callId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
    if (!call) return sendApiError(reply, 404, 'VOICE_CALL_NOT_FOUND', 'Call not found')
    if (call.endedAt) return { id: call.id, status: call.status }
    if (!sms || !call.providerCallSid || call.accountSid !== sms.provider.config.accountSid) {
      return sendApiError(reply, 409, 'VOICE_CALL_NOT_CONNECTED', 'The call is not connected')
    }
    try {
      const provider = await twilioReadVoiceCall(sms.provider, call.providerCallSid)
      if (provider.from !== call.fromNumber || provider.to !== call.toNumber) {
        return sendApiError(reply, 409, 'VOICE_CALL_CHANGED', 'The provider call does not match')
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
    } catch {
      return sendApiError(reply, 503, 'VOICE_CALL_END_UNAVAILABLE', 'The call could not be ended')
    }
  })
}
