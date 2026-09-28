import { CommsCustomerAuthoritiesSchema, isAdminActor } from '@nessie/schemas'
import { createInstance } from '@nessie/mcp-manage'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { DEEPCRM_CATALOG_ID } from '../../db/seed-connectors.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { loadCommsConversationAccess, visibleCommsTeamIds } from '../../services/comms/access.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { withCustomerAuthorityLock } from '../../services/comms/customer-authority-lock.js'
import { createHubSpotCustomerProvider, probeHubSpotPortalId } from '../../services/comms/hubspot-customer.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { sendCustomerProviderError } from './customer-read.js'

const TeamParams = z.object({ teamId: z.string().uuid() })
const AuthorityQuery = z.object({ conversationId: z.string().uuid().optional() }).strict()
const ConnectBody = z.object({ connect: z.literal(true) }).strict()
const SelectBody = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('deepcrm'),
    objectType: z.string().regex(/^[a-z][a-z0-9_]*$/),
    displayNameAttribute: z.string().regex(/^[a-z][a-z0-9_]*$/),
    emailAttribute: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
  }).strict(),
  z.object({
    provider: z.literal('hubspot'),
    accessToken: z.string().min(20).max(4096),
    dedicatedScopeConfirmed: z.literal(true),
  }).strict(),
])

const canConfigure = (actor: NonNullable<ReturnType<RouteDeps['requireActorContext']>>, externalTeamId: string): boolean =>
  isAdminActor(actor)
  || ['owner', 'admin'].includes(actor.actionContext.uoaTeamRoles?.[externalTeamId] ?? '')

type HubSpotProbe = (input: {
  accessToken: string
  orgId: string
  teamId: string
}) => Promise<string>

const defaultHubSpotProbe: HubSpotProbe = async (input) => {
  const portalId = await probeHubSpotPortalId({ accessToken: input.accessToken })
  await createHubSpotCustomerProvider(input).list({ limit: 1 })
  return portalId
}

export const registerCommsCustomerAuthorityRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  hubSpotProbe: HubSpotProbe = defaultHubSpotProbe,
): void => {
  app.get('/api/comms/crm-authorities', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(AuthorityQuery, request.query, reply, 'query')
    if (!query) return reply
    const access = query.conversationId
      ? await loadCommsConversationAccess(deps.prisma, actor, query.conversationId) : null
    if (query.conversationId && !access) {
      return sendApiError(reply, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found')
    }
    const conversationTeamIds = access
      ? new Set(access.conversation.streams.map((row) => row.stream.endpoint.teamId)) : null
    const authorities = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .filter((row) => !conversationTeamIds || conversationTeamIds.has(row.teamId))
    const visibleTeamIds = (await visibleCommsTeamIds(deps.prisma, actor))
      .filter((id) => !conversationTeamIds || conversationTeamIds.has(id))
    const teams = await deps.prisma.team.findMany({
      where: { id: { in: visibleTeamIds }, project: { organizationId: actor.tenant.organizationId } },
      select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
      orderBy: { name: 'asc' },
    })
    const directInstances = await deps.prisma.mcpServerInstance.findMany({
      where: {
        organizationId: actor.tenant.organizationId,
        scopeType: 'user', scopeId: actor.actor.actorId,
        catalogEntryId: DEEPCRM_CATALOG_ID,
      },
      select: { id: true, lifecycleState: true },
    })
    return createApiResponse(CommsCustomerAuthoritiesSchema.parse({
      catalogEntryId: DEEPCRM_CATALOG_ID,
      ...(access ? { canLink: access.permissions.canAssign } : {}),
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
        canConfigure: canConfigure(actor, team.externalTeamId ?? ''),
      })),
      authorities: authorities.map((authority) => ({
        teamId: authority.teamId,
        externalOrgId: authority.externalOrgId,
        externalTeamId: authority.externalTeamId,
        provider: authority.provider,
        providerAccountId: authority.providerAccountId,
        objectType: authority.objectType,
        displayNameAttribute: authority.displayNameAttribute,
        emailAttribute: authority.emailAttribute,
        ...(authority.provider === 'deepcrm' ? {
          myConnection: directInstances[0] ?? null,
        } : {}),
      })),
    }))
  })

  app.put('/api/comms/crm-authorities/:teamId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(TeamParams, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(SelectBody, request.body, reply)
    if (!body) return reply
    const visibleTeams = await visibleCommsTeamIds(deps.prisma, actor)
    if (!visibleTeams.includes(params.teamId)) {
      return sendApiError(reply, 404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found')
    }
    const team = await deps.prisma.team.findFirst({
      where: { id: params.teamId, project: { organizationId: actor.tenant.organizationId } },
      select: { externalOrgId: true, externalTeamId: true },
    })
    if (!team) {
      return sendApiError(reply, 404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found')
    }
    if (body.provider === 'deepcrm' && (!team.externalOrgId || !team.externalTeamId)) {
      return sendApiError(reply, 409, 'CRM_UOA_SCOPE_REQUIRED', 'Connect this team to UOA before selecting a CRM.')
    }
    if (!canConfigure(actor, team.externalTeamId ?? '')) {
      return sendApiError(reply, 403, 'CRM_SETUP_FORBIDDEN', 'Team CRM setup requires an owner or admin.')
    }
    const currentAuthority = await deps.prisma.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.teamId } },
      select: { id: true, provider: true, providerAccountId: true },
    })
    const hasLinks = currentAuthority && await deps.prisma.commsCustomerLink.count({
      where: { authorityId: currentAuthority.id },
    }) > 0
    if (hasLinks && (body.provider !== 'hubspot' || currentAuthority?.provider !== 'hubspot')) {
      return sendApiError(reply, 409, 'CRM_AUTHORITY_POPULATED', 'A linked customer scope needs a reviewed migration to change CRM authority.')
    }
    let connectionRef: string
    let providerAccountId: string | null = null
    if (body.provider === 'deepcrm') {
      const catalog = await deps.prisma.mcpCatalogEntry.findUnique({
        where: { id: DEEPCRM_CATALOG_ID },
        select: { id: true, authMethod: true, defaultTransportConfig: true },
      })
      const transport = catalog?.defaultTransportConfig as { url?: string } | null
      if (catalog?.authMethod !== 'oauth2' || transport?.url !== deps.config.integrations.deepCrmMcpUrl) {
        return sendApiError(reply, 503, 'CRM_CONNECTOR_UNAVAILABLE', 'DeepCRM connector is not installed.')
      }
      connectionRef = catalog.id
    } else {
      try {
        providerAccountId = await hubSpotProbe({
          accessToken: body.accessToken,
          orgId: team.externalOrgId ?? actor.tenant.organizationId,
          teamId: team.externalTeamId ?? params.teamId,
        })
        if (!providerAccountId) {
          return sendApiError(reply, 502, 'CRM_PORTAL_UNKNOWN', 'HubSpot did not identify the connected portal.')
        }
        if (hasLinks && currentAuthority?.providerAccountId !== providerAccountId) {
          return sendApiError(reply, 409, 'CRM_PORTAL_MISMATCH', 'A linked customer scope cannot change HubSpot portal.')
        }
      } catch (error) {
        if (sendCustomerProviderError(reply, error)) return reply
        throw error
      }
      connectionRef = await deps.mcpSecretStore.put({ accessToken: body.accessToken })
    }
    const authority = await withCustomerAuthorityLock(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId: params.teamId,
    }, async (tx) => {
      const prior = await tx.commsCrmAuthority.findUnique({
        where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.teamId } },
        select: { id: true, provider: true, providerAccountId: true },
      })
      if (prior && await tx.commsCustomerLink.count({ where: { authorityId: prior.id } }) > 0
        && !(body.provider === 'hubspot' && prior.provider === 'hubspot'
          && prior.providerAccountId !== null && prior.providerAccountId === providerAccountId)) return null
      return tx.commsCrmAuthority.upsert({
      where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.teamId } },
      create: {
        organizationId: actor.tenant.organizationId,
        teamId: params.teamId,
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
        provider: body.provider,
        providerAccountId,
        connectionRef,
        objectType: body.provider === 'deepcrm' ? body.objectType : null,
        displayNameAttribute: body.provider === 'deepcrm' ? body.displayNameAttribute : null,
        emailAttribute: body.provider === 'deepcrm' ? body.emailAttribute ?? null : null,
      },
      update: {
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
        provider: body.provider,
        providerAccountId,
        connectionRef,
        objectType: body.provider === 'deepcrm' ? body.objectType : null,
        displayNameAttribute: body.provider === 'deepcrm' ? body.displayNameAttribute : null,
        emailAttribute: body.provider === 'deepcrm' ? body.emailAttribute ?? null : null,
      },
      })
    })
    if (!authority) {
      return sendApiError(reply, 409, 'CRM_AUTHORITY_POPULATED', 'A linked customer scope needs a reviewed migration to change CRM authority.')
    }
    return createApiResponse({ teamId: authority.teamId, provider: authority.provider })
  })

  app.post('/api/comms/crm-authorities/:teamId/deepcrm/connect', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(ConnectBody, request.body, reply)
    if (!body) return reply
    const params = parseInput(TeamParams, request.params, reply, 'params')
    if (!params) return reply
    const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .find((row) => row.teamId === params.teamId && row.provider === 'deepcrm')
    if (!authority) return sendApiError(reply, 404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found')
    const existing = await deps.prisma.mcpServerInstance.findFirst({
      where: {
        organizationId: actor.tenant.organizationId,
        catalogEntryId: DEEPCRM_CATALOG_ID,
        scopeType: 'user', scopeId: actor.actor.actorId,
      },
      select: { id: true },
    })
    if (existing) return createApiResponse({ instanceId: existing.id })
    const instance = await createInstance(deps.prisma, actor, {
      catalogEntryId: DEEPCRM_CATALOG_ID,
      scopeType: 'user', scopeId: actor.actor.actorId,
    })
    return reply.code(201).send(createApiResponse({ instanceId: instance.id }))
  })
}
