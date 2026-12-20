import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { lockTriggerLaunchRevision } from '@nessie/db'
import { claimPersonalSmsInference } from './personal-sms-inference.js'
import { createHash } from 'node:crypto'
import type { Message, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, isJsonRecord, resolveLiveEntitlementDecision, type ModelClient } from '@nessie/runtime'
import { loadConfig } from '@nessie/config'
import { reasoningEffortForAgentEffort, withActionContext } from '@nessie/schemas'
import { isOrganisationModelLane, resolveOrganisationModel, personalSmsOwnerHome, personalSmsScope,
  SmsInboundWebhook, SmsDomainError,
  smsAgentPrepaidAuthority, smsAgentGrantAuthorized, sendPrivateSms, resolveCommsSmsRuntime,
  smsReplyDependencies } from '@nessie/team-admin'
import { buildAgentActorContext } from './agent-run-start.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'
import { personalSmsOwnerRunReply, PERSONAL_SMS_REPLY_LIFETIME_MS } from './personal-sms-owner-run.js'
import { personalSmsGuestTurn } from './personal-sms-guest-turn.js'
import { personalSmsGuestAvailability } from './personal-sms-guest-calendar.js'
import { requestPersonalSmsBooking } from './personal-sms-booking.js'
import { sendPersonalSmsRefusal } from './personal-sms-refusal.js'
import { personalSmsAdmissionCurrent } from './personal-sms-admission.js'

