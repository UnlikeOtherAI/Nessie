import { CommsCustomerAuthoritiesSchema } from '@nessie/schemas'
import {
  createMcpSecretResolver,
  publishDeepCrmProductUpdated,
  type DeepCrmProjectionResult,
} from '@nessie/mcp-manage'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { DEEPCRM_CATALOG_ID } from '../../db/seed-connectors.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { withCustomerAuthorityLock } from '../../services/comms/customer-authority-lock.js'
import { createHubSpotCustomerProvider, probeHubSpotPortalId } from '../../services/comms/hubspot-customer.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { DeepCrmMappingError } from '../../services/comms/deepcrm-customer.js'
import { CustomerProviderError } from '../../services/comms/customer-provider.js'
import { customerViewer, resolveCustomerProvider } from '../../services/comms/customer-provider-resolution.js'
import {
  auditDeepCrm,
  disableDeepCrmForTeam,
  drainDeepCrmClosedRuns,
  enableDeepCrmForTeam,
  projectionAuditMetadata,
  type DeepCrmDisableResult,
} from '../../services/deepcrm-activation.js'
import { canConfigureTeamCrm, deepCrmSessionPerson } from '../../services/deepcrm-readiness.js'
import {
  adoptSyncIdentity,
  DeepCrmSyncFailure,
  probeDeepCrmTeam,
  readDeepCrmToolList,
  type DeepCrmFreshList,
  type DeepCrmProbeFn,
} from '../../services/deepcrm-sync.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'

const TeamParams = z.object({ teamId: z.string().uuid() })
const AuthorityQuery = z.object({}).strict()
const SelectBody = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('deepcrm'),
    objectType: z.string().regex(/^[a-z][a-z0-9_]*$/),
    displayNameAttribute: z.string().regex(/^[a-z][a-z0-9_]*$/),
    emailAttribute: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
    // Without it DeepCRM phone evidence is not evaluated (contact-identities/identity-model.md §5).
    phoneAttribute: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
  }).strict(),
  z.object({
    provider: z.literal('hubspot'),
    accessToken: z.string().min(20).max(4096),
    dedicatedScopeConfirmed: z.literal(true),
  }).strict(),
])

/**
 * Whether anything local points into this CRM: a contact's record link, or a
 * member of a contact list. Each holds a record id of this CRM and nothing
 * else, so the same id under another CRM would name a different person or
 * nobody; the team's CRM is not changed while one exists.
 */
const authorityIsReferenced = async (
  client: PrismaClient | Prisma.TransactionClient, authorityId: string,
): Promise<boolean> =>
  await client.commsContactRecordLink.count({ where: { authorityId } }) > 0
    || await client.commsContactListMember.count({ where: { authorityId } }) > 0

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

/** A tool-list read that failed fails the save with the Clients path's own shapes. */
const deepCrmSaveFailure = (error: DeepCrmSyncFailure): CustomerProviderError =>
  new CustomerProviderError(error.reason === 'sign_in_required' ? 'UNAUTHORIZED' : 'UNAVAILABLE', error.message)

/**
 * The DeepCRM calls a save makes as the saving person — preparing the tenant
 * for the mapping, then reading DeepCRM's tool list so a team is never put on
 * DeepCRM with a dead projection. Seams, because tests cannot reach DeepCRM.
 */
export type DeepCrmSaveCalls = {
  resolveProvider?: typeof resolveCustomerProvider
  readTools?: DeepCrmProbeFn
}

export const registerCommsCustomerAuthorityRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  hubSpotProbe: HubSpotProbe = defaultHubSpotProbe,
  deepCrmCalls: DeepCrmSaveCalls = {},
): void => {
  const resolveDeepCrmProvider = deepCrmCalls.resolveProvider ?? resolveCustomerProvider
  const readDeepCrmTools = deepCrmCalls.readTools ?? probeDeepCrmTeam
  const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  app.get('/api/comms/crm-authorities', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(AuthorityQuery, request.query, reply, 'query')
    if (!query) return reply
    const authorities = await listVisibleCustomerAuthorities(deps.prisma, actor)
    const visibleTeamIds = await visibleCommsTeamIds(deps.prisma, actor)
    const teams = await deps.prisma.team.findMany({
      where: { id: { in: visibleTeamIds }, project: { organizationId: actor.tenant.organizationId } },
      select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
      orderBy: { name: 'asc' },
    })
    return createApiResponse(CommsCustomerAuthoritiesSchema.parse({
      catalogEntryId: DEEPCRM_CATALOG_ID,
      deepCrmAvailable: Boolean(deps.deepCrmMcpIdentity),
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
        canConfigure: canConfigureTeamCrm(actor, team.externalTeamId),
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
        phoneAttribute: authority.phoneAttribute,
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
    if (!canConfigureTeamCrm(actor, team.externalTeamId)) {
      return sendApiError(reply, 403, 'CRM_SETUP_FORBIDDEN', 'Team CRM setup requires an owner or admin.')
    }
    const currentAuthority = await deps.prisma.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.teamId } },
      select: { id: true, provider: true, providerAccountId: true },
    })
    const hasLinks = currentAuthority && await authorityIsReferenced(deps.prisma, currentAuthority.id)
    if (hasLinks && (body.provider !== 'hubspot' || currentAuthority?.provider !== 'hubspot')) {
      return sendApiError(reply, 409, 'CRM_AUTHORITY_POPULATED', 'A linked customer scope needs a reviewed migration to change CRM authority.')
    }
    let connectionRef: string
    let providerAccountId: string | null = null
    let deepCrmList: DeepCrmFreshList | null = null
    let deepCrmSyncIdentity: ReturnType<typeof adoptSyncIdentity> | null = null
    if (body.provider === 'deepcrm') {
      if (!deps.deepCrmMcpIdentity) {
        return sendApiError(reply, 503, 'CRM_CONNECTOR_UNAVAILABLE', 'DeepCRM is not configured on this Nessie instance.')
      }
      // DeepCRM is reached with each reader's own UOA sign-in, so there is no
      // credential to store: the reference names the instance's DeepCRM.
      connectionRef = DEEPCRM_CATALOG_ID
      try {
        const provider = await resolveDeepCrmProvider({
          authority: {
            provider: 'deepcrm',
            organizationId: actor.tenant.organizationId,
            teamId: params.teamId,
            externalOrgId: team.externalOrgId,
            externalTeamId: team.externalTeamId,
            connectionRef,
            objectType: body.objectType,
            displayNameAttribute: body.displayNameAttribute,
            emailAttribute: body.emailAttribute ?? null,
            phoneAttribute: body.phoneAttribute ?? null,
          },
          viewer: customerViewer(actor, request.id),
          secretResolver,
          deepCrm: deepCrmConnectionFor(deps),
        })
        await provider.prepare?.()
        // Choosing DeepCRM is what gives the team's agents its tools: read
        // DeepCRM's own list as the saving person before anything is written.
        const person = deepCrmSessionPerson(actor, team)
        if (!person) {
          throw new CustomerProviderError('UNAUTHORIZED', 'Sign in with UnlikeOtherAI to read this team’s DeepCRM.')
        }
        const teamRef = { externalOrgId: team.externalOrgId ?? '', externalTeamId: team.externalTeamId ?? '' }
        deepCrmList = await readDeepCrmToolList(readDeepCrmTools, {
          connection: deepCrmConnectionFor(deps), person, team: teamRef, requestId: request.id,
        })
        deepCrmSyncIdentity = adoptSyncIdentity(actor, person, teamRef, new Date())
      } catch (error) {
        if (error instanceof DeepCrmMappingError) {
          return sendApiError(reply, 409, 'CRM_MAPPING_NOT_FOUND', error.message, undefined, { fields: error.fields })
        }
        if (sendCustomerProviderError(reply, error instanceof DeepCrmSyncFailure ? deepCrmSaveFailure(error) : error)) {
          return reply
        }
        throw error
      }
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
    const scope = { organizationId: actor.tenant.organizationId, teamId: params.teamId }
    const saved = await withCustomerAuthorityLock(deps.prisma, scope, async (tx): Promise<{
      authority: { teamId: string; provider: string }
      enabled: DeepCrmProjectionResult | null
      disabled: DeepCrmDisableResult | null
    } | null> => {
      const prior = await tx.commsCrmAuthority.findUnique({
        where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.teamId } },
        select: { id: true, provider: true, providerAccountId: true },
      })
      if (prior && await authorityIsReferenced(tx, prior.id)
        && !(body.provider === 'hubspot' && prior.provider === 'hubspot'
          && prior.providerAccountId !== null && prior.providerAccountId === providerAccountId)) return null
      const authority = await tx.commsCrmAuthority.upsert({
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
        phoneAttribute: body.provider === 'deepcrm' ? body.phoneAttribute ?? null : null,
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
        phoneAttribute: body.provider === 'deepcrm' ? body.phoneAttribute ?? null : null,
      },
      })
      // The CRM choice is the team's one DeepCRM switch: DeepCRM turns its
      // agent tools on (as the saving person), HubSpot turns them off.
      const enabled = deepCrmList && deepCrmSyncIdentity
        ? await enableDeepCrmForTeam(tx, {
          actorContext: actor, scope, mcpUrl: deepCrmConnectionFor(deps).mcpUrl,
          list: deepCrmList, syncIdentity: deepCrmSyncIdentity, now: new Date(),
        })
        : null
      const disabled = !enabled && prior?.provider === 'deepcrm' ? await disableDeepCrmForTeam(tx, scope) : null
      return { authority, enabled, disabled }
    })
    if (!saved) {
      return sendApiError(reply, 409, 'CRM_AUTHORITY_POPULATED', 'A linked customer scope needs a reviewed migration to change CRM authority.')
    }
    if (saved.enabled) {
      await auditDeepCrm(deps.prisma, actor, 'integration.deepcrm.enabled', params.teamId,
        projectionAuditMetadata(saved.enabled))
    }
    if (saved.disabled) {
      await drainDeepCrmClosedRuns(deps.prisma, saved.disabled)
      await auditDeepCrm(deps.prisma, actor, 'integration.deepcrm.disabled', params.teamId, {
        removedTools: saved.disabled.removedTools, closedRuns: saved.disabled.closedRuns.length,
      })
    }
    // The team's DeepCRM turned on or off: every open Access tab and app page
    // in the organisation reads it again (tool-sync.md step 7).
    if (saved.enabled || saved.disabled) await publishDeepCrmProductUpdated(deps.realtimeHub, scope)
    return createApiResponse({ teamId: saved.authority.teamId, provider: saved.authority.provider })
  })
}
