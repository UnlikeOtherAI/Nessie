import type { PrismaClient } from '@prisma/client'
import {
  BROWSER_ACT_TOOL_ID, BROWSER_CLOSE_TOOL_ID, BROWSER_CONTROL_TOOL_ID, BROWSER_OBSERVE_TOOL_ID, BROWSER_OPEN_TOOL_ID,
  BROWSER_TABS_TOOL_ID, BUILTIN_TOOL_DEFINITIONS, CALENDAR_EVENT_CREATE_TOOL_ID, CALENDAR_FREEBUSY_TOOL_ID,
  TOOL_CATALOG_NAME,
} from '@nessie/runtime'
import {
  CLIENTS_SERVICE_PURPOSE, CLIENTS_SERVICE_RESULT_TOOL_ID, CLIENTS_SERVICE_RUN_CAPS, CommsServiceCapabilitySchema,
  type CommsServiceCapability, type CommsServiceFailureReason,
} from '@nessie/schemas'
import { commsServiceHandoverReason, settleCommsServiceRequestInTransaction } from '@nessie/team-admin'

import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolEntry, McpToolset } from '../mcp-toolset.js'
import { summarizeToolInput } from '../tool-util.js'
import { confinedRunToolsets } from './confined-run-toolsets.js'

/*
 * What a `clients.service` run may hold (docs/standards/clients-services.md →
 * "The service run"). It carries out one customer's typed request with the one
 * capability its service names, and never sees the customer's conversation:
 *
 * - always `tool_catalog`, `system_tool_feedback` and `clients_service_result`;
 * - `team_browser`: the cloud browser verbs, never the login, secret or
 *   download verbs, and only the team's signed-in session;
 * - `connector`: the named tools of the one named instance;
 * - `calendar`: free/busy and, for `create`, event creation, on the one
 *   calendar of the one connected account;
 * - never a Clients tool, knowledge, memory, a card, a channel tool, a machine
 *   or any other connector, whatever the agent's policy grants.
 *
 * The service never widens the agent: a tool the agent's own policy does not
 * grant (the Browser switch, a calendar grant) stays off for its service run.
 * One predicate decides it for every toolset the run assembles, and the
 * per-call arm in `runToolConfinement` re-reads the request and its service at
 * every call — the revision, the pause, the 40-call / 10-minute bound.
 */

type ActorLike = { actionContext: { purpose?: string | null; clientsServiceRequestId?: string } }

export const isClientsServiceRun = (actorContext: ActorLike): boolean =>
  actorContext.actionContext.purpose === CLIENTS_SERVICE_PURPOSE

/** The request a service run carries out, from the context the start job stamped; null for any other run. */
export const clientsServiceRequestIdOf = (actorContext: ActorLike): string | null =>
  isClientsServiceRun(actorContext) ? actorContext.actionContext.clientsServiceRequestId ?? null : null

/** The cloud browser verbs a `team_browser` service holds: never login, secret or download. */
export const CLIENTS_SERVICE_BROWSER_TOOL_IDS: ReadonlySet<string> = new Set([
  BROWSER_OPEN_TOOL_ID, BROWSER_CONTROL_TOOL_ID, BROWSER_OBSERVE_TOOL_ID, BROWSER_ACT_TOOL_ID,
  BROWSER_CLOSE_TOOL_ID, BROWSER_TABS_TOOL_ID,
])

/** A connector tool as the run's MCP toolset names it. */
export type ClientsServiceMcpTool = Pick<McpToolEntry, 'instanceId' | 'originalToolName'>

/**
 * The one predicate: whether a run carrying out this service may hold a tool
 * of this name. A connector tool is named by its MCP entry; without one a
 * name that is not a builtin of the capability is never held.
 */
export const clientsServiceRunHolds = (
  /** Null when the run's request could not be read: it then holds only the three it always holds. */
  service: { capability: CommsServiceCapability } | null,
  toolName: string,
  mcpTool?: ClientsServiceMcpTool | null,
): boolean => {
  if (toolName === TOOL_CATALOG_NAME || toolName === 'system_tool_feedback'
    || toolName === CLIENTS_SERVICE_RESULT_TOOL_ID) return true
  if (!service) return false
  const capability = service.capability
  switch (capability.kind) {
    case 'team_browser':
      return CLIENTS_SERVICE_BROWSER_TOOL_IDS.has(toolName)
    case 'calendar':
      return (toolName === CALENDAR_FREEBUSY_TOOL_ID && capability.operations.includes('freebusy'))
        || (toolName === CALENDAR_EVENT_CREATE_TOOL_ID && capability.operations.includes('create'))
    case 'connector':
      return mcpTool != null && mcpTool.instanceId === capability.instanceId
        && capability.toolNames.includes(mcpTool.originalToolName)
  }
}

