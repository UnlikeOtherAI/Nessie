import type { PrismaClient, VoiceSession } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { verifySessionOccurrence } from '../interactive-session-occurrence.js'
import { VoiceSessionError } from './voice-session-caps.js'

export async function requireVoiceOccurrence(db: PrismaClient, actor: AuthorizedActionContext,
  call: Pick<VoiceSession, 'id' | 'agentId' | 'channelId' | 'threadId' | 'installationId'>, create = false) {
  const subject = actor.actionContext.uoaIdentity
  const installation = await db.voiceInstallation.findFirst({ where: { id: call.installationId,
    userId: actor.actor.actorId, organizationId: actor.tenant.organizationId, revokedAt: null }, select: { id: true } })
  const local = !subject && await db.organization.findFirst({ where: { id: actor.tenant.organizationId,
    externalOrgId: null, members: { some: { userId: actor.actor.actorId } } }, select: { id: true } })
  if (!installation || actor.actor.actorType !== 'user' || !actor.tenant.teamId || (!local && (!subject || subject.tokenVersion === null))
    || !await verifySessionOccurrence(db, call.id, { source: 'realtime_voice', agentId: call.agentId,
      responsibleUserId: actor.actor.actorId, responsibleSubject: subject?.subject ?? actor.actor.actorId,
      effectiveActorId: actor.actor.actorId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
      scope: [call.channelId, call.threadId, call.installationId,
        subject?.organizationId ?? null, subject?.teamId ?? null] }, create)) {
    throw new VoiceSessionError('VOICE_SESSION_AUTHORITY_REQUIRED', 'Start a new call to verify access.', 403)
  }
}
