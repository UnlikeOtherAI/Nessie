import { beginMailUpload } from '../mcp/mail-upload.js'
import { registerMailUpload } from './mcp-mail-upload.js'
import { canUseTeamSection, isSelectedTeam } from '@nessie/db'
import { readMemberSupervision } from '@nessie/team-admin'
import { SPREADSHEET_IMPORT_LIMITS } from '@nessie/knowledge'
import { captureApiFault } from '../lib/api-faults.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { canInheritMcpResources } from '../services/mcp-agent/access-inheritance.js'
import { agentGrantDeps, type AgentGrantDeps } from '../services/mcp-agent/agent-connection-grant.js'
import { verifyAgentAccessCredential } from '../services/mcp-agent/agent-credential.js'
import { replaceAgentTeamAvatar } from '../services/mcp-agent/team-avatar.js'
import { standingTeams, standingPathTeam, admitStandingTeam, TeamDirectoryError } from '../services/mcp-agent/standing-teams.js'
import { createMailRuntime } from '../mcp/mail-runtime.js'
import { teamUrlFor } from '../mcp/team-url.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { sendApiError } from '../lib/api.js'
import { BILLING_ACCESS_PAUSED_MESSAGE } from '../lib/billing-access-hook.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { createMcpAgentsRuntime, type McpAgentsRuntime } from '../mcp/agents-runtime.js'
import type { McpClientsRuntime } from '../mcp/clients-runtime.js'
import type { AgentMemoriesDeps } from '../services/agent-memories.js'
import { createAgentTelephoneVoice } from '../services/voice/telephony/agent-telephone-voice.js'
import { readMcpTaskAssignees } from '../mcp/task-assignees.js'
import { SKILL_EVAL_ARM_HEADER, skillEvalArmOf, skillEvalEnabled } from '../mcp/skill-eval.js'
import { buildNessieMcpServer } from '../mcp/server.js'
import type { McpConnection } from '../mcp/connection-teams.js'
import { CHATGPT_MCP_PATH } from '../services/mcp-agent/resource.js'
import { hasAnyMailAccessScope, McpScopeError } from '../mcp/scopes.js'
import { createFinanceApprovalRuntime } from '../mcp/finance-approval-runtime.js'
import { approvalToolScopes } from '../mcp/tools/approvals.js'
import { pairedApprovalHuman } from '../services/mcp-agent/approval-authority.js'
import { reconcileAgentCoreForPerson } from '../services/agent-core-reconcile.js'
import { announceApprovalResolution, approvalEffects } from '../services/approval-resolution-runtime.js'
import { createT3CodingSessionToolGateway } from '@nessie/executor-manage'
import { credentialMatchesMcpRoute, resolveMcpResourceOrigin, resolvePublicOrigin } from '../lib/public-origin.js'
import { auditedProductRun } from '../services/product-delegation/audit.js'
import { createMcpCalendarRuntime } from '../mcp/calendar-runtime.js'
import { createMcpFinanceRuntime, type McpFinanceRuntime } from '../mcp/finance-runtime.js'
import { commsAdminBaseUrl } from '../services/comms/oauth-config.js'
import { createSitePagesRuntime } from '../mcp/site-pages-runtime.js'
import { MCP_ATTACHMENT_MAX_BYTES } from '../mcp/tools/task-activity.js'
import { admitAgentTeam, agentConnectionTeams, type AgentConnectionTeam } from '../services/mcp-agent/agent-teams.js'
import { checkPolicy } from '../services/policy.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { deepTestServiceDeps } from '../services/deeptest-deps.js'
import { getTask } from '../services/tasks.js'
import { createKnowledgeReader, type KnowledgeAccess } from '../services/knowledge-reader.js'
import type { McpToolContext } from '../mcp/tool-context.js'
import type { SpreadsheetRouteContext } from './knowledge-spreadsheets-context.js'
import type { RouteDeps } from './types.js'

/**
 * The MCP endpoint.
 *
 * `POST /mcp`, outside `/api` deliberately: `/api/v1/integrations/mcp/*` is the connector
 * surface that manages servers Nessie calls *out* to, and putting the inbound
 * server under the same prefix would leave two opposite meanings one path
 * segment apart.
 *
 * Stateless per request. The MCP transport can hold a session id and keep a
 * stream open; this one does not, because every call carries its own credential
 * and resolves its own actor, so there is nothing to remember between them —
 * and nothing to pin a client to one replica for.
 */
