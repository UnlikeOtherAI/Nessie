import { selectedTeamIdOf } from '@nessie/db'
import { PlatformSkillError, reviewPlatformSkillPublication } from '@nessie/knowledge'
import { createApprovalUserAlerts, publishMessageEnvelope } from '@nessie/runtime'
import { APPROVAL_ACTIONS, parseChannelId, UiLanguageSchema, type UiLanguage } from '@nessie/schemas'
import { createApprovalRequestOnce, postApprovalCards, resolveApprovalCardTargets } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'
import { publicationPins } from '../../services/platform-skill-publication.js'
import type { McpToolContext } from '../tool-context.js'

const toolName = 'nessie_platform_skill_publish'
const question: Record<UiLanguage, string> = {
  'en-GB': 'Publish this checked skill for every team?',
  'en-US': 'Publish this checked skill for every team?',
  cs: 'Zveřejnit tuto zkontrolovanou dovednost pro všechny týmy?',
  de: 'Diese geprüfte Fähigkeit für alle Teams veröffentlichen?',
  es: '¿Publicar esta habilidad verificada para todos los equipos?',
  fr: 'Publier cette compétence vérifiée pour toutes les équipes ?',
  it: 'Pubblicare questa competenza verificata per tutti i team?',
}

export async function requestSkillPublication(context: McpToolContext, raw: Record<string, unknown>,
  recheck: (tx: Prisma.TransactionClient) => Promise<void>) {
  const pins = publicationPins.parse(raw)
  const { skillId, revision } = pins
  const { prisma, actorContext } = context
  const { organizationId, projectId } = actorContext.tenant
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const userId = actorContext.actor.actorId
  const credential = actorContext.actionContext.agentCredentialId
  if (!credential || !projectId) throw new PlatformSkillError(403, 'Paired operator required.')
  const person = await prisma.user.findUniqueOrThrow({ where: { id: userId },
    select: { preferences: true, uoaSub: true } })
  const prefs = person.preferences
  const ui = !person.uoaSub && prefs && typeof prefs === 'object' && !Array.isArray(prefs)
    ? UiLanguageSchema.safeParse(prefs['language']).data : undefined
  const reason = question[ui ?? 'en-GB']
  const action = APPROVAL_ACTIONS.platformSkillPublish
  let slug = ''
  const { approval } = await createApprovalRequestOnce(prisma, {
    actorContext, teamId, projectId, channelId: null, action, reason, toolName, context: pins,
    requester: { agentAccessCredentialId: credential, requiredApproverUserId: userId },
    lockKey: 'mcp-skill-publish:' + credential,
    // Recheck even when recovering a lost reply. No cross-team or previous-revision reuse.
    findExisting: async tx => {
      const checked = await reviewPlatformSkillPublication(tx, userId, skillId, revision, { ...pins, recheck })
      slug = checked.slug
      return tx.approvalRequest.findFirst({ where: { organizationId, teamId, projectId, action, toolName,
        requiredApproverUserId: userId, agentAccessCredentialId: credential, context: { equals: pins },
        status: 'pending', expiresAt: { gt: new Date() } } })
    },
    matches: () => false,
  })
  const approvalId = approval.id
  const delivered = await prisma.$transaction(async tx => {
    const [request] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM approval_requests
      WHERE id = ${approvalId}::uuid FOR UPDATE`
    if (request?.status !== 'pending') return false
    await recheck(tx)
    // A prior request may have committed just before its alert write failed.
    // Serialize recovery under the same lock as the decision and card receipt.
    await createApprovalUserAlerts(tx, { organizationId, approvalId, requiredApproverUserId: userId })
    const alert = await tx.userAlert.findFirstOrThrow({
      where: { organizationId, userId, approvalRequestId: approvalId },
    })
    if (alert.messageId) return true
    const targets = await resolveApprovalCardTargets(tx, { organizationId, teamId,
      approverUserIds: [userId], approverSelf: actorContext, originChannelId: null, originThreadId: null })
    const target = targets.find(t => t.userId === userId)
    if (!target) return false
    const previous = await tx.message.findFirst({ where: {
      threadId: target.threadId, userId: null, agentId: null, role: 'assistant',
      AND: Object.entries({ approvalId, toolName, status: 'pending', action: APPROVAL_ACTIONS.toolInvoke })
        .map(([field, value]) => ({ metadata: { path: ['approvalGate', field], equals: value } })),
    }, select: { id: true } })
    const card = previous ? { channelId: target.channelId, messageId: previous.id } : (await postApprovalCards(tx, {
      agentId: null, targets: [target],
      content: reason + ' [' + slug + ' · ' + revision + '](/admin/advanced/skills/' + skillId + ')',
      gate: { action: APPROVAL_ACTIONS.toolInvoke, approvalId, status: 'pending', toolName },
    }))[0]
    if (!card) return false
    await tx.userAlert.update({ where: { id: alert.id },
      data: { channelId: card.channelId, messageId: card.messageId } })
    return previous ? true : { ...target, messageId: card.messageId }
  })
  // Only the named person's conversation can announce this card. The
  // committed card + alert still work if the live transport is down.
  if (context.realtime && typeof delivered === 'object') {
    await publishMessageEnvelope(context.realtime,
      [{ kind: 'channel', channelId: parseChannelId(delivered.channelId) }],
      { channelId: delivered.channelId, threadId: delivered.threadId,
        message: { id: delivered.messageId, content: '', role: 'assistant', restricted: true } },
      { idempotencyKey: 'skill-approval:' + delivered.messageId }).catch(() => undefined)
  }
  const privateCardDelivered = !!delivered
  return { status: 'awaiting_approval', published: false, approvalId, skillId, revision,
    digest: pins.digest, privateCardDelivered, message: 'Only the signed-in operator can publish this checked version. '
      + 'Read the published release after their decision.' }
}
