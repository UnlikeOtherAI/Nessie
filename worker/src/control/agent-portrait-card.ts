import type { Prisma } from '@prisma/client'
import { AGENT_PORTRAIT_OWNER_KIND, agentRealtimeScopes, agentWorkingInTeamWhere } from '@nessie/db'
import { prepareActorHumanAuthority, prepareSavedActorAuthority } from '@nessie/runtime'
import {
  AgentPortraitCardRequestSchema, AgentPortraitCardValuesSchema, parseAgentId, parseChannelId,
  parseOrganizationId, parseThreadId, parseUserId, type AgentPortraitCardDrawJobPayload,
} from '@nessie/schemas'
import {
  authorizeAgentPortraitTarget, generateAgentAvatar, generatedAvatarFields, lockAgentPortraitTarget,
  offeredPortraitStyles, portraitCardDrawing, sameAgentAvatarStyle,
} from '@nessie/team-admin'
import type { WorkerCoreSubscriptionDeps } from '../worker-runtime-types.js'

type PortraitDeps = Pick<WorkerCoreSubscriptionDeps,
  'prisma' | 'config' | 'fileService' | 'ledgerIdentity' | 'humanAuthorityAdmission' | 'uoaAssuranceResolver' | 'realtimeTransport'>
  & { generateAvatar?: typeof generateAgentAvatar }

