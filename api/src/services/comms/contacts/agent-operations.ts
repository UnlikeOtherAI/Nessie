import { clientTaskAgentProject, clientTaskReadProject } from '../client-task-agent-authority.js'
import { carriedClientsReader } from '../clients-carried-reader.js'
import { createClientsManagementOperation, type ClientsWorkspace } from '../clients-management.js'
import { createClientTaskService } from '../client-tasks.js'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { CLIENTS_CARRIED_PERSON_REFUSED, parseProjectId, ClientRecordReferenceSchema,
  type CommsContactAgentRequest, type AuthorizedActionContext } from '@nessie/schemas'
import { CLIENTS_TASKS_READ_TOOL_ID, openSecret, sealSecret } from '@nessie/runtime'
import { agentHoldsCommsChannelAccess, prepareCommsAgentEndpointAuthority, teamScope,
  type CommsAgentChannelAccess } from '@nessie/team-admin'
import { z } from 'zod'

import { authorizeUoaRequest } from '../../uoa-request-authorization.js'
import { visibleCommsTeamIds } from '../access.js'
import { createCrmRecordService } from '../crm-records/service.js'
import { createCrmProfileSetupService } from '../crm-records/profile-setup.js'
import { createCrmRelationService } from '../crm-records/relations.js'
import { createCrmAuthorityAccess } from '../crm-records/access.js'
import { CrmRecordError } from '../crm-records/provider.js'
import type { RouteDeps } from '../../../routes/types.js'
import { assignContactIdentity, identityAssignmentViews } from './assignment.js'
import { contactEndpoints, contactStandings } from './access.js'
import { createContactServiceDeps } from './deps.js'
import { ContactActionError, contactNotFound } from './errors.js'
import { publishContactChange } from './realtime.js'
import { confirmCrmMessageSuggestion, decideCrmMessageSuggestion } from '../crm-message-suggestion-decisions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions,
  suggestionConversation } from '../crm-message-suggestions.js'

/** The agent's saved role on the channel still stands for this access; a `read` role allows reads only. */
const savedAgentAccess = async (deps: Pick<RouteDeps, 'prisma' | 'humanAuthority' | 'uoaAssuranceResolver'>, endpointId: string, agentId: string,
  sponsor: AuthorizedActionContext, access: CommsAgentChannelAccess) => {
  const teamId = sponsor.tenant.teamId ?? sponsor.actionContext.teamId
  if (!teamId) return false
  const authority = await prepareCommsAgentEndpointAuthority(deps.prisma, { endpointId, agentId,
    organizationId: sponsor.tenant.organizationId, teamId, access },
  { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })
  return authority(deps.prisma)
}

/** What an operation does on the agent's channels: a read, or a write a `read` role refuses. */
const READ_OPERATIONS: ReadonlySet<CommsContactAgentRequest['action']['operation']> = new Set([
  'client_task_search', 'client_task_read', 'client_task_people', 'client_tasks_list',
  'identity_lookup', 'crm_search', 'affiliation_prepare', 'suggestions_list',
])
const operationAccess = (request: CommsContactAgentRequest): CommsAgentChannelAccess =>
  READ_OPERATIONS.has(request.action.operation) ? 'read' : 'write'

const forbidden = () => new ContactActionError(403, 'CONTACT_AGENT_FORBIDDEN',
  'This agent cannot manage that identity in the selected team.')
/** The carried person's sign-in no longer authorizes the read: theirs to repair, so the schedule pauses. */
const carriedRefused = () => new CrmRecordError(403, CLIENTS_CARRIED_PERSON_REFUSED)
const affiliationPurpose = 'comms.crm.agent-affiliation-confirmation'
const AffiliationConfirmation = z.object({
  continuation: z.string(), originRunId: z.string().uuid(), sponsorId: z.string().uuid(),
  organizationId: z.string().uuid(), teamId: z.string().uuid(),
  provider: z.enum(['deepcrm', 'hubspot']), expiresAt: z.number(),
})