/** Every builtin a service run is not offered. */
export const clientsServiceWithheldToolIds = (service: { capability: CommsServiceCapability } | null):
  ReadonlySet<string> =>
  new Set(BUILTIN_TOOL_DEFINITIONS.filter((tool) => !clientsServiceRunHolds(service, tool.id)).map((tool) => tool.id))

export const CLIENTS_SERVICE_RUN_REFUSAL = 'This run carries out one customer service, so it holds only that '
  + 'service\'s capability and clients_service_result: it cannot use this tool.'
export const CLIENTS_SERVICE_NOT_A_SERVICE_RUN = 'Only a run carrying out a customer service can report a service '
  + 'result.'
export const CLIENTS_SERVICE_ENDED = 'This customer service request is no longer running, so nothing more can be '
  + 'done for it.'
export const CLIENTS_SERVICE_BUDGET_SPENT = `This service run has used its ${CLIENTS_SERVICE_RUN_CAPS.toolCalls} `
  + `calls or ${CLIENTS_SERVICE_RUN_CAPS.wallclockMs / 60_000} minutes. Stop now: the request will be handed to a `
  + 'person.'
export const CLIENTS_SERVICE_CHANGED = 'The service was changed or paused after the customer asked, so this request '
  + 'has been handed to a person. Stop now.'

/** A resumed service keeps its original deadline; ordinary runs have no service deadline. */
export const clientsServiceRunDeadline = async (
  prisma: PrismaClient, runId: string, actorContext: ActorLike,
): Promise<{ at: Date; reason: Error } | undefined> => {
  if (!isClientsServiceRun(actorContext)) return undefined
  const run = await prisma.run.findUniqueOrThrow({ where: { id: runId },
    select: { startedAt: true, createdAt: true } })
  return { at: new Date((run.startedAt ?? run.createdAt).getTime() + CLIENTS_SERVICE_RUN_CAPS.wallclockMs),
    reason: new Error(CLIENTS_SERVICE_BUDGET_SPENT) }
}

/** A service run's capability, parsed from the row on every read. */
export type ClientsServiceRunState = {
  request: { id: string; status: string; runId: string | null; serviceRevision: number; conversationId: string
    organizationId: string }
  service: { id: string; name: string; revision: number; pausedAt: Date | null; capability: CommsServiceCapability }
}

/**
 * The request a run carries out and its service, read now. A run started from
 * a pended kickoff binds itself to the request here, once, by a conditional
 * update; any other run of the request is answered null.
 */
export const loadClientsServiceRun = async (
  prisma: PrismaClient,
  input: { requestId: string; runId: string },
): Promise<ClientsServiceRunState | null> => {
  await prisma.commsServiceRequest.updateMany({ where: { id: input.requestId, status: 'running', runId: null },
    data: { runId: input.runId } })
  const request = await prisma.commsServiceRequest.findFirst({ where: { id: input.requestId, runId: input.runId },
    select: { id: true, status: true, runId: true, serviceRevision: true, conversationId: true, organizationId: true,
      service: { select: { id: true, name: true, revision: true, pausedAt: true, capability: true } } } })
  if (!request) return null
  const capability = CommsServiceCapabilitySchema.safeParse(request.service.capability)
  if (!capability.success) return null
  const { service, ...rest } = request
  return { request: rest, service: { ...service, capability: capability.data } }
}

/** The account and calendar pinned to this service, rechecked before a credential is opened. */
export const clientsServiceCalendarFor = async (context: {
  prisma: PrismaClient; run: { id: string }; actorContext: ActorLike
}): Promise<Extract<CommsServiceCapability, { kind: 'calendar' }> | null> => {
  if (!isClientsServiceRun(context.actorContext)) return null
  const requestId = clientsServiceRequestIdOf(context.actorContext)
  const state = requestId ? await loadClientsServiceRun(context.prisma, { requestId, runId: context.run.id }) : null
  if (!state || state.request.status !== 'running' || state.service.pausedAt
    || state.service.revision !== state.request.serviceRevision) throw new Error(CLIENTS_SERVICE_ENDED)
  if (state.service.capability.kind !== 'calendar') throw new Error(CLIENTS_SERVICE_RUN_REFUSAL)
  return state.service.capability
}

/** Whether the run has spent its fixed bound: calls it has made, or time since it started. */
export const clientsServiceBudgetSpent = async (
  prisma: PrismaClient,
  runId: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const [calls, run] = await Promise.all([
    prisma.toolCall.count({ where: { runId, parentToolCallId: null } }),
    prisma.run.findUnique({ where: { id: runId }, select: { startedAt: true, createdAt: true } }),
  ])
  const started = run?.startedAt ?? run?.createdAt ?? now
  return calls >= CLIENTS_SERVICE_RUN_CAPS.toolCalls
    || now.getTime() - started.getTime() >= CLIENTS_SERVICE_RUN_CAPS.wallclockMs
}

