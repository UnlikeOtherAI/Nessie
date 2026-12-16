import type { PrismaClient, VoiceSession } from '@prisma/client'
import { AuthorizedActionContextSchema, UoaSessionIdentitySchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { VoiceSessionError } from './voice-session-caps.js'

/**
 * Loads a call the caller owns and may still act on.
 *
 * An ended call is refused rather than reopened: its transcript slot may
 * already be spent, and its Ledger session is closed.
 */
export const requireActiveSession = async (
  prisma: PrismaClient,
  input: { organizationId: string; sessionId: string; userId: string },
): Promise<VoiceSession> => {
  const session = await prisma.voiceSession.findFirst({
    where: {
      id: input.sessionId,
      organizationId: input.organizationId,
      userId: input.userId,
    },
  })
  if (!session) {
    throw new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 'Call not found.', 404)
  }
  if (session.status !== 'active') {
    throw new VoiceSessionError('VOICE_SESSION_ENDED', 'This call has ended.', 409)
  }
  return session
}

/** Sign later Ledger calls with the call's original UOA team after a team switch. */
export const voiceSessionBillingContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  session: VoiceSession,
  minting = false,
  deps: UoaRosterDeps & { authorize?: typeof authorizeUoaRequest } = {},
): Promise<AuthorizedActionContext> => {
  const current = actorContext.actionContext.uoaIdentity
  if (!session.uoaSubject || !session.uoaOrganizationId || !session.uoaTeamId) {
    return actorContext
  }
  if (!current || current.tokenVersion === null
    || current.subject !== session.uoaSubject
    || current.organizationId !== session.uoaOrganizationId) {
    throw new VoiceSessionError('VOICE_SESSION_IDENTITY_CHANGED', 'Call identity changed.', 403)
  }
  const channel = await prisma.channel.findUnique({
    where: { id: session.channelId }, select: { teamId: true, projectId: true },
  })
  if (!channel || !channel.projectId) throw new VoiceSessionError('VOICE_SESSION_TEAM_REVOKED', 'Call team is unavailable.', 403)
  if (minting) {
    const authority = await readDelegatedCredentialAuthority(prisma, {
      userId: session.userId, organizationId: actorContext.tenant.organizationId,
      teamId: channel.teamId, identity: originalVoiceIdentity(session),
    }, deps.authorize ?? ((org, identity) => authorizeUoaRequest(org, identity, deps)))
    if (authority.status !== 'allowed') throw new VoiceSessionError(
      authority.status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'VOICE_SESSION_TEAM_REVOKED',
      'Call team is unavailable.', authority.status === 'unavailable' ? 503 : 403,
    )
  }
  return AuthorizedActionContextSchema.parse({
    ...actorContext,
    tenant: { ...actorContext.tenant, teamId: channel.teamId, projectId: channel.projectId },
    actionContext: {
      ...actorContext.actionContext,
      teamId: channel.teamId,
      uoaIdentity: originalVoiceIdentity(session),
    },
  })
}

export const originalVoiceIdentity = (session: VoiceSession) => UoaSessionIdentitySchema.parse({
  subject: session.uoaSubject,
  organizationId: session.uoaOrganizationId,
  teamId: session.uoaTeamId,
  tokenVersion: session.uoaTokenVersion,
  ...(session.uoaAssuranceCredentialId ? { assuranceCredentialId: session.uoaAssuranceCredentialId } : {}),
})

/**
 * Loads the caller’s session for a transcript submission. The route checks its thread before revealing a prior record.
 *
 * Deliberately accepts an *ended* call, not only a live one. A client that
 * died mid-call submits its transcript on a later launch, and a call can also
 * be ended by a lost connection or by a second tab — refusing those would
 * throw away exactly the records hardest to reproduce. The single-record
 * guarantee comes from the set-once transcript slot, not from the status.
 */
export const requireRecordableSession = async (
  prisma: PrismaClient,
  input: { organizationId: string; sessionId: string; userId: string },
): Promise<VoiceSession> => {
  const session = await prisma.voiceSession.findFirst({
    where: {
      id: input.sessionId,
      organizationId: input.organizationId,
      userId: input.userId,
    },
  })
  if (!session) {
    throw new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 'Call not found.', 404)
  }
  return session
}

/** A late report belongs to the generation that issued its credential, even after rotation. */
export const resolveVoiceUsageGeneration = (
  session: Pick<VoiceSession, 'ledgerSessionId' | 'ledgerSessionIds'>,
  requestedId: string | undefined,
): string => {
  const generations = session.ledgerSessionIds.length ? session.ledgerSessionIds : [session.ledgerSessionId]
  const id = requestedId ?? (generations.length === 1 ? generations[0] : undefined)
  if (!id) throw new VoiceSessionError('VOICE_USAGE_GENERATION_REQUIRED',
    'This report needs its original call credential to be reconciled.', 409)
  if (!generations.includes(id)) throw new VoiceSessionError('VOICE_LEDGER_SESSION_NOT_FOUND',
    'Call credential not found.', 404)
  return id
}
