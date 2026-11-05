import type { PrismaClient } from '@prisma/client'
import { TOOL_CATALOG_NAME } from '@nessie/runtime'
import { CLIENTS_SERVICE_RESULT_TOOL_ID } from '@nessie/schemas'

import { clientsServiceBrowserRefusal } from '../browser-cloud/act-approval-gate.js'
import {
  CLIENTS_SERVICE_BUDGET_SPENT, CLIENTS_SERVICE_CHANGED, CLIENTS_SERVICE_ENDED, CLIENTS_SERVICE_NOT_A_SERVICE_RUN,
  CLIENTS_SERVICE_RUN_REFUSAL, clientsServiceBudgetSpent, clientsServiceCalendarRefusal, clientsServiceRequestIdOf,
  clientsServiceRunHolds, failClientsServiceRequest, isClientsServiceRun, loadClientsServiceRun,
  type ClientsServiceMcpTool,
} from './clients-service-setup.js'
import type { RunContext } from './types.js'

/*
 * The per-call arm of a service run's confinement (`runToolConfinement`,
 * reason `clients_service_confined`). Every call re-reads the request and its
 * service, so a request that ended, a service edited or paused since the
 * customer asked, and a run past its fixed bound are refused at the next call,
 * and every refusal is structural — a tool name, an origin, a session kind, a
 * calendar id — never a judgement of what a page or a customer said.
 */

type ActorLike = { actionContext: { purpose?: string | null; clientsServiceRequestId?: string } }

export const clientsServiceRunRefusal = async (
  prisma: PrismaClient,
  input: {
    context: Pick<RunContext, 'run' | 'agent'>
    actorContext: ActorLike
    toolName: string
    args: Record<string, unknown>
    mcpTool?: ClientsServiceMcpTool | null
    /** The person the run acts for, the account owner a calendar service must be. */
    effectiveUserId?: string | null
    now?: Date
  },
): Promise<string | null> => {
  const { context, actorContext, toolName, args } = input
  if (!isClientsServiceRun(actorContext)) {
    return toolName === CLIENTS_SERVICE_RESULT_TOOL_ID ? CLIENTS_SERVICE_NOT_A_SERVICE_RUN : null
  }
  const requestId = clientsServiceRequestIdOf(actorContext)
  const state = requestId ? await loadClientsServiceRun(prisma, { requestId, runId: context.run.id }) : null
  if (!state || state.request.status !== 'running') return CLIENTS_SERVICE_ENDED
  if (toolName === TOOL_CATALOG_NAME) return null
  if (state.service.revision !== state.request.serviceRevision || state.service.pausedAt) {
    await failClientsServiceRequest(prisma, state, { reason: 'revision', agentId: context.agent.id })
    return CLIENTS_SERVICE_CHANGED
  }
  if (await clientsServiceBudgetSpent(prisma, context.run.id, input.now)) return CLIENTS_SERVICE_BUDGET_SPENT
  if (!clientsServiceRunHolds(state.service, toolName, input.mcpTool)) return CLIENTS_SERVICE_RUN_REFUSAL
  const capability = state.service.capability
  if (capability.kind === 'calendar' && toolName !== CLIENTS_SERVICE_RESULT_TOOL_ID
    && toolName !== 'system_tool_feedback') {
    const owner = input.effectiveUserId ? await prisma.commsConnection.count({ where: {
      id: capability.accountId, organizationId: state.request.organizationId, ownerUserId: input.effectiveUserId,
      status: 'active' } }) : 0
    if (owner === 0) return 'This service\'s calendar account is not connected for the person it acts for.'
    return clientsServiceCalendarRefusal(capability, toolName, args)
  }
  if (capability.kind === 'team_browser') {
    const browser = await clientsServiceBrowserRefusal(prisma, context, { origins: capability.origins, toolName, args })
    if (browser?.offOrigin) await failClientsServiceRequest(prisma, state, { reason: 'off_origin', agentId: context.agent.id })
    return browser?.message ?? null
  }
  return null
}