/**
 * Answer a request whose response nobody else will write.
 *
 * Extracted so the behaviour can be tested: the failure it exists for happens
 * inside the MCP transport, which a route test cannot easily provoke, and an
 * untested error path on a hijacked socket is exactly the kind that rots into a
 * hang without anybody noticing.
 *
 * The message is deliberately bounded. An upstream error string can carry
 * another tenant's data, and a JSON-RPC error goes straight back to a client
 * that may read it into a model.
 */
export const answerHijackedFailure = (raw: {
  end: (chunk?: string) => void
  headersSent: boolean
  writeHead: (status: number, headers: Record<string, string>) => void
}): void => {
  if (raw.headersSent) {
    // The transport already started writing; the only thing left that helps is
    // not leaving the socket open.
    raw.end()
    return
  }
  raw.writeHead(500, { 'content-type': 'application/json' })
  raw.end(JSON.stringify({
    // -32603 is JSON-RPC's internal error, which is what a client reading this
    // knows how to handle.
    error: { code: -32603, message: 'Internal server error' },
    id: null,
    jsonrpc: '2.0',
  }))
}

/** A request carrying the largest inline attachment, base64, plus its envelope. */
export const MCP_REQUEST_MAX_BYTES =
  Math.ceil(Math.max(MCP_ATTACHMENT_MAX_BYTES, SPREADSHEET_IMPORT_LIMITS.maxImportBytes) / 3) * 4 + 1024 * 1024

