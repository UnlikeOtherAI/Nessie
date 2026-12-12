import { randomUUID } from 'node:crypto'
import type { EphemeralAuthToken, Prisma, PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  CommsMetaConnectCompleteResponseSchema, CommsMetaConnectFailureCodeSchema,
  CommsMetaConnectSessionSchema, CommsMetaConnectStartResponseSchema, isAdminActor,
  type AuthorizedActionContext, type CommsMetaConnectCompleteInput, type CommsMetaConnectSession,
} from '@nessie/schemas'
import { commsMetaAccountAvailability, completeCommsMetaConnect, openCommsMetaDiscovery } from '@nessie/team-admin'
import { PublicOriginConfigError } from '../../lib/public-origin.js'
import type { CommsMetaRuntime } from '../../routes/comms/meta-runtime.js'
import { generateOAuthStateToken } from '../../routes/comms/oauth-config.js'
import { visibleCommsTeamIds } from './access.js'
import { CommsChannelError } from './channel-error.js'
import { WHATSAPP_NATIVE_STATE_PREFIX } from './whatsapp-native-session.js'

const SESSION_TTL_MS = 15 * 60 * 1000

type MetaConnectSessionPayload = {
  id?: string
  redirectUri?: string
  status?: 'pending' | 'authorized' | 'completed' | 'failed' | 'expired'
  failureCode?: string | null
  updatedAt?: string
}

const readSessionPayload = (payload: Prisma.JsonValue): MetaConnectSessionPayload =>
  (payload && typeof payload === 'object' && !Array.isArray(payload))
    ? payload as MetaConnectSessionPayload
    : {}

const ownSession = (prisma: PrismaClient, actor: AuthorizedActionContext, id: string) =>
  prisma.ephemeralAuthToken.findFirst({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
      subjectId: id,
      organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId,
      NOT: { lookupKey: { startsWith: WHATSAPP_NATIVE_STATE_PREFIX } },
    },
  })

/** A connect session as its owner reads it: the accounts and their availability, never a token. */
const sessionView = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  session: EphemeralAuthToken,
  encryptionSecret: EncryptionKeyRingInput,
): Promise<CommsMetaConnectSession> => {
  const payload = readSessionPayload(session.payload)
  const rawStatus = payload.status ?? 'pending'
  const open = rawStatus === 'pending' || rawStatus === 'authorized'
  const status = open && session.expiresAt <= new Date() ? 'expired' as const : rawStatus
  const discovery = status === 'authorized'
    ? openCommsMetaDiscovery(encryptionSecret, session.secretCiphertext) : null
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const teamId = teamIds[0]
  const availability = discovery && teamId && session.organizationId
    ? await commsMetaAccountAvailability(prisma, { organizationId: session.organizationId, teamId, discovery })
    : []
  const teams = teamIds.length === 0 ? [] : await prisma.team.findMany({
    where: { id: { in: teamIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' },
  })
  const failureCode = CommsMetaConnectFailureCodeSchema.safeParse(payload.failureCode ?? null)
  return CommsMetaConnectSessionSchema.parse({
    id: session.subjectId ?? payload.id ?? '',
    status,
    failureCode: failureCode.success ? failureCode.data : null,
    pages: availability.map(({ page, facebook, instagram }) => ({
      pageId: page.pageId,
      pageName: page.name,
      facebook: { available: facebook.available, reason: facebook.reason, endpointId: facebook.endpointId },
      instagram: instagram && page.instagram ? {
        available: instagram.available,
        reason: instagram.reason,
        endpointId: instagram.endpointId,
        username: page.instagram.username,
      } : null,
    })),
    teams,
  })
}

export const startMetaConnect = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, meta: CommsMetaRuntime | null, publicOrigin: () => string,
) => {
  if (!isAdminActor(actor)) {
    throw new CommsChannelError(403, 'FORBIDDEN', 'Only an administrator can connect Facebook and Instagram')
  }
  if (!meta) {
    throw new CommsChannelError(503, 'META_NOT_CONFIGURED', 'Facebook and Instagram are not set up on this server')
  }
  let redirectUri: string
  try {
    redirectUri = `${publicOrigin()}/api/comms/meta/callback`
  } catch (error) {
    if (!(error instanceof PublicOriginConfigError)) throw error
    throw new CommsChannelError(500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
      'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
  }
  const stateToken = generateOAuthStateToken()
  const sessionId = randomUUID()
  const now = new Date()
  await prisma.ephemeralAuthToken.create({ data: {
    kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
    lookupKey: stateToken,
    subjectId: sessionId,
    organizationId: actor.tenant.organizationId,
    userId: actor.actor.actorId,
    keyVersion: 'legacy',
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    payload: {
      id: sessionId,
      redirectUri,
      status: 'pending',
      failureCode: null,
      updatedAt: now.toISOString(),
    },
  } })
  return CommsMetaConnectStartResponseSchema.parse({
    authorizeUrl: meta.client.buildAuthorizeUrl({ redirectUri, state: stateToken }),
    sessionId,
  })
}

export const readMetaConnect = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, sessionId: string, encryptionKeyRing: EncryptionKeyRingInput,
) => {
  const session = await ownSession(prisma, actor, sessionId)
  if (!session) throw new CommsChannelError(404, 'NOT_FOUND', 'Connect session not found')
  return sessionView(prisma, actor, session, encryptionKeyRing)
}

export const finishMetaConnect = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, sessionId: string,
  input: CommsMetaConnectCompleteInput, encryptionKeyRing: EncryptionKeyRingInput, meta: CommsMetaRuntime | null,
) => {
  if (!isAdminActor(actor)) {
    throw new CommsChannelError(403, 'FORBIDDEN', 'Only an administrator can connect Facebook and Instagram')
  }
  if (!meta) {
    throw new CommsChannelError(503, 'META_NOT_CONFIGURED', 'Facebook and Instagram are not set up on this server')
  }
  if (!await ownSession(prisma, actor, sessionId)) {
    throw new CommsChannelError(404, 'NOT_FOUND', 'Connect session not found')
  }
  if (!(await visibleCommsTeamIds(prisma, actor)).includes(input.teamId)) {
    throw new CommsChannelError(403, 'TEAM_FORBIDDEN', 'Choose one of your teams', 'teamId')
  }
  const result = await completeCommsMetaConnect(prisma, {
    organizationId: actor.tenant.organizationId,
    sessionId,
    actorUserId: actor.actor.actorId,
    teamId: input.teamId,
    selections: input.selections,
    repliesEnabled: input.repliesEnabled,
  }, { encryptionSecret: encryptionKeyRing, client: meta.client })
  return CommsMetaConnectCompleteResponseSchema.parse(result)
}
