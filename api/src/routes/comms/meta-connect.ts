import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CommsMetaConnectSession as SessionRow, PrismaClient } from '@prisma/client'
import { MetaGraphError } from '@nessie/comms-meta'
import { isUoaDeploymentConfigured, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  CommsMetaConnectCompleteInputSchema,
  CommsMetaConnectCompleteResponseSchema,
  CommsMetaConnectFailureCodeSchema,
  CommsMetaConnectSessionSchema,
  CommsMetaConnectStartResponseSchema,
  CommsMetaStatusSchema,
  isAdminActor,
  type AuthorizedActionContext,
  type CommsMetaConnectFailureCode,
  type CommsMetaConnectSession,
} from '@nessie/schemas'
import {
  commsMetaAccountAvailability,
  CommsMetaConnectionError,
  completeCommsMetaConnect,
  openCommsMetaDiscovery,
  readUoaTeamName,
  UoaRosterIdentityError,
  sealCommsMetaDiscovery,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { sendUoaAuthorityError } from '../../lib/uoa-authority-errors.js'
import { PublicOriginConfigError, resolvePublicOrigin } from '../../lib/public-origin.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'
import type { CommsMetaRuntime } from './meta-runtime.js'
import { commsAdminBaseUrl, generateOAuthStateToken } from './oauth-config.js'

const SESSION_TTL_MS = 15 * 60 * 1000
const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const StartInputSchema = z.object({}).strict()

/** Numbers only: a Graph error's own message is fixed, and nothing else may reach a log. */
const describeFailure = (error: unknown) => error instanceof MetaGraphError
  ? { code: error.code, httpStatus: error.httpStatus, graphCode: error.graphCode, graphSubcode: error.graphSubcode }
  : { name: error instanceof Error ? error.name : typeof error }

/** A connect session as its owner reads it: the accounts and their availability, never a token. */
const sessionView = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  session: SessionRow,
  encryptionSecret: EncryptionKeyRingInput,
): Promise<CommsMetaConnectSession> => {
  const open = session.status === 'pending' || session.status === 'authorized'
  const status = open && session.expiresAt <= new Date() ? 'expired' as const : session.status
  const discovery = status === 'authorized'
    ? openCommsMetaDiscovery(encryptionSecret, session.discoveryCiphertext) : null
  const availability = discovery
    ? await commsMetaAccountAvailability(prisma, { organizationId: session.organizationId, discovery })
    : []
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const teams = teamIds.length === 0 ? [] : await prisma.team.findMany({
    where: { id: { in: teamIds } }, select: {
      id: true, name: true, externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } },
    },
  })
  const labels = await Promise.all(teams.map(async (team) => {
    const externalOrgId = team.project.organization.externalOrgId
    const isUnbound = !externalOrgId && !team.externalOrgId && !team.externalTeamId
    if (isUnbound && !isUoaDeploymentConfigured()) return { id: team.id, name: team.name }
    const identity = actor.actionContext.uoaIdentity
    if (!externalOrgId || team.externalOrgId !== externalOrgId || !team.externalTeamId
      || identity?.organizationId !== externalOrgId) {
      throw new UoaRosterIdentityError('A current UOA identity for this team is required to read its name.')
    }
    const name = await readUoaTeamName({ externalOrgId, externalTeamId: team.externalTeamId }, identity)
    return { id: team.id, name }
  }))
  labels.sort((left, right) => (left.name ?? '').localeCompare(right.name ?? '') || left.id.localeCompare(right.id))
  const failureCode = CommsMetaConnectFailureCodeSchema.safeParse(session.failureCode)
  return CommsMetaConnectSessionSchema.parse({
    id: session.id,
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
    teams: labels,
  })
}

/**
 * Connecting a Facebook Page and its Instagram account
 * (docs/plans/2026-09-28-comms/meta-channels.md §7). The callback is public
 * and authenticated by the single-use state alone; every outcome lands on the
 * admin's connect screen, which reads a failure from the session rather than
 * from the address.
 */