export const registerMcpEndpointRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  /**
   * The process's one spreadsheet service, built by the composition root. It is
   * threaded in rather than constructed here because the model cache and the
   * presence budget are its closure state: a second instance would give this
   * endpoint its own copy of every workbook a paired agent touched.
   */
  spreadsheetContext?: SpreadsheetRouteContext,
  /** The Clients tools' runtime, built with the Clients routes' own Meta, SMS and stage readers. */
  clients: McpClientsRuntime | null = null,
  /** Only the local Finance companion replaces these, with its synthetic CRM readers. */
  finance: McpFinanceRuntime = createMcpFinanceRuntime(deps, app.log),
  /** The Memories routes' own memory service connection, shared with the agent tools. */
  memories: AgentMemoriesDeps | null = null,
  authority: AgentGrantDeps = agentGrantDeps(deps),
): void => {
  const { prisma, isProjectAccessibleToActor } = deps
  // Read once, at boot. The skill evaluation arms exist for a local evaluation
  // stack; anywhere else the setting stops the API from starting, so no
  // deployment lists the placebo or answers with it.
  const skillEval = skillEvalEnabled(deps.config.mode)
  const sitePages = createSitePagesRuntime(deps)
  const mailFor = createMailRuntime(deps, metric => app.log.info(metric, 'Mailbox MCP read'))
  // The Calendar page's own functions; a provider failure is logged by its cause's name only.
  const calendar = createMcpCalendarRuntime(deps, {
    warn: (details, message) => app.log.warn(details, message),
  })
  const telephoneVoice = createAgentTelephoneVoice(deps)

  // Built once: it constructs the knowledge provider, which registers the
  // indexing and publication hooks. One per request would rebuild those.
  let knowledge: KnowledgeAccess | null = null
  // The agent tools write instruction documents through the same provider.
  let agents: McpAgentsRuntime | null = null
  try {
    const access = createKnowledgeReader(deps)
    agents = createMcpAgentsRuntime(deps, access, { log: app.log, memories })
    knowledge = {
      buildDisclosureViewer: access.buildDisclosureViewer,
      buildViewer: access.buildViewer,
      canReadVersion: access.canReadVersion,
      filterReadablePages: access.filterReadablePages,
      provider: access.provider,
    }
  } catch (error) {
    captureApiFault(error, 'mcp', 'knowledge_access_setup_failed')
    console.error('[mcp] knowledge access unavailable; document tools will refuse', error)
  }

  registerMailUpload(app, deps, authority, knowledge)

  // The stateless transport keeps no server-to-client stream and no session to
  // end, so the Streamable HTTP spec's answer to both is 405. Declared, and
  // behind the same credential gate, so a client gets that answer rather than
  // a 404 it would read as "no MCP server here".
  const endpoints = ['/mcp', '/mcp/teams/:teamId', CHATGPT_MCP_PATH]
  for (const url of endpoints) for (const method of ['GET', 'DELETE'] as const) {
    app.route({
      config: { agentCredential: true },
      handler: async (_request, reply) =>
        reply.code(405).header('allow', 'POST').send({
          error: { code: -32000, message: 'Method not allowed: this server is stateless; use POST.' },
          id: null,
          jsonrpc: '2.0',
        }),
      method,
      url,
    })
  }

  for (const url of endpoints) app.post<{ Params: { teamId?: string } }>(
    url,
    // The scope, enforced by the global hook: an agent credential reaches this
    // route and nothing else. The body limit is the largest file a tool takes
    // inline, base64-encoded, with room for the JSON-RPC around it: Fastify's
    // default 1 MiB refused every attachment over about 750 KB. Another product calls the plain
    // endpoint only: its pass names the team, so it has no use for a team's own URL.
    { bodyLimit: MCP_REQUEST_MAX_BYTES, config: { agentCredential: true, productDelegation: url === '/mcp' } },
    async (request, reply) => {
      const credential = request.agentCredential
      const product = request.productDelegation
      const actorContext = request.actorContext
      const scopes = credential?.scopes ?? product?.scopes
      if (!scopes || !actorContext) {
        sendApiError(
          reply,
          401,
          'AGENT_CREDENTIAL_REQUIRED',
          url === CHATGPT_MCP_PATH ? 'Authorize this MCP resource through OAuth.'
            : 'The MCP endpoint accepts an agent access credential. Pair one with `POST /mcp/auth/device`.',
        )
        return reply
      }

      const entries = (Array.isArray(request.body) ? request.body : [request.body]) as Array<{
        method?: string; params?: { name?: string; arguments?: { teamId?: unknown; name?: unknown } }
      } | null>
      const calls = entries.flatMap(rpc => rpc?.method === 'tools/call' && rpc.params ? [rpc.params] : [])
      for (const call of calls) {
        if (!call.name) continue
        const tool = ['nessie_tool_run_read', 'nessie_tool_run_write'].includes(call.name)
          && typeof call.arguments?.name === 'string' ? call.arguments.name : call.name
        const required = approvalToolScopes.get(tool)
        if (!required) continue
        const missing = required.find(scope => !scopes.includes(scope))
        if (missing) return sendApiError(reply, 403, 'INSUFFICIENT_SCOPE', new McpScopeError(missing).message)
        if (!pairedApprovalHuman(actorContext)) {
          return sendApiError(reply, 403, 'APPROVAL_AUTHORITY_DENIED', 'Approval tools require a paired person.')
        }
      }
      const call = Array.isArray(request.body) ? undefined : calls[0]
      const publicOrigin = resolvePublicOrigin(request, deps.config)
      // Implementation inventory only. The gateway never captures this request's
      // actor; each call passes the freshly admitted selected-team context below.
      const codingSessionServices = { prisma,
        humanAuthority: deps.humanAuthority, encryptionKeyRing: deps.encryptionKeyRing,
        publicOrigin }
      const codingSessions = createT3CodingSessionToolGateway(codingSessionServices)
      const disconnected = new AbortController()
      reply.raw.once('close', () => disconnected.abort())
      const checkBillingAccess = app.checkBillingAccess
      // One tool context per team a call runs in: the same predicates every
      // time, each closed over that team's actor rather than the approving one.
      const inheritMailboxAccess = !!credential
        && canInheritMcpResources(credential, request.mcpAccessInheritanceEnabled === true)
        && hasAnyMailAccessScope(scopes)
      const contextFor = (teamActor: AuthorizedActionContext): McpToolContext => ({
        beginUpload: (details, target) => {
          const origin = new URL(publicOrigin)
          if (deps.config.mode === 'local' && !deps.config.api.publicUrl && request.port) origin.port = String(request.port)
          return beginMailUpload(deps.authSecret, origin.href, teamActor, details, target)
        },
        mail: mailFor(teamActor, inheritMailboxAccess, async clientsSend => {
          const token = request.headers.authorization?.slice('Bearer '.length).trim()
          if (!token || !credential) return null
          const current = await verifyAgentAccessCredential(prisma, token, deps.authorizeUoa, authority)
          if (!current.ok || current.credential.id !== credential.id || !hasAnyMailAccessScope(current.scopes)) {
            return null
          }
          if (clientsSend && (!current.scopes.includes('clients_send') || !current.scopes.includes('mail_send'))) return null
          if (!credentialMatchesMcpRoute(request, deps.config, current.credential)) return null
          const inheritanceEnabled = canInheritMcpResources(current.credential, current.inheritanceEnabled)
            && hasAnyMailAccessScope(current.scopes)
          if (current.credential.allTeams) {
            const id = teamActor.actionContext.uoaIdentity?.teamId ?? teamActor.tenant.teamId
            if (!id) return null
            for (const team of await standingPathTeam(prisma, current.credential, authority, id)) {
              const admitted = await admitStandingTeam(deps, authority, current.actorContext, team)
              if (admitted && (!checkBillingAccess || await checkBillingAccess(admitted, request.log))) {
                return { actorContext: admitted, inheritanceEnabled }
              }
            }
            return null
          }
          const teams = await agentConnectionTeams(prisma, current.credential)
          const team = teams.find(row => row.teamId === teamActor.tenant.teamId)
          if (!team) return null
          const admitted = await admitAgentTeam(prisma, { base: current.actorContext, team },
            deps.authorizeUoa, authority)
          if (!admitted.ok) return null
          if (checkBillingAccess && !await checkBillingAccess(admitted.actorContext, request.log)) return null
          return { actorContext: admitted.actorContext, inheritanceEnabled }
        }, disconnected.signal),
        adminOrigin: resolveAdminOrigin(deps.config),
        teamUrl: teamUrlFor(deps, teamActor),
        personDisplays: deps.personDisplays, humanAuthority: deps.humanAuthority,
        uoaAssuranceResolver: deps.uoaAssuranceResolver,
        uoaIdentityDirectory: deps.uoaIdentityDirectory,
        buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
        memoryPool: deps.realtimeHub?.pool ?? deps.messageMemoryCaptureConfig?.pool ?? null,
        messageMemoryCaptureConfig: deps.messageMemoryCaptureConfig,
        sharedModelClient: deps.sharedModelClient,
        auditRequest: { ipAddress: request.ip, userAgent: request.headers['user-agent'] },
        taskAssignees: actor => readMcpTaskAssignees(prisma, actor, deps.uoaIdentityDirectory),
        actorContext: teamActor,
        approvalRuntime: {
          effects: approvalEffects(deps, app.log),
          finance: createFinanceApprovalRuntime(deps),
          announce: async (actor, approval, resolution) => {
            await announceApprovalResolution(deps.realtimeHub, actor, approval, resolution)
          },
          reconcile: (actor, agentId, body, paired) => reconcileAgentCoreForPerson(deps, actor, agentId, body, paired),
        },
        mcpAccessInheritanceEnabled: request.mcpAccessInheritanceEnabled === true,
        ...(credential ? {
          replaceTeamAvatar: image => replaceAgentTeamAvatar(prisma, authority, credential, teamActor, image),
        } : {}),
        requestMetadata: { ip: request.ip, userAgent: request.headers['user-agent'] },
        codingSessions,
        encryptionKeyRing: deps.encryptionKeyRing,
        cursorSecret: deps.authSecret,
        fileService: deps.fileService,
        clients,
        publicFormOrigins: { admin: commsAdminBaseUrl(deps.config), api: codingSessionServices.publicOrigin },
        agents,
        telephoneVoice,
        sitePages,
        calendar,
        finance,
        checkPolicy: (client, actor, resourceType, action) =>
          checkPolicy(client, actor, resourceType, action),
        // The same narrowing the task routes apply. Owners see the whole
        // organisation; everyone else is limited to their project memberships,
        // and passing `undefined` here — as an earlier draft did — would have
        // handed every agent an owner's reach over tasks.
        getTask: async (taskId) => {
          return getTask(
            prisma,
            taskId,
            teamActor.tenant.organizationId,
            await deps.taskVisibilityFor(teamActor, taskId),
            teamActor.actor.actorId,
            teamActor.actionContext.uoaIdentity,
            deps.personDisplays,
          ) as never
        },
        codeReviews: deepTestServiceDeps({ ...deps, realtime: deps.realtimeHub }, teamActor),
        isProjectAccessibleToActor,
        searchableProjectIds: deps.searchableProjectIds,
        taskVisibilityFor: deps.taskVisibilityFor,
        knowledge,
        prisma,
        publicOrigin: codingSessionServices.publicOrigin,
        realtime: deps.realtimeHub,
        scopes,
        spreadsheet: spreadsheetContext?.service ?? null,
        teamData: deps.teamData,
        taskEventOrigin: taskEventOriginFor(request),
      })
      const targetId = request.params.teamId
      let pathContext: AuthorizedActionContext | null = null
      let runnerTarget: string | undefined
      let connected: AgentConnectionTeam[]
      try {
        const hasTeamListCall = calls.some(item => item.name === 'nessie_team_list')
        const hasDirectoryCall = calls.some(item => item.name === 'nessie_team_list' || item.name === 'nessie_team_target')
        const batchHasTeamTargets = Array.isArray(request.body)
          && calls.some(item => typeof item.arguments?.teamId === 'string')
        const directoryTool = call?.name === 'nessie_team_list' || call?.name === 'nessie_team_target'
        runnerTarget = typeof call?.arguments?.teamId === 'string'
          ? call.arguments.teamId : undefined
        const exactTarget = targetId ?? runnerTarget
        if (!credential) {
          // The hook just admitted this person to exactly this team.
          connected = product ? [product.team] : []
          pathContext = actorContext
        } else if (credential.allTeams && exactTarget) {
          connected = []
          let targetUnavailable = false
          for (const candidate of await standingPathTeam(prisma, credential, authority, exactTarget)) {
            try {
              pathContext = await admitStandingTeam(deps, authority, actorContext, candidate, !!call && !directoryTool)
            } catch (error) {
              if (!(error instanceof TeamDirectoryError) || !error.retryable) throw error
              targetUnavailable = true
              continue
            }
            if (pathContext) {
              connected.push(candidate)
              break
            }
          }
          if (!pathContext && targetUnavailable) throw new TeamDirectoryError(true)
        } else if (credential.allTeams) {
          connected = hasDirectoryCall || batchHasTeamTargets
            ? await standingTeams(prisma, credential, authority, undefined, hasTeamListCall) : []
        } else {
          connected = await agentConnectionTeams(prisma, credential, hasTeamListCall)
        }
      } catch (error) {
        if (!(error instanceof TeamDirectoryError)) throw error
        return sendApiError(reply, error.retryable ? 503 : 403, error.retryable ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'AGENT_GRANT_REVOKED',
          error.retryable ? 'Team access could not be verified. Retry the request.' : 'The program grant has ended.')
      }
      const target = product?.team
        ?? connected.find(team => (team.publicId ?? team.teamId) === targetId || team.teamId === targetId)
      if (targetId && !target) {
        return sendApiError(reply, 403, 'TEAM_NOT_CONNECTED', 'This connection does not include that team.')
      }
      if (targetId && target && checkBillingAccess) {
        let fixedActor = pathContext
        if (!fixedActor) {
          const admitted = await admitAgentTeam(prisma, { base: actorContext, team: target },
            deps.authorizeUoa, authority, false)
          if (admitted.ok) fixedActor = admitted.actorContext
        }
        if (fixedActor && !await checkBillingAccess(fixedActor, request.log)) {
          return sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', BILLING_ACCESS_PAUSED_MESSAGE)
        }
      }
      // Outside an evaluation stack the header is not looked at.
      const skillEvalArm = skillEval ? skillEvalArmOf(request.headers[SKILL_EVAL_ARM_HEADER]) : undefined
      if (skillEvalArm === 'invalid') {
        return sendApiError(reply, 400, 'MCP_SKILL_EVAL_ARM_INVALID', `Name a1, a2 or a3 in ${SKILL_EVAL_ARM_HEADER}.`)
      }
      const connection: McpConnection = {
        resourceOrigin: resolveMcpResourceOrigin(request, deps.config),
        requireTeamId: !target && credential?.allTeams === true,
        teamAccess: target ? 'fixed' : credential?.allTeams ? 'all' : 'selected',
        ...(target && targetId ? { pathTeamId: targetId } : {}),
        contextIn: async (team, section) => {
          const admittedContext = async (actor: AuthorizedActionContext) => {
            if (checkBillingAccess && !await checkBillingAccess(actor, request.log)) {
              return { code: 'BILLING_ACCESS_REQUIRED', error: BILLING_ACCESS_PAUSED_MESSAGE }
            }
            const admittedTeamId = actor.tenant.teamId ?? actor.actionContext.teamId
            const personId = actor.actor.actorType === 'user'
              ? actor.actor.actorId
              : actor.actionContext.effectiveUserId
            if (personId && isSelectedTeam(admittedTeamId) && await readMemberSupervision(prisma, {
              organizationId: actor.tenant.organizationId,
              teamId: admittedTeamId,
              userId: personId,
            })) {
              return { code: 'SUPERVISED_MEMBER', error: "This is for the team's admins. Ask one of them to do it." }
            }
            if (section && !await canUseTeamSection(prisma, actor, section)) {
              return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to this section in the selected team.' }
            }
            return { context: contextFor(actor) }
          }
          if (team && pathContext && team === connected[0]) return admittedContext(pathContext)
          if (!credential) return { code: 'TEAM_UNAVAILABLE', error: 'This team could not be authorized.' }
          if (credential.allTeams) {
            let admitted
            try {
              admitted = team && await admitStandingTeam(deps, authority, actorContext, team)
            } catch (error) {
              if (!(error instanceof TeamDirectoryError)) throw error
              return { code: 'UOA_AUTHORIZATION_UNAVAILABLE', error: 'Retry the call when team access can be verified.' }
            }
            return admitted ? admittedContext(admitted) : { code: 'TEAM_UNAVAILABLE', error: 'This team could not be authorized.' }
          }
          if (!team) {
            return credential.teamId === null
              ? admittedContext(actorContext)
              : { code: 'TEAM_UNAVAILABLE', error: 'No approved team is available.' }
          }
          const admitted = await admitAgentTeam(prisma, { base: actorContext, team }, deps.authorizeUoa,
            authority)
          return admitted.ok
            ? admittedContext(admitted.actorContext)
            : { code: admitted.code, error: admitted.message }
        },
        listTeams: async () => {
          const visible = []
          let unavailable = false
          for (const team of target ? [target] : connected.filter(team => !runnerTarget
            || team.teamId === runnerTarget || team.publicId === runnerTarget)) {
            if (team.standing || (pathContext && team === connected[0])) {
              visible.push(team)
              continue
            }
            const admitted = await admitAgentTeam(prisma, { base: actorContext, team },
              deps.authorizeUoa, authority, false)
            if (admitted.ok) visible.push(team)
            else if (admitted.code === 'UOA_AUTHORIZATION_UNAVAILABLE') unavailable = true
          }
          if (!visible.length && unavailable) throw new TeamDirectoryError(true)
          return visible
        },
        teams: target ? [target] : connected,
        // A context built without the team databases (a partial test of other tools) has no Tables.
        tablesEnabled: deps.teamData?.settings.enabled === true,
        scopes,
        ...(product ? {
          runTool: (context, tool, args, run) => auditedProductRun(prisma, { actorContext: context.actorContext, args,
            request: { ipAddress: request.ip, userAgent: request.headers['user-agent'] }, tool }, run),
        } : {}),
        ...(skillEvalArm && skillEvalArm !== 'a2' ? { skillEvalArm } : {}),
      }
      const server = url === CHATGPT_MCP_PATH
        ? buildNessieMcpServer(connection, codingSessions, codingSessionServices, 'chatgpt')
        : buildNessieMcpServer(connection, codingSessions, codingSessionServices)

      const transport = new StreamableHTTPServerTransport({
        // Stateless: no session id to allocate, and no server-side stream to
        // keep alive between calls.
        sessionIdGenerator: undefined,
      })

      // Fastify has already read and parsed the body, so it is handed over
      // rather than re-read from the socket — the transport would otherwise
      // wait for data that has already been consumed.
      // Hijacking hands the socket to the transport, which also means Fastify's
      // error handler no longer runs for this request. Anything thrown from
      // here has to answer the client itself, or the connection simply hangs
      // until the client's own timeout — the worst failure shape available,
      // because it looks like a slow server rather than a broken one.
      reply.hijack()
      reply.raw.setHeader('Cache-Control', 'private, no-store')
      try {
        await server.connect(transport)
        await transport.handleRequest(request.raw, reply.raw, request.body)
      } catch (error) {
        captureApiFault(error, 'mcp', 'transport_request_failed', request, 500)
        console.error('[mcp] request failed', error)
        answerHijackedFailure(reply.raw)
      } finally {
        await transport.close().catch((error: unknown) =>
          captureApiFault(error, 'mcp', 'transport_close_failed', request))
        await server.close().catch((error: unknown) =>
          captureApiFault(error, 'mcp', 'server_close_failed', request))
      }
      return reply
    },
  )
}
