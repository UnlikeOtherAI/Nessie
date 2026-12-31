import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyBaseLogger, FastifyRequest } from 'fastify'

import { captureApiFault } from '../lib/api-faults.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import type { SpreadsheetRouteContext } from '../routes/knowledge-spreadsheets-context.js'
import type { RouteDeps } from '../routes/types.js'
import { reconcileAgentCoreForPerson } from '../services/agent-core-reconcile.js'
import type { AgentMemoriesDeps } from '../services/agent-memories.js'
import { announceApprovalResolution, approvalEffects } from '../services/approval-resolution-runtime.js'
import { commsAdminBaseUrl } from '../services/comms/oauth-config.js'
import { deepTestServiceDeps } from '../services/deeptest-deps.js'
import { createKnowledgeReader, type KnowledgeAccess } from '../services/knowledge-reader.js'
import { checkPolicy } from '../services/policy.js'
import { getTask } from '../services/tasks.js'
import { createAgentTelephoneVoice } from '../services/voice/telephony/agent-telephone-voice.js'
import { createMcpAgentsRuntime, type McpAgentsRuntime } from './agents-runtime.js'
import { createMcpCalendarRuntime } from './calendar-runtime.js'
import type { McpClientsRuntime } from './clients-runtime.js'
import { createFinanceApprovalRuntime } from './finance-approval-runtime.js'
import type { McpFinanceRuntime } from './finance-runtime.js'
import { createMailRuntime } from './mail-runtime.js'
import { beginMailUpload } from './mail-upload.js'
import { createSitePagesRuntime } from './site-pages-runtime.js'
import { readMcpTaskAssignees } from './task-assignees.js'
import { teamUrlFor } from './team-url.js'
import type { McpToolContext } from './tool-context.js'

/** What depends on who is calling, rather than on this API or the team. */
type McpCaller = Pick<McpToolContext,
  'holderId' | 'mail' | 'mcpAccessInheritanceEnabled' | 'replaceTeamAvatar' | 'scopes'>

type McpCall = {
  request: Pick<FastifyRequest, 'ip' | 'port' | 'headers' | 'authenticatedWith' | 'agentCredential' | 'productDelegation'
    | 'voiceCredential'>
  publicOrigin: string
  codingSessions?: CodingSessionToolGateway
}

/**
 * The tools' runtimes, built once per process, and the context a call runs in.
 *
 * Two callers use it: the MCP endpoint, for a program a person paired, and the
 * Home Screen widgets, for the person's own phone. Both hand a tool the same
 * predicates and services, so a widget cannot show what the person could not open.
 */
export const createMcpToolContexts = (
  deps: RouteDeps,
  log: FastifyBaseLogger,
  shared: {
    spreadsheetContext?: SpreadsheetRouteContext
    clients: McpClientsRuntime | null
    finance: McpFinanceRuntime
    memories: AgentMemoriesDeps | null
  },
) => {
  const { prisma } = deps
  const { spreadsheetContext, clients, finance, memories } = shared
  const sitePages = createSitePagesRuntime(deps)
  const mailFor = createMailRuntime(deps, metric => log.info(metric, 'Mailbox MCP read'))
  // The Calendar page's own functions; a provider failure is logged by its cause's name only.
  const calendar = createMcpCalendarRuntime(deps, {
    warn: (details, message) => log.warn(details, message),
  })
  const telephoneVoice = createAgentTelephoneVoice(deps)

  // Built once: it constructs the knowledge provider, which registers the
  // indexing and publication hooks. One per request would rebuild those.
  let knowledge: KnowledgeAccess | null = null
  // The agent tools write instruction documents through the same provider.
  let agents: McpAgentsRuntime | null = null
  try {
    const access = createKnowledgeReader(deps)
    agents = createMcpAgentsRuntime(deps, access, { log, memories })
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

  const contextFor = (call: McpCall, teamActor: AuthorizedActionContext, caller: McpCaller): McpToolContext => {
    const { request, publicOrigin, codingSessions } = call
    return {
      beginUpload: (details, target) => {
        const origin = new URL(publicOrigin)
        if (deps.config.mode === 'local' && !deps.config.api.publicUrl && request.port) origin.port = String(request.port)
        return beginMailUpload(deps.authSecret, origin.href, teamActor, details, target)
      },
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
        effects: approvalEffects(deps, log),
        finance: createFinanceApprovalRuntime(deps),
        announce: async (actor, approval, resolution) => {
          await announceApprovalResolution(deps.realtimeHub, actor, approval, resolution)
        },
        reconcile: (actor, agentId, body, paired) => reconcileAgentCoreForPerson(deps, actor, agentId, body, paired),
      },
      requestMetadata: { ip: request.ip, userAgent: request.headers['user-agent'] },
      codingSessions,
      encryptionKeyRing: deps.encryptionKeyRing,
      cursorSecret: deps.authSecret,
      fileService: deps.fileService,
      clients,
      publicFormOrigins: { admin: commsAdminBaseUrl(deps.config), api: publicOrigin },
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
      isProjectAccessibleToActor: deps.isProjectAccessibleToActor,
      searchableProjectIds: deps.searchableProjectIds,
      taskVisibilityFor: deps.taskVisibilityFor,
      knowledge,
      prisma,
      publicOrigin,
      realtime: deps.realtimeHub,
      spreadsheet: spreadsheetContext?.service ?? null,
      teamData: deps.teamData,
      taskEventOrigin: taskEventOriginFor(request),
      ...caller,
    }
  }
  return { contextFor, knowledge, mailFor }
}

export type McpToolContexts = ReturnType<typeof createMcpToolContexts>