export const registerCommsMetaConnectRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null,
): void => {
  const { config, encryptionKeyRing, prisma, requireActorContext, requireUserActor } = deps
  const connectScreen = `${commsAdminBaseUrl(config)}/comms/accounts/connect`

  const ownSession = (actor: AuthorizedActionContext, id: string) =>
    prisma.commsMetaConnectSession.findFirst({
      where: { id, organizationId: actor.tenant.organizationId, userId: actor.actor.actorId },
    })

  app.get('/api/comms/meta/status', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    return createApiResponse(CommsMetaStatusSchema.parse({
      configured: meta !== null,
      humanAgentWindow: meta?.config.humanAgentTag ?? false,
    }))
  })

  app.post('/api/comms/meta/connect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    if (request.body !== undefined && request.body !== null
      && !parseInput(StartInputSchema, request.body, reply)) return reply
    if (!isAdminActor(actor)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can connect Facebook and Instagram')
    }
    if (!meta) {
      return sendApiError(reply, 503, 'META_NOT_CONFIGURED', 'Facebook and Instagram are not set up on this server')
    }
    let redirectUri: string
    try {
      redirectUri = `${resolvePublicOrigin(request, config)}/api/comms/meta/callback`
    } catch (error) {
      if (!(error instanceof PublicOriginConfigError)) throw error
      return sendApiError(reply, 500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
        'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
    }
    const stateToken = generateOAuthStateToken()
    const session = await prisma.commsMetaConnectSession.create({ data: {
      organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId,
      stateToken,
      redirectUri,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    } })
    return createApiResponse(CommsMetaConnectStartResponseSchema.parse({
      authorizeUrl: meta.client.buildAuthorizeUrl({ redirectUri, state: stateToken }),
      sessionId: session.id,
    }))
  })

  app.get('/api/comms/meta/callback', { config: { public: true } }, async (request, reply) => {
    const query = request.query as Record<string, unknown>
    const state = typeof query.state === 'string' ? query.state : null
    const invalid = (): FastifyReply => reply.redirect(`${connectScreen}?error=state_invalid`)
    if (!meta || !state) return invalid()
    const session = await prisma.commsMetaConnectSession.findUnique({
      where: { stateToken: state }, select: { id: true, redirectUri: true },
    })
    // Single use: only the first unexpired claim of a pending session wins.
    const claimed = session ? await prisma.commsMetaConnectSession.updateMany({
      where: { id: session.id, status: 'pending', expiresAt: { gt: new Date() } },
      data: { status: 'authorized' },
    }) : { count: 0 }
    if (!session || claimed.count !== 1) return invalid()
    const landing = (): FastifyReply => reply.redirect(`${connectScreen}?session=${session.id}`)
    const fail = async (failureCode: CommsMetaConnectFailureCode): Promise<FastifyReply> => {
      await prisma.commsMetaConnectSession.update({
        where: { id: session.id },
        data: { status: 'failed', failureCode, discoveryCiphertext: null },
      })
      return landing()
    }
    // Facebook's `error_description` is provider text: never stored, logged or shown.
    if (typeof query.error === 'string') return fail(query.error === 'access_denied' ? 'denied' : 'provider_error')
    if (typeof query.code !== 'string' || query.code.length === 0) return fail('provider_error')
    let discovery
    try {
      const { userToken } = await meta.client.exchangeCode({ code: query.code, redirectUri: session.redirectUri })
      const [pages, grantedScopes] = await Promise.all([
        meta.client.listPages({ userToken }),
        meta.client.grantedScopes({ userToken }),
      ])
      discovery = { pages, grantedScopes }
    } catch (error) {
      request.log.warn({ meta: describeFailure(error) }, 'Facebook sign-in could not be completed')
      return fail('provider_error')
    }
    if (discovery.pages.length === 0) return fail('no_pages')
    const sealed = sealCommsMetaDiscovery(encryptionKeyRing, discovery)
    await prisma.commsMetaConnectSession.update({
      where: { id: session.id },
      data: { discoveryCiphertext: sealed.ciphertext, keyVersion: sealed.keyVersion },
    })
    return landing()
  })

  app.get('/api/comms/meta/connect/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    // An id must not confirm that somebody else's session exists.
    const session = await ownSession(actor, params.id)
    if (!session) return sendApiError(reply, 404, 'NOT_FOUND', 'Connect session not found')
    try {
      return createApiResponse(await sessionView(prisma, actor, session, encryptionKeyRing))
    } catch (error) {
      if (sendUoaAuthorityError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/meta/connect/:id/complete', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsMetaConnectCompleteInputSchema, request.body, reply)
    if (!params || !input) return reply
    if (!isAdminActor(actor)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can connect Facebook and Instagram')
    }
    if (!meta) {
      return sendApiError(reply, 503, 'META_NOT_CONFIGURED', 'Facebook and Instagram are not set up on this server')
    }
    if (!await ownSession(actor, params.id)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Connect session not found')
    }
    if (!(await visibleCommsTeamIds(prisma, actor)).includes(input.teamId)) {
      return sendApiError(reply, 403, 'TEAM_FORBIDDEN', 'Choose one of your teams', 'teamId')
    }
    try {
      const result = await completeCommsMetaConnect(prisma, {
        organizationId: actor.tenant.organizationId,
        sessionId: params.id,
        actorUserId: actor.actor.actorId,
        teamId: input.teamId,
        selections: input.selections,
        repliesEnabled: input.repliesEnabled,
      }, { encryptionSecret: encryptionKeyRing, client: meta.client })
      return createApiResponse(CommsMetaConnectCompleteResponseSchema.parse(result))
    } catch (error) {
      if (!(error instanceof CommsMetaConnectionError)) throw error
      return sendApiError(reply, error.status, error.code, error.message, undefined,
        error.accounts.length > 0 ? { accounts: error.accounts } : undefined)
    }
  })
}