export const drawConfirmedPortrait = async (
  deps: PortraitDeps,
  billing: AgentPortraitCardDrawJobPayload['billing'],
  job: AgentPortraitCardDrawJobPayload['target'],
) => {
  const { prisma, realtimeTransport } = deps
  const card = await prisma.agentCard.findFirst({
    where: { id: job.cardId, organizationId: billing.organizationId, resolvedByUserId: billing.userId,
      status: 'resolved', resolvedActionKey: 'generate' },
    select: {
      id: true, channelId: true, threadId: true, messageId: true, portraitRequest: true, resolutionValues: true,
    },
  })
  const request = AgentPortraitCardRequestSchema.safeParse(card?.portraitRequest).data
  if (!card || !request || request.teamId !== billing.teamId || request.outcome !== 'pending') return
  const { organizationId, userId, teamId } = billing
  const values = AgentPortraitCardValuesSchema.safeParse(card.resolutionValues).data

  const finish = async (outcome: 'failed' | 'superseded') => {
    // A late failure cannot replace a successful or superseded outcome.
    await prisma.$executeRaw`
      UPDATE agent_cards SET portrait_request = jsonb_set(portrait_request, '{outcome}', to_jsonb(${outcome}::text))
      WHERE id = ${card.id}::uuid AND portrait_request->>'outcome' = 'pending'
    `
  }
  const announce = async (saved: boolean) => {
    await realtimeTransport.publishWs([{ kind: 'channel', channelId: parseChannelId(card.channelId) }], {
      event: 'card.updated',
      data: { cardId: card.id, messageId: card.messageId, status: 'resolved', threadId: parseThreadId(card.threadId) },
    }).catch((error: unknown) => console.warn('[portrait-card] Card update failed', error))
    if (!saved) return
    const scopes = request.personal
      ? [{ kind: 'user' as const, organizationId: parseOrganizationId(organizationId), userId: parseUserId(userId) }]
      : await agentRealtimeScopes(prisma, { agentId: request.targetAgentId, organizationId })
    await realtimeTransport.publishWs(scopes, {
      event: 'agent.updated', data: { agentId: parseAgentId(request.targetAgentId) },
    }).catch((error: unknown) => console.warn('[portrait-card] Avatar update failed', error))
  }
  if (request.started || !values) {
    // A provider may have billed a crashed dispatch. Never send it twice.
    await finish('failed')
    await announce(false)
    return
  }

  const standing = async () => {
    const admission = deps.humanAuthorityAdmission
    const saved = await prepareSavedActorAuthority(prisma, { ...billing, origin: job.origin }, admission)
    if (request.personal || saved.decision.status !== 'allowed'
      || saved.decision.entitlements.kind !== 'local' || !saved.actorContext) return saved

    // The saved local reference has standing but has no receipt for ordinary agent edits.
    if (!admission) return { ...saved, actorContext: undefined }
    const current = await prepareActorHumanAuthority(admission, saved.actorContext)
    return { ...saved, ...current, actorContext: current.actorContext }
  }
  const authority = await standing()
  if (authority.decision.status === 'unavailable') throw new Error('Portrait requester authority is temporarily unavailable.')
  const actor = authority.actorContext
  const target = actor && authority.decision.status === 'allowed'
    ? await authorizeAgentPortraitTarget(prisma, actor, request.targetAgentId, deps.uoaAssuranceResolver) : null
  const sameStyle = (lockedStyle: typeof request.lockedStyle) => lockedStyle
    ? sameAgentAvatarStyle(request.lockedStyle, lockedStyle) : !request.lockedStyle
  if (!actor || !target || target.personal !== request.personal || !sameStyle(target.lockedStyle)
    || !offeredPortraitStyles(target.lockedStyle).includes(values.portraitStyle)) {
    await finish('failed')
    await announce(false)
    return
  }
  const started = await prisma.$transaction(async (tx) => {
    await lockAgentPortraitTarget(tx, organizationId, request, userId)
    const decision = await authority.consume(tx, job.origin)
    if (decision.status === 'unavailable') throw new Error('Portrait requester authority is temporarily unavailable.')
    if (decision.status !== 'allowed') return null
    return tx.$executeRaw`
      UPDATE agent_cards SET portrait_request = jsonb_set(portrait_request, '{started}', 'true')
      WHERE id = ${card.id}::uuid AND portrait_request->>'outcome' = 'pending'
        AND portrait_request->>'started' IS NULL
    `
  })
  if (started === null) {
    await finish('failed')
    await announce(false)
    return
  }
  if (!started) return

  let saved = false
  try {
    await (deps.generateAvatar ?? generateAgentAvatar)({
      actorContext: actor,
      agent: target.agent,
      config: deps.config.model,
      fileService: deps.fileService,
      ledgerIdentity: deps.ledgerIdentity,
      ...portraitCardDrawing(values, target.lockedStyle),
      prepareStore: async (image) => {
        const fresh = await standing()
        const freshTarget = fresh.actorContext && fresh.decision.status === 'allowed'
          ? await authorizeAgentPortraitTarget(
            prisma, fresh.actorContext, request.targetAgentId, deps.uoaAssuranceResolver,
          )
          : null
        if (!freshTarget || freshTarget.personal !== request.personal || !sameStyle(freshTarget.lockedStyle)) {
          throw new Error('The portrait target or style has changed.')
        }
        const apply = async (tx: Prisma.TransactionClient, attachmentId: string) => {
          await lockAgentPortraitTarget(tx, organizationId, request, userId)
          const row = await tx.agentCard.findUnique({ where: { id: card.id }, select: { portraitRequest: true } })
          if (AgentPortraitCardRequestSchema.safeParse(row?.portraitRequest).data?.outcome !== 'pending'
            || (await fresh.consume(tx, job.origin)).status !== 'allowed') {
            throw new Error('This portrait is no longer authorised.')
          }
          if (request.personal) {
            const portrait = { attachmentId, backgroundColor: image.avatarBackgroundColor }
            await tx.agentPortrait.upsert({
              where: {
                ownerKind_ownerId_memberKey_style: {
                  ownerKind: AGENT_PORTRAIT_OWNER_KIND.PERSONAL_ASSISTANT,
                  ownerId: organizationId,
                  memberKey: userId,
                  style: 'default',
                },
              },
              create: {
                ownerKind: AGENT_PORTRAIT_OWNER_KIND.PERSONAL_ASSISTANT,
                ownerId: organizationId,
                memberKey: userId,
                style: 'default',
                ...portrait,
              },
              update: portrait,
            })
          } else {
            const updated = await tx.agent.updateMany({
              where: {
                id: request.targetAgentId, organizationId, deletedAt: null, systemManaged: false,
                AND: [agentWorkingInTeamWhere(teamId)], avatarAttachmentId: request.previousAttachmentId ?? null,
                ownerUserId: freshTarget.agent.ownerUserId, visibility: freshTarget.agent.visibility,
              },
              data: generatedAvatarFields({ ...image, avatarAttachmentId: attachmentId }),
            })
            if (!updated.count) throw new Error('The avatar was changed before the drawing finished.')
          }
          await tx.agentCard.update({
            where: { id: card.id }, data: { portraitRequest: { ...request, started: true, outcome: 'saved' } },
          })
        }
        return { onStored: (tx, attachment) => apply(tx, attachment.id) }
      },
    })
    saved = true
  } catch (error) {
    console.warn('[portrait-card] Confirmed portrait could not be saved', { cardId: card.id, error })
    await finish('failed')
  }
  await announce(saved)
}