export const executePersonalSmsReply = async (deps: {
  prisma: PrismaClient; modelClient: Pick<ModelClient, 'chatResult'>; modelProvider: string
}, receiptId: string): Promise<void> => {
  const { prisma } = deps
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: receiptId }, include: {
    allocation: { include: { endpoint: true } },
  } })
  if (receipt?.senderAdmissionStatus === 'denied') {
    await sendPersonalSmsRefusal(prisma, receiptId)
    return
  }
  const allocation = receipt?.allocation
  if (!receipt || !allocation || !personalSmsScope(receipt, allocation)) return
  const event = SmsInboundWebhook.parse(receipt.fields)
  if (event.OptOutType || event.NumMedia !== '0' || event.Body.length > 1600
    || Date.now() - receipt.receivedAt.getTime() > (receipt.senderAccessScope === 'personal_owner'
      ? PERSONAL_SMS_REPLY_LIFETIME_MS : 5 * 60_000)) return
  const endpoint = allocation.endpoint
  const home = await personalSmsOwnerHome(prisma, { organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, ownerSubject: receipt.personalOwnerSub! })
  const sender = await prisma.user.findUnique({ where: { uoaSub: receipt.senderSubject! }, select: { id: true } })
  if (!home || !sender) return
  const delegate = await prisma.commsEndpointAgentAccess.findFirst({ where: {
    endpointId: endpoint.id, mode: 'auto',
  }, include: { agent: true, personalSmsTrigger: { select: { id: true, agentId: true,
    launchRevision: true, enabled: true, status: true } } } })
  if (!delegate || delegate.agent.deletedAt || delegate.agent.executionMode !== 'inference') return
  const trigger = delegate.personalSmsTrigger
  if (!trigger?.enabled || trigger.status !== 'active' || trigger.agentId !== delegate.agentId) return
  const agent = delegate.agent
  if (agent.id !== home.agentId && (agent.organizationId !== endpoint.organizationId
    || agent.teamId !== endpoint.teamId || agent.agentKind !== 'shared' || agent.visibility !== 'team')) return
  // Explicit model selections must never silently route through a different provider/funding source.
  if (receipt.senderAccessScope !== 'personal_owner' && (agent.modelSubscriptionId
    || agent.localInferenceBindingId || agent.routingProfileId
    || agent.provider && agent.provider !== deps.modelProvider)) {
    throw new SmsDomainError('PERSONAL_SMS_MODEL_UNAVAILABLE')
  }
  // A guest reply on the organisation's models answers on the agent's tier
  // under its team's residency, and only through this deployment's own route:
  // the client cannot reach another service, and nothing falls back.
  const modelConfig = loadConfig().model
  const tierModel = isOrganisationModelLane(agent) ? await resolveOrganisationModel(prisma, {
    config: modelConfig, levelAccess: 'apply', organizationId: endpoint.organizationId,
    teamId: agent.teamId ?? endpoint.teamId, thinking: agent.thinking, tier: agent.modelTier,
  }) : null
  if (tierModel && (tierModel.kind === 'unavailable'
    || tierModel.provider !== (modelConfig.serviceId ?? modelConfig.provider))) {
    throw new SmsDomainError('PERSONAL_SMS_MODEL_UNAVAILABLE')
  }
  const guestModel = tierModel ? {
    model: tierModel.model,
    reasoningEffort: reasoningEffortForAgentEffort(tierModel.kind === 'assigned' ? tierModel.effort : agent.effort),
  } : agent.model ? { model: agent.model } : {}
  const runtime = resolveCommsSmsRuntime({ prisma, env: process.env, warn: () => undefined })
  if (!runtime) throw new SmsDomainError('SMS_PROVIDER_UNAVAILABLE', 503)
  const authorize = async () => {
    const current = await prisma.smsAllocation.findUnique({ where: { id: allocation.id }, include: { endpoint: true } })
    const currentDelegate = await prisma.commsEndpointAgentAccess.findUnique({ where: { id: delegate.id },
      include: { personalSmsTrigger: { select: { id: true, launchRevision: true, enabled: true, status: true } } } })
    if (!current || !personalSmsScope(receipt, current)
      || currentDelegate?.updatedAt.getTime() !== delegate.updatedAt.getTime()
      || currentDelegate.mode !== 'auto' || currentDelegate.personalSmsTrigger?.id !== trigger.id
      || currentDelegate.personalSmsTrigger.launchRevision !== trigger.launchRevision
      || !currentDelegate.personalSmsTrigger.enabled || currentDelegate.personalSmsTrigger.status !== 'active') return false
    if (!await personalSmsAdmissionCurrent({ organizationId: endpoint.organizationId,
      teamId: endpoint.teamId, ownerSubject: receipt.personalOwnerSub, subject: receipt.senderSubject!,
      tokenVersion: receipt.senderTokenVersion!, fields: receipt.fields })) return false
    const [ownerAccess, senderAccess] = await Promise.all([home.ownerUserId, sender.id].map(userId =>
      resolveLiveEntitlementDecision(prisma, { organizationId: endpoint.organizationId,
        userId, allowStoredIdentity: true })))
    if (!ownerAccess || !senderAccess || [ownerAccess, senderAccess].some(access => access.status !== 'allowed'
      || access.entitlements.kind !== 'uoa' || !access.entitlements.teamIds.includes(endpoint.teamId))) return false
    const link = await prisma.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
      organizationId: endpoint.organizationId, userId: sender.id, productSlug: 'nessie',
    } } })
    return link?.status === 'linked' && link.uoaSub === receipt.senderSubject
      && link.uoaTokenVersion === receipt.senderTokenVersion && await smsAgentGrantAuthorized(prisma, {
        endpointId: endpoint.id, organizationId: endpoint.organizationId, grantedByUserId: delegate.grantedByUserId,
      })
  }
  if (!await authorize()) return
  const prepaid = await smsAgentPrepaidAuthority(prisma, { organizationId: endpoint.organizationId,
    endpointId: endpoint.id, agentId: agent.id, provider: runtime.provider })
  const billingOrigin = await captureClientsReplyBillingOrigin(prisma, { organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, grantorUserId: delegate.grantedByUserId })
  if (!billingOrigin) throw new SmsDomainError('PREPAID_AUTHORIZATION_REQUIRED')
  // Owner, sender, allocation and responder are separate immutable conversation dimensions.
  const conversationKey = createHash('sha256').update(JSON.stringify([
    allocation.id, receipt.personalOwnerSub, receipt.senderSubject, agent.id,
  ])).digest('hex')
  const thread = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-sms:${conversationKey}`}))`
    const previous = await tx.thread.findFirst({ where: { channelId: home.id,
      metadata: { path: ['personalSmsKey'], equals: conversationKey } } })
    const selected = previous ?? await tx.thread.create({ data: { channelId: home.id, agentId: home.agentId,
      startedByUserId: home.ownerUserId, title: 'SMS', metadata: { personalSmsKey: conversationKey,
        personalSmsAllocationId: allocation.id, personalSmsResponderId: agent.id,
        personalSmsSenderSubject: receipt.senderSubject,
        personalSmsScope: receipt.senderAccessScope } } })
    await tx.message.upsert({ where: { threadId_clientMessageId: {
      threadId: selected.id, clientMessageId: `personal-sms:${receipt.id}:inbound`,
    } }, update: {},
      create: { threadId: selected.id, role: 'user', userId: sender.id, content: event.Body,
        clientMessageId: `personal-sms:${receipt.id}:inbound`, metadata: { personalSmsReceiptId: receipt.id } } })
    return selected
  })
  const answerKey = { threadId_clientMessageId: { threadId: thread.id,
    clientMessageId: `personal-sms:${receipt.id}:reply` } }
  let answer: Message | null
  if (receipt.senderAccessScope === 'personal_owner') {
    const inbound = await prisma.message.findUniqueOrThrow({ where: { threadId_clientMessageId: {
      threadId: thread.id, clientMessageId: `personal-sms:${receipt.id}:inbound` } } })
    answer = await personalSmsOwnerRunReply(prisma, { receiptId: receipt.id, receivedAt: receipt.receivedAt,
      organizationId: endpoint.organizationId, teamId: endpoint.teamId, numberId: allocation.numberId,
      allocationId: allocation.id, agentId: agent.id, channelId: home.id, threadId: thread.id,
      messageId: inbound.id, ownerUserId: home.ownerUserId, grantorUserId: delegate.grantedByUserId,
      ownerSubject: receipt.personalOwnerSub!, ownerTokenVersion: receipt.senderTokenVersion!,
      projectId: home.projectId, delegateId: delegate.id, endpointId: endpoint.id,
      delegateRevision: delegate.updatedAt.toISOString(),
      triggerId: trigger.id, launchRevision: trigger.launchRevision })
  } else {
    answer = await prisma.message.findUnique({ where: answerKey })
  }
  if (!answer) {
    const now = Date.now()
    const counts = await Promise.all([60 * 60_000, 24 * 60 * 60_000].map(window => prisma.message.count({ where: {
      threadId: thread.id, role: 'user', clientMessageId: { startsWith: 'personal-sms:' },
      createdAt: { gte: new Date(now - window) },
    } })))
    if (counts[0]! > 8 || counts[1]! > 30) return
    const history = await prisma.message.findMany({ where: { threadId: thread.id,
      role: { in: ['user', 'assistant'] }, createdAt: { lte: new Date() },
      // Only SMS-authored rows enter this limited surface, never owner-authored web messages or tool results.
      OR: [{ clientMessageId: { startsWith: 'personal-sms:' } }],
    }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20 })
    const actor = withActionContext(buildAgentActorContext({ agentId: agent.id, channelId: home.id,
      organizationId: endpoint.organizationId, teamId: endpoint.teamId, threadId: thread.id,
      source: 'personal_sms' }), { billingOrigin })
    if ((agent.systemPrompt?.length ?? 0) + history.reduce((size, message) => size + message.content.length, 0)
      > 32_000) throw new SmsDomainError('PERSONAL_SMS_CONTEXT_TOO_LARGE')
    const inferenceKey = await claimPersonalSmsInference(prisma, { receiptId: receipt.id,
      organizationId: endpoint.organizationId, numberId: allocation.numberId, actorUserId: delegate.grantedByUserId,
      allocationId: allocation.id, agentId: agent.id, threadId: thread.id, triggerId: trigger.id,
      launchRevision: trigger.launchRevision, delegateRevision: delegate.updatedAt.toISOString() })
    try {
      const chatResult: ModelClient['chatResult'] = async (messages, options) => {
        if (!await authorize()) throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
        return deps.modelClient.chatResult(messages, options)
      }
      const result = await personalSmsGuestTurn({ modelClient: { chatResult }, agentName: agent.name,
        messages: history.reverse().map(message => ({ role: message.role as 'user' | 'assistant',
          content: message.content })),
        options: { maxTokens: 600, ...guestModel,
          usage: attributionFromActorContext(actor, { agentKind: agent.agentKind, systemComponent: 'personal-sms' }) },
        availability: window => personalSmsGuestAvailability(prisma, { organizationId: endpoint.organizationId,
          teamId: endpoint.teamId, ownerUserId: home.ownerUserId, window, authorize }),
        requestBooking: booking => requestPersonalSmsBooking(prisma, { receiptId: receipt.id,
          organizationId: endpoint.organizationId, teamId: endpoint.teamId, allocationId: allocation.id,
          numberId: allocation.numberId, ownerUserId: home.ownerUserId, agentId: home.agentId,
          responderId: agent.id, grantorUserId: delegate.grantedByUserId,
          delegateRevision: delegate.updatedAt.toISOString(), channelId: home.id,
          threadId: thread.id, projectId: home.projectId, booking, authorize }),
      })
      if (!result.text.trim() || [...result.text].length > 1600 || result.finishReason === 'length') {
        throw new SmsDomainError('PERSONAL_SMS_RESPONSE_UNAVAILABLE')
      }
      if (!await authorize()) throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
      answer = await prisma.$transaction(async tx => {
        if (!await lockLiveTriggerAgent(tx, agent.id)) throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
        await lockTriggerLaunchRevision(tx, trigger.id, trigger.launchRevision)
        const saved = await tx.message.upsert({ where: answerKey, update: {},
          create: { threadId: thread.id, role: 'assistant', agentId: agent.id, content: result.text,
            clientMessageId: `personal-sms:${receipt.id}:reply`, metadata: { personalSmsReceiptId: receipt.id,
              triggerId: trigger.id, launchRevision: trigger.launchRevision,
              delegateRevision: delegate.updatedAt.toISOString() } } })
        await tx.smsOperation.update({ where: { organizationId_key: {
          organizationId: endpoint.organizationId, key: inferenceKey,
        } }, data: { state: 'succeeded' } })
        return saved
      })
    } catch (error) {
      await prisma.smsOperation.updateMany({ where: { organizationId: endpoint.organizationId,
        key: inferenceKey, state: 'claimed' }, data: { state: 'uncertain' } })
      throw error
    }
  }
  if (receipt.senderAccessScope !== 'personal_owner') {
    const metadata = answer.metadata
    if (!isJsonRecord(metadata) || metadata.triggerId !== trigger.id
      || metadata.launchRevision !== trigger.launchRevision
      || metadata.delegateRevision !== delegate.updatedAt.toISOString()) {
      return
    }
  }
  if (!await authorize()) return
  await sendPrivateSms({ prisma, provider: runtime.provider, prepaid, organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, actorUserId: delegate.grantedByUserId, kind: 'personal_reply',
    numberId: allocation.numberId, destination: event.From, body: answer.content, dispatchId: answer.id,
    authorizeDestination: async () => await authorize() && await smsReplyDependencies(runtime, {
      organizationId: endpoint.organizationId, prepaid,
    }).authorizeDestination({ numberId: allocation.numberId, address: event.From, countries: [] }),
  })
}