/** End a running request `failed` and hand its conversation to a person. */
export const failClientsServiceRequest = (
  prisma: PrismaClient,
  state: ClientsServiceRunState,
  input: { reason: CommsServiceFailureReason; agentId: string },
): Promise<boolean> => prisma.$transaction((tx) => settleCommsServiceRequestInTransaction(tx, {
  requestId: state.request.id, from: ['running'], status: 'failed', failureReason: input.reason,
  handoverReason: commsServiceHandoverReason(state.service.name, input.reason),
  actor: { actorType: 'agent', actorId: input.agentId },
}))

/**
 * A service run reached a terminal status with its request still running —
 * it never reported a result, or spent its bound: the request ends `failed`
 * (`budget` or `no_result`) and its conversation goes to a person. Called
 * from every terminal transition (`cleanupTerminalRun`), so no path forgets it.
 */
export const settleClientsServiceRunEnd = async (prisma: PrismaClient, runId: string): Promise<void> => {
  const running = await prisma.commsServiceRequest.findFirst({ where: { runId, status: 'running' },
    select: { id: true, agentId: true } })
  if (!running) return
  const state = await loadClientsServiceRun(prisma, { requestId: running.id, runId })
  if (!state) return
  const reason = await clientsServiceBudgetSpent(prisma, runId) ? 'budget' : 'no_result'
  await failClientsServiceRequest(prisma, state, { reason, agentId: running.agentId })
}

/**
 * A calendar call's arguments, checked against the service: the named
 * calendar only, no guests (inviting mails someone on the account's behalf)
 * and no conference link. Null when they fit.
 */
export const clientsServiceCalendarRefusal = (
  capability: Extract<CommsServiceCapability, { kind: 'calendar' }>,
  toolName: string,
  args: Record<string, unknown>,
): string | null => {
  const attendees = args.attendees
  if (Array.isArray(attendees) ? attendees.length > 0 : attendees !== undefined) {
    return 'A customer service may not invite or look up other people: call it without attendees.'
  }
  if (toolName !== CALENDAR_EVENT_CREATE_TOOL_ID) return null
  if (args.addMeet === true) return 'A customer service may not add a conference link.'
  const calendarId = typeof args.calendarId === 'string' ? args.calendarId : 'primary'
  return calendarId === capability.calendarId ? null
    : `This service may only use calendar ${JSON.stringify(capability.calendarId)}: pass that calendarId.`
}

/**
 * The run's connector and machine toolsets. A service run is never bound a
 * machine; a `connector` service is built the run's ordinary MCP toolset and
 * keeps only the named tools of the named instance, whose dispatch refuses
 * every other name. Any other capability holds no connector at all.
 */
export const runClientsServiceForeignToolsets = async (
  service: { capability: CommsServiceCapability } | null,
  build: { mcp: () => Promise<McpToolset> },
): Promise<{ mcpToolset: McpToolset; executorToolset: ExecutorToolset }> => {
  const confined = confinedRunToolsets(CLIENTS_SERVICE_RUN_REFUSAL)
  if (service?.capability.kind !== 'connector') return confined
  const built = await build.mcp()
  const entries = built.entries.filter((entry) => clientsServiceRunHolds(service, entry.exposedName, entry))
  const held = new Set(entries.map((entry) => entry.exposedName))
  return {
    executorToolset: confined.executorToolset,
    mcpToolset: {
      entries,
      managedResearchToolNames: new Set(),
      deepCrm: null,
      deepCrmRefusal: null,
      timeoutErrorFor: built.timeoutErrorFor,
      dispatch: (name, args, toolCallId, signal) => held.has(name) ? built.dispatch(name, args, toolCallId, signal)
        : Promise.resolve({ inputSummary: summarizeToolInput(args), output: CLIENTS_SERVICE_RUN_REFUSAL,
          success: false }),
    },
  }
}

/**
 * Whether a run may park on an approval: not on a handoff turn, and never on a
 * customer service's run, which has no person to wait for — a call that would
 * need one is refused instead.
 */
export const runMaySuspend = (run: ActorLike, isHandoffTurn: boolean): boolean =>
  !isHandoffTurn && !isClientsServiceRun(run)

/**
 * The `structuralGate` hook for a service run's own tools: the browser and
 * calendar writes were already checked by the run's confinement — origins,
 * session, calendar, arguments — and there is no person to ask, so the call
 * is never escalated to an approval. Every other run returns null.
 */
export const buildClientsServiceApprovalHook = (run: ActorLike) =>
  async (input: { toolName: string }) =>
    isClientsServiceRun(run) && (CLIENTS_SERVICE_BROWSER_TOOL_IDS.has(input.toolName)
      || input.toolName === CALENDAR_EVENT_CREATE_TOOL_ID) ? { escalate: false } : null