/** The tools that may send an operation: next-step reads come from `clients_tasks` or `clients_tasks_read`. */
const toolsFor = (operation: CommsContactAgentRequest['action']['operation']): readonly string[] => {
  switch (operation) {
    case 'client_management': throw new Error('Clients management uses its own live-run admission.')
    case 'client_task_search':
    case 'client_task_read':
    case 'client_task_people':
    case 'client_tasks_list': return ['clients_tasks', CLIENTS_TASKS_READ_TOOL_ID]
    case 'client_task_create':
    case 'client_task_change': return ['clients_tasks']
    case 'identity_lookup': return ['clients_identity_lookup']
    case 'crm_search': return ['clients_identity_crm_search']
    case 'assign': return ['clients_identity_assign']
    case 'affiliation_prepare': return ['clients_affiliation_prepare']
    case 'affiliation_create': return ['clients_affiliation_create']
    case 'affiliation_confirm': return ['clients_affiliation_confirm']
    case 'suggestions_list': return ['clients_crm_suggestions']
    case 'suggestion_decide': return ['clients_crm_suggestion_decide']
    case 'suggestion_confirm': return ['clients_crm_suggestion_confirm']
  }
}

const sponsorFor = async (deps: Pick<RouteDeps, 'prisma' | 'humanAuthority' | 'uoaAssuranceResolver'>, request: CommsContactAgentRequest):
Promise<AuthorizedActionContext> => {
  const { actorContext, agentId, runId } = request
  const teamId = actorContext.tenant.teamId
  const sponsorId = actorContext.actor.actorType === 'user' ? actorContext.actor.actorId
    : actorContext.actionContext.effectiveUserId
  const toolId = actorContext.actionContext.toolId
  if (!teamId || !sponsorId || actorContext.actionContext.agentId !== agentId
    || (actorContext.actor.actorType === 'user' && actorContext.actionContext.effectiveUserId
      && actorContext.actionContext.effectiveUserId !== sponsorId)
    || !toolId || !toolsFor(request.action.operation).includes(toolId)) throw forbidden()
  const run = await deps.prisma.run.findFirst({
    where: { id: runId, agentId, status: 'running',
      agent: { organizationId: actorContext.tenant.organizationId, teamId, visibility: 'team',
        agentKind: 'shared', systemManaged: false, executionMode: 'inference', deletedAt: null } },
    select: { id: true, threadId: true, triggerMessage: { select: {
      userId: true, agentId: true, onBehalfOfUserId: true, role: true, threadId: true,
    } } },
  })
  if (!run || !run.triggerMessage || run.triggerMessage.threadId !== run.threadId) throw forbidden()
  const live = run.triggerMessage.role === 'user' && run.triggerMessage.userId === sponsorId
    && !run.triggerMessage.agentId && !run.triggerMessage.onBehalfOfUserId
  // A scheduled run reads next steps as the person it carries; their UOA authority is verified below.
  const carried = !live && toolId === CLIENTS_TASKS_READ_TOOL_ID
    && await carriedClientsReader(deps, { request, userId: sponsorId, teamId, threadId: run.threadId })
  if (!live && !carried) throw forbidden()
  const organization = await deps.prisma.organization.findUnique({
    where: { id: actorContext.tenant.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw forbidden()
  let roles = actorContext.actionContext.uoaTeamRoles
  let role = actorContext.actor.roles
  if (organization.externalOrgId) {
    const uoa = actorContext.actionContext.uoaIdentity
    if (!uoa || uoa.organizationId !== organization.externalOrgId || uoa.tokenVersion === null) throw forbidden()
    const sponsorUser = await deps.prisma.user.findUnique({ where: { id: sponsorId }, select: { uoaSub: true } })
    if (!sponsorUser?.uoaSub || sponsorUser.uoaSub !== uoa.subject) throw forbidden()
    const authority = await authorizeUoaRequest(organization.externalOrgId, uoa,
      { assuranceResolver: deps.uoaAssuranceResolver })
    if (authority.status !== 'allowed') throw carried ? carriedRefused() : forbidden()
    roles = authority.teamRoles ?? {}
    role = [authority.role]
  }
  const sponsor: AuthorizedActionContext = {
    ...actorContext,
    actor: { actorType: 'user', actorId: sponsorId, ...(role ? { roles: role } : {}) },
    actionContext: { ...actorContext.actionContext, ...(roles ? { uoaTeamRoles: roles } : {}) },
  }
  if (!(await visibleCommsTeamIds(deps.prisma, sponsor)).includes(teamId)) {
    throw carried ? carriedRefused() : forbidden()
  }
  if (toolId === 'clients_tasks') {
    const projectId = await clientTaskAgentProject(deps.prisma, request, sponsor, run.threadId)
    if (!projectId) throw forbidden()
    return { ...sponsor, tenant: { ...sponsor.tenant, projectId: parseProjectId(projectId) } }
  }
  // Every other tool needs a Clients channel row that still stands for what the operation does.
  if (!await agentHoldsCommsChannelAccess(deps.prisma, { organizationId: sponsor.tenant.organizationId, teamId,
    agentId, access: operationAccess(request) },
  { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })) throw forbidden()
  if (toolId === CLIENTS_TASKS_READ_TOOL_ID) {
    const projectId = await clientTaskReadProject(deps.prisma, request, sponsor, run.threadId)
    if (!projectId) throw forbidden()
    return { ...sponsor, tenant: { ...sponsor.tenant, projectId: parseProjectId(projectId) } }
  }
  return sponsor
}

const authorizedAgentEndpoints = async (deps: RouteDeps,
  request: CommsContactAgentRequest, sponsor: AuthorizedActionContext, contactId: string) => {
  const { prisma } = deps
  const endpoints = (await contactEndpoints(prisma, [contactId])).get(contactId) ?? []
  const standing = (await contactStandings(prisma, sponsor, [contactId])).get(contactId)
  if (endpoints.length === 0 || !standing?.canAct) return false
  for (const endpoint of endpoints) {
    const current = await prisma.commsEndpoint.findFirst({ where: {
      id: endpoint.id, organizationId: sponsor.tenant.organizationId,
      teamId: sponsor.tenant.teamId, status: { not: 'disconnected' } },
      select: { provider: true },
    })
    if (!current || !await savedAgentAccess(deps, endpoint.id, request.agentId, sponsor,
      operationAccess(request))) return false
  }
  return true
}

const authorizedAgentConversation = async (deps: RouteDeps,
  request: CommsContactAgentRequest, sponsor: AuthorizedActionContext,
  conversationId: string): Promise<boolean> => {
  const { prisma } = deps
  if (!await suggestionConversation(prisma, sponsor, conversationId)) return false
  const links = await prisma.commsConversationStream.findMany({ where: { conversationId },
    select: { stream: { select: { endpoint: { select: {
      id: true, organizationId: true, teamId: true, provider: true, status: true,
    } } } } } })
  if (!links.length) return false
  for (const link of links) {
    const endpoint = link.stream.endpoint
    if (endpoint.organizationId !== sponsor.tenant.organizationId
      || endpoint.teamId !== sponsor.tenant.teamId || endpoint.status === 'disconnected') return false
    if (!await savedAgentAccess(deps, endpoint.id, request.agentId, sponsor, operationAccess(request))) return false
  }
  return true
}

/** One API-owned execution path for both the internal route and embedded worker. */
export const createCommsContactAgentOperation = (deps: RouteDeps,
  services?: { crm?: ReturnType<typeof createCrmRecordService>; workspace?: ClientsWorkspace }) => {
  const management = createClientsManagementOperation(deps, services?.workspace)
  const deepCrm = { mcpUrl: deps.config.integrations.deepCrmMcpUrl,
    identity: deps.deepCrmMcpIdentity ?? null }
  const contacts = createContactServiceDeps({ personDisplays:deps.personDisplays,prisma: deps.prisma,
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm, embeddingModel: null })
  const crm = services?.crm ?? createCrmRecordService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm, encryptionKeyRing: deps.encryptionKeyRing })
  const profiles = createCrmProfileSetupService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm, encryptionKeyRing: deps.encryptionKeyRing })
  const relations = createCrmRelationService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm, encryptionKeyRing: deps.encryptionKeyRing })
  const tasks = createClientTaskService(deps, crm)
  const crmAccess = createCrmAuthorityAccess({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm, encryptionKeyRing: deps.encryptionKeyRing })
  const publishSuggestion = async (row: { organizationId: string; teamId: string;
    conversationId: string }) => {
    await deps.realtimeHub.publishWs([teamScope(row.organizationId, row.teamId)], {
      event: 'comms.updated', data: { conversationId: row.conversationId },
    }).catch(() => undefined) // A missed hint cannot undo a committed CRM decision.
  }
  return async (request: CommsContactAgentRequest): Promise<unknown> => {
    if (request.action.operation === 'client_management') return management(request, request.action)
    const sponsor = await sponsorFor(deps, request)
    const teamId = sponsor.tenant.teamId!
    const { action } = request
    const origin = { kind: 'agent' as const, agentId: request.agentId, runId: request.runId }
    if (action.operation === 'client_task_search') return tasks.search(sponsor, action.search)
    if (action.operation === 'client_task_read') return tasks.read(sponsor, action.taskId)
    if (action.operation === 'client_task_people') return (await tasks.people(sponsor)).map(person =>
      ({ id: person.id, displayName: person.displayName }))
    if (action.operation === 'client_tasks_list') return tasks.list(sponsor, action.query)
    if (action.operation === 'client_task_create') return tasks.create(sponsor, action.task, action.requestId, origin, sponsor.tenant.projectId)
    if (action.operation === 'client_task_change') return tasks.change(sponsor, action.taskId, action.change, origin)
    if (action.operation === 'suggestions_list') {
      if (!await authorizedAgentConversation(deps, request, sponsor, action.conversationId)) {
        throw forbidden()
      }
      const reviewStatus = await enqueueConversationSuggestionReviews(deps.prisma, sponsor, crm,
        { relations, access: crmAccess }, action.conversationId, teamId)
      return { reviewStatus, suggestions: await listConversationSuggestions(deps.prisma, sponsor, crm,
        action.conversationId, teamId) }
    }
    if (action.operation === 'suggestion_decide' || action.operation === 'suggestion_confirm') {
      const suggestion = await deps.prisma.commsCrmMessageSuggestion.findFirst({ where: {
        id: action.suggestionId, organizationId: sponsor.tenant.organizationId, teamId,
      }, select: { conversationId: true } })
      if (!suggestion || !await authorizedAgentConversation(deps, request, sponsor,
        suggestion.conversationId)) throw forbidden()
      const shared = { prisma: deps.prisma, crm, publish: publishSuggestion }
      return action.operation === 'suggestion_decide'
        ? decideCrmMessageSuggestion(shared, sponsor, action.suggestionId, action.decision, request.runId)
        : confirmCrmMessageSuggestion(shared, sponsor, action.suggestionId,
          action.continuation, request.runId)
    }
    if (action.operation === 'crm_search') {
      const directory = await crm.list(sponsor,
        action.kind === 'person' ? 'contacts' : action.kind === 'business' ? 'businesses' : 'objects',
        { teamId, query: action.query, limit: 10,
          ...(action.kind === 'location' ? { role: 'location' as const } : {}) })
      return { kind: action.kind, scopes: directory.scopes,
        records: directory.records.map((record) => ({
          id: record.id, label: record.displayName, provider: record.provider,
          objectId: record.objectId, teamId: record.teamId,
        })) }
    }
    if (action.operation === 'assign') {
      // The shared writer resolves a CRM target before its transactional grant recheck.
      // Reject an unheld source or existing destination before that provider read.
      const source = await deps.prisma.commsContact.findFirst({ where: {
        id: action.contactId, organizationId: sponsor.tenant.organizationId, teamId,
      }, select: { id: true } })
      if (!source) throw contactNotFound()
      const replay = await deps.prisma.commsContactIdentityAssignment.findUnique({
        where: { requestId: action.assignment.requestId },
        select: { identityId: true, sourceContactId: true, resultContactId: true },
      })
      if (replay) {
        if (replay.identityId !== action.identityId || replay.sourceContactId !== action.contactId
          || !await authorizedAgentEndpoints(deps, request, sponsor, replay.resultContactId)) {
          throw forbidden()
        }
      } else {
        const identity = await deps.prisma.commsContactIdentity.findFirst({ where: {
          id: action.identityId, contactId: source.id,
          organizationId: sponsor.tenant.organizationId, teamId,
        }, select: { id: true } })
        if (!identity || !await authorizedAgentEndpoints(deps, request, sponsor, source.id)) {
          throw contactNotFound()
        }
      }
      if (!replay && action.assignment.target?.kind === 'person') {
        const authority = await deps.prisma.commsCrmAuthority.findFirst({ where: {
          organizationId: sponsor.tenant.organizationId, teamId,
          provider: action.assignment.target.provider,
        }, select: { id: true } })
        if (!authority) throw contactNotFound()
        const destinations = await deps.prisma.commsContactRecordLink.findMany({ where: {
          authorityId: authority.id, providerRecordId: action.assignment.target.recordId,
          revokedAt: null, contact: { organizationId: sponsor.tenant.organizationId,
            teamId, mergedIntoId: null },
        }, select: { contactId: true }, take: 3 })
        for (const destination of destinations) {
          if (destination.contactId !== source.id && !await authorizedAgentEndpoints(deps,
            request, sponsor, destination.contactId)) throw forbidden()
        }
      }
      const result = await assignContactIdentity(contacts, sponsor, action.contactId,
        action.identityId, action.assignment, { kind: 'agent', agentId: request.agentId,
          managerUserId: sponsor.actor.actorId })
      await publishContactChange(deps.realtimeHub, sponsor.tenant.organizationId, teamId)
        .catch(() => undefined) // The committed decision remains successful; polling repairs a missed hint.
      return result
    }
    if (action.operation === 'affiliation_confirm') {
      let pending: z.infer<typeof AffiliationConfirmation>
      try {
        pending = AffiliationConfirmation.parse(JSON.parse(
          openSecret(deps.encryptionKeyRing, action.continuation, affiliationPurpose)))
      } catch { throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID') }
      if (pending.originRunId === request.runId || pending.sponsorId !== sponsor.actor.actorId
        || pending.organizationId !== sponsor.tenant.organizationId || pending.teamId !== teamId
        || pending.provider !== action.provider || pending.expiresAt <= Date.now()) {
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      }
      const catalog = await profiles.catalog(sponsor, { provider: action.provider, teamId })
      const objectId = catalog.mapping?.objects.affiliation
      if (!objectId) throw new CrmRecordError(409, 'CRM_MODEL_UNCONFIGURED')
      return crm.confirm(sponsor, { kind: 'objects', provider: action.provider, teamId, objectId },
        pending.continuation)
    }
    if (action.operation === 'affiliation_prepare' || action.operation === 'affiliation_create') {
      const scope = { provider: action.provider, teamId }
      const catalog = await profiles.catalog(sponsor, scope)
      const mapping = catalog.mapping
      if (!mapping?.objects.person || !mapping.objects.business || !mapping.objects.affiliation) {
        throw new CrmRecordError(409, 'CRM_MODEL_UNCONFIGURED')
      }
      if (action.locationId && !mapping.objects.location) {
        throw new CrmRecordError(409, 'CRM_MODEL_UNCONFIGURED')
      }
      const affiliation = { kind: 'objects' as const, ...scope, objectId: mapping.objects.affiliation }
      const [person, business, schema] = await Promise.all([
        crm.get(sponsor, { kind: 'objects', ...scope, objectId: mapping.objects.person }, action.personId),
        crm.get(sponsor, { kind: 'objects', ...scope, objectId: mapping.objects.business }, action.businessId),
        crm.schema(sponsor, affiliation),
      ])
      const location = action.locationId && mapping.objects.location
        ? await crm.get(sponsor, { kind: 'objects', ...scope, objectId: mapping.objects.location },
          action.locationId) : null
      if (catalog.authorityVersion !== schema.authorityVersion) {
        throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
      }
      const personRelations = mapping.relations.affiliation_person ?? []
      if (personRelations.length === 0) throw new CrmRecordError(409, 'CRM_MODEL_INCOMPLETE')
      const today = new Date().toISOString().slice(0, 10)
      let existingAffiliation: { id: string; name: string } | null = null
      let duplicate = false
      for (const relationId of personRelations) {
        let cursor: string | undefined
        for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
          const page = await relations.list(sponsor, scope, mapping.objects.person, action.personId, {
            relationId, direction: 'to', limit: 100, ...(cursor ? { cursor } : {}),
          })
          for (const linked of page.records) {
            if (linked.objectId !== mapping.objects.affiliation) {
              throw new CrmRecordError(409, 'CRM_MODEL_INCOMPLETE')
            }
            const candidate = await crm.get(sponsor, affiliation, linked.recordId)
            if (candidate.record.redactedKeys.some((key) => ['business', 'location', 'title', 'role',
              'start_date', 'end_date'].includes(key))) {
              throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
            }
            const referenced = ClientRecordReferenceSchema.safeParse(candidate.record.values.business)
            const place = ClientRecordReferenceSchema.safeParse(candidate.record.values.location)
            if (referenced.success && referenced.data.objectId === mapping.objects.business
              && referenced.data.recordId === action.businessId) {
              const sameLocation = (place.success ? place.data.recordId : null) === (action.locationId ?? null)
              if (sameLocation && (!candidate.record.values.end_date
                || String(candidate.record.values.end_date) >= today)) {
                existingAffiliation = { id: candidate.record.id, name: candidate.record.displayName }
              }
              if (action.operation === 'affiliation_create' && sameLocation
                && (candidate.record.values.title ?? null) === (action.title ?? null)
                && (candidate.record.values.role ?? null) === (action.role ?? null)
                && (candidate.record.values.start_date ?? null) === (action.startDate ?? null)
                && (candidate.record.values.end_date ?? null) === (action.endDate ?? null)) duplicate = true
            }
          }
          if (!page.nextCursor) break
          cursor = page.nextCursor
          if (pageNumber === 19) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
        }
      }
      if (action.operation === 'affiliation_prepare') return {
        provider: action.provider, person: { id: person.record.id, name: person.record.displayName,
          objectId: mapping.objects.person },
        business: { id: business.record.id, name: business.record.displayName,
          objectId: mapping.objects.business },
        ...(location ? { location: { id: location.record.id, name: location.record.displayName,
          objectId: mapping.objects.location } } : {}),
        authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
        existingAffiliation,
      }
      if (duplicate) throw new CrmRecordError(409, 'CRM_AFFILIATION_EXISTS')
      if (action.authorityVersion !== schema.authorityVersion
        || action.schemaVersion !== schema.schemaVersion) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
      const result = await crm.write(sponsor, affiliation, { operation: 'create',
        authorityVersion: action.authorityVersion, schemaVersion: action.schemaVersion,
        values: { name: action.name ?? person.record.displayName.slice(0, 200),
          person: { objectId: mapping.objects.person, recordId: action.personId,
            displayName: person.record.displayName },
          business: { objectId: mapping.objects.business, recordId: action.businessId,
            displayName: business.record.displayName },
          ...(location ? { location: { objectId: mapping.objects.location,
            recordId: location.record.id, displayName: location.record.displayName } } : {}),
          ...(action.title ? { title: action.title } : {}), ...(action.role ? { role: action.role } : {}),
          ...(action.startDate ? { start_date: action.startDate } : {}),
          ...(action.endDate ? { end_date: action.endDate } : {}) },
      })
      if (result.state !== 'confirmation') return result
      return { ...result, continuation: sealSecret(deps.encryptionKeyRing,
        JSON.stringify({ continuation: result.continuation, originRunId: request.runId,
          sponsorId: sponsor.actor.actorId, organizationId: sponsor.tenant.organizationId,
          teamId, provider: action.provider, expiresAt: Date.now() + 14 * 60_000 }),
        affiliationPurpose) }
    }
    const identities = await deps.prisma.commsContactIdentity.findMany({
      where: { organizationId: sponsor.tenant.organizationId, teamId,
        ...(action.identityId ? { id: action.identityId } : { OR: [
          { senderKey: { equals: action.query!, mode: 'insensitive' } },
          { handle: { equals: action.query!, mode: 'insensitive' } },
        ] }) },
      select: { id: true, provider: true, senderKey: true, senderLabel: true,
        contactId: true, contact: { select: { revision: true, mergedIntoId: true } } },
      take: 10,
    })
    const allowed: typeof identities = []
    for (const identity of identities) {
      if (identity.contact.mergedIntoId || !await authorizedAgentEndpoints(deps,
        request, sponsor, identity.contactId)) continue
      allowed.push(identity)
    }
    if (action.identityId && allowed.length === 0) throw contactNotFound()
    const views = await identityAssignmentViews(contacts, sponsor, allowed.map((row) => row.id))
    return { identities: allowed.map((row) => {
      const assignment = views.get(row.id) ?? null
      return { identityId: row.id, contactId: row.contactId,
        provider: row.provider, senderKey: row.senderKey,
        senderLabel: row.senderLabel, revision: row.contact.revision,
        assignmentKey: assignment ? { kind: assignment.kind, provider: assignment.provider,
          objectId: assignment.objectId, recordId: assignment.recordId } : null,
        assignment }
    }) }
  }
}
