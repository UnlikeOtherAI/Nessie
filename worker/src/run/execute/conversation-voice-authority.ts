import { canReadDashboardConversation } from '@nessie/dashboard'
import { canReadAgentMailbox, createUoaHumanAdmission, prepareActorHumanAuthority, type HumanAuthorityDecision,
  resolveCommsActivityRoomAccess } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { buildViewerThreadWhere, canPostInTicketWorkThread, findTicketWorkThread,
  isAgentVisibleForConversations } from '@nessie/team-admin'
import { HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../human-authority.js'

type Source = { id: string; userId: string; organizationId: string; teamId: string
  threadId: string; channelId: string }
const deny = (): never => { throw new HumanAuthorityDeferredError('denied') }

/** The call owns its original sign-in. Its provider credential can expire before the chat is picked up. */
export const assertVoiceHandoffAccess = async (deps: WorkerHumanAuthorityDeps, source: Source): Promise<void> => {
  const { userId, organizationId, teamId, channelId, threadId } = source
  const db = deps.prisma
  const call = await db.voiceSession.findFirst({ where: {
    id: source.id, userId, organizationId, threadId, channelId,
  } })
  if (!call) return deny()
  const [parent] = await db.$queryRaw<{ current: boolean }[]>`
    SELECT conversation_voice_parent_current(d.id, d.trigger_id, ${JSON.stringify({
      actorId: userId, organizationId, teamId, threadId, channelId, uoaSubject: call.uoaSubject,
    })}::jsonb) AS current FROM agent_trigger_deliveries d WHERE d.id = ${call.id}::uuid`
  if (!parent?.current) return deny()
  const original = AuthorizedActionContextSchema.safeParse({
    actor: { actorId: userId, actorType: 'user' }, tenant: { organizationId, teamId },
    actionContext: { requestId: call.id, ...(call.uoaSubject ? { uoaIdentity: {
      subject: call.uoaSubject, organizationId: call.uoaOrganizationId, teamId: call.uoaTeamId,
      tokenVersion: call.uoaTokenVersion, assuranceCredentialId: call.uoaAssuranceCredentialId,
    } } : {}) },
  })
  if (!original.success) return deny()
  const admission = deps.humanAuthorityAdmission ?? createUoaHumanAdmission(db,
    { assuranceResolver: deps.uoaAssuranceResolver })
  const prepared = await prepareActorHumanAuthority(admission, original.data, { fresh: true })
  if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return deny()
  const actor = prepared.actorContext
  const liveEntitlements = prepared.decision.entitlements
  await assertChatRoomAccess(db, source, actor, liveEntitlements)
  const visible = await isAgentVisibleForConversations(db, {
    userId, organizationId, teamId, sourceActor: actor,
    uoaIdentity: actor.actionContext.uoaIdentity, liveEntitlements, agentId: call.agentId,
  })
  if (!visible) return deny()
}

export const assertChatRoomAccess = async (db: WorkerHumanAuthorityDeps['prisma'],
  { userId, organizationId, teamId, channelId, threadId }: Omit<Source, 'id'>,
  actor: AuthorizedActionContext, liveEntitlements: Extract<HumanAuthorityDecision, { status: 'allowed' }>['entitlements'],
): Promise<void> => {
  const role = liveEntitlements.kind === 'uoa' ? liveEntitlements.organizationRole
    : (await db.organizationMember.findFirst({ where: { organizationId, userId, deactivatedAt: null,
      user: { teamMembers: { some: { teamId } } } },
      select: { role: true } }))?.role
  if (!role) return deny()
  actor.actor = { ...actor.actor, roles: [role] }
  if (liveEntitlements.kind === 'uoa') actor.actionContext.uoaTeamRoles = { ...liveEntitlements.teamRoles }
  const scope = { userId, organizationId, teamId, sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity }
  const thread = await db.thread.findUnique({ where: { id: threadId, channelId }, select: {
    emailConversation: { select: { mailboxId: true } }, channel: { select: { systemChannelType: true,
      dashboardId: true, agentMailbox: { select: { id: true } } } },
  } })
  if (!thread) return deny()
  const room = thread.channel
  if (room.systemChannelType === 'client_channel') {
    const access = await resolveCommsActivityRoomAccess(db, { ...scope, channelId }, async () => liveEntitlements)
    if (!access?.canPost) return deny()
  } else if (room.dashboardId) {
    if (!await canReadDashboardConversation(db, { ...scope, dashboardId: room.dashboardId })) return deny()
  } else if (!await db.thread.findFirst({
    where: { id: threadId, ...buildViewerThreadWhere(userId, organizationId, teamId) }, select: { id: true },
  })) return deny()
  const mailboxId = thread.emailConversation?.mailboxId ?? room.agentMailbox?.id
  if (mailboxId && !await canReadAgentMailbox(db, { ...scope, mailboxId }, { actorContext: actor })) return deny()
  const work = await findTicketWorkThread(db, threadId)
  if (work && !await canPostInTicketWorkThread(db, { thread: work, userId,
    isOrganizationAdmin: isAdminRole(role), liveEntitlements })) return deny()
}

/** Re-admit each contributing voice session even if a nested run now executes as another actor. */
export const assertConversationVoiceAuthority = async (
  deps: WorkerHumanAuthorityDeps, runId: string,
): Promise<boolean> => {
  const roots = await deps.prisma.$queryRaw<Source[]>`
    SELECT DISTINCT chat.payload->>'parentDeliveryId' AS id, chat.payload->>'actorId' AS "userId",
      chat.payload->>'teamId' AS "teamId", chat.payload->>'organizationId' AS "organizationId",
      chat.payload->>'threadId' AS "threadId", chat.payload->>'channelId' AS "channelId"
    FROM independent_run_admission_receipts proof JOIN runs r ON r.id = proof.run_id
    JOIN agent_trigger_deliveries chat ON chat.id = ANY(proof.trigger_delivery_ids || r.drained_trigger_delivery_ids)
    WHERE r.id = ${runId}::uuid AND proof.verified AND chat.source = 'explicit_human_start'
      AND chat.payload->>'kind' = 'conversation_message' AND chat.payload ? 'parentDeliveryId'`
  for (const source of roots) await assertVoiceHandoffAccess(deps, source)
  return roots.length > 0
}
