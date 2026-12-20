import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, EVENT_RESULT_SUBMIT_TOOL_ID, TOOL_CATALOG_NAME } from '@nessie/runtime'
import {
  internalEventByPurpose,
  type AuthorizedActionContext,
  type InternalEventDefinition,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { recordTriggerHealthFailureInTransaction } from '@nessie/team-admin'

import { fireHooksFor } from '../../control/internal-event-hooks.js'
import { loadInternalEventWake, skipInternalEventWake } from '../../control/internal-event-wake.js'
import { executorToolTimeouts } from '../executor-command-timing.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import { summarizeToolInput } from '../tool-util.js'
import type { RunAdmission } from './queued-run-admission.js'

/*
 * What a run woken by an internal event may hold
 * (docs/standards/internal-events.md → "The run"). One predicate decides it
 * for every toolset the run assembles — the builtins it is offered, the
 * connector and machine toolsets it is never built, and the per-call refusal
 * in `authorizeToolExecution`:
 *
 * - an `untrusted` event's wake holds `tool_catalog`, the builtins of the
 *   categories its entry names (`all`, or `safe_only` for reads), and
 *   `event_result_submit` when the event takes a result — nothing else,
 *   whatever the agent's policy grants; no connector or machine toolset is
 *   built for it, and it recalls nothing;
 * - a `trusted` event's wake holds what its policy grants, plus
 *   `event_result_submit` when the event takes a result;
 * - every other run is never offered `event_result_submit`.
 *
 * Confinement follows the run's purpose, which the fire stamped: a wake that
 * somehow lost its delivery id is still confined.
 */

type ActorLike = Pick<AuthorizedActionContext, 'actionContext'>

const DEFINITIONS = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

/** The entry a run's purpose names, whether or not it carries its delivery. */
export const internalEventEntryOfRun = (actorContext: ActorLike): InternalEventDefinition | null =>
  internalEventByPurpose(actorContext.actionContext.purpose)

/** The event and delivery an internal event's wake serves, or null for any other run. */
export const internalEventRunOf = (
  actorContext: ActorLike,
): { entry: InternalEventDefinition; deliveryId: string } | null => {
  const entry = internalEventEntryOfRun(actorContext)
  const deliveryId = actorContext.actionContext.internalEventDeliveryId
  return entry && deliveryId ? { entry, deliveryId } : null
}

/** Whether a run of this entry may hold a tool of this name. */
export const internalEventRunHolds = (entry: InternalEventDefinition, toolName: string): boolean => {
  if (toolName === TOOL_CATALOG_NAME || toolName === 'system_tool_feedback') return true
  if (toolName === EVENT_RESULT_SUBMIT_TOOL_ID) return entry.result !== null
  if (entry.allowedTools && !entry.allowedTools.includes(toolName)) return false
  // Named out by the entry whatever its categories admit: a read that records no source.
  if (entry.excludedTools?.includes(toolName)) return false
  if (entry.trust === 'trusted') return true
  const tool = DEFINITIONS.get(toolName)
  if (!tool) return false
  const rule = entry.toolCategories?.[tool.category]
  return rule === 'all' || (rule === 'safe_only' && tool.safe)
}

/** Every builtin a run is not offered: an event's wake by its entry, any other run `event_result_submit`. */
export const withheldForInternalEvent = (entry: InternalEventDefinition | null): ReadonlySet<string> =>
  new Set(BUILTIN_TOOL_DEFINITIONS
    .filter((tool) => entry ? !internalEventRunHolds(entry, tool.id) : tool.id === EVENT_RESULT_SUBMIT_TOOL_ID)
    .map((tool) => tool.id))

const refusalFor = (entry: InternalEventDefinition): string =>
  `An internal event (${entry.name}) woke this run with what was written outside this workspace, so it holds only `
  + 'the tools that event allows: it cannot use this tool.'

/** Why `authorizeToolExecution` refuses a tool on an untrusted event's wake, or null. */
export const internalEventRunRefusal = (toolName: string, actorContext: ActorLike): string | null => {
  const entry = internalEventEntryOfRun(actorContext)
  return entry?.trust === 'untrusted' && !internalEventRunHolds(entry, toolName) ? refusalFor(entry) : null
}

/** Whether a run is confined: an untrusted event's wake. */
export const confinedInternalEventRun = (actorContext: ActorLike): boolean =>
  internalEventEntryOfRun(actorContext)?.trust === 'untrusted'

const refused = (entry: InternalEventDefinition | null) => async (_name: string, args: Record<string, unknown>) => ({
  inputSummary: summarizeToolInput(args),
  output: entry ? refusalFor(entry) : 'This run cannot use this tool.',
  success: false,
})

const confinedMcpToolset = (entry: InternalEventDefinition | null): McpToolset => ({
  dispatch: refused(entry),
  entries: [],
  managedResearchToolNames: new Set(),
  timeoutErrorFor: () => null,
})

const confinedExecutorToolset = (entry: InternalEventDefinition | null): ExecutorToolset => ({
  codingSessions: null,
  descriptors: [],
  dispatch: refused(entry),
  handledNames: new Set(),
  machines: [],
  mcpCatalog: async () => ({
    failure: { inputSummary: '', output: entry ? refusalFor(entry) : 'No machine.', success: false },
  }),
  finishCatalogRead: async () => undefined,
  ...executorToolTimeouts(() => undefined),
})

/**
 * The run's connector and machine toolsets. An untrusted event's wake is never
 * built either — no connector is listed and no machine is bound for it — and
 * holds two empty toolsets whose dispatch refuses; every other run builds both.
 */
export const runForeignToolsets = async (
  actorContext: ActorLike,
  build: { mcp: () => Promise<McpToolset>; executor: () => Promise<ExecutorToolset> },
): Promise<{ mcpToolset: McpToolset; executorToolset: ExecutorToolset }> => {
  if (confinedInternalEventRun(actorContext)) {
    const entry = internalEventEntryOfRun(actorContext)
    return { mcpToolset: confinedMcpToolset(entry), executorToolset: confinedExecutorToolset(entry) }
  }
  const [mcpToolset, executorToolset] = await Promise.all([build.mcp(), build.executor()])
  return { mcpToolset, executorToolset }
}

/**
 * Last-moment admission for an internal event's wake that waited in the queue
 * or behind another run: the trigger switched off since the fire, or the
 * entry's recheck (`atRunStart`) answering `skip` or `pause`, ends the run
 * quietly, before any provider sees its prompt, and settles every delivery
 * folded into it as skipped with the reason. A pause records the trigger's
 * health, as a scheduled run's lapsed authority does.
 */
export const revalidateInternalEventRunAdmission = async (
  prisma: PrismaClient,
  context: { agent: { id: string }; run: { threadId: string } },
  payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId'>,
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission,
): Promise<RunAdmission> => {
  if (!internalEventEntryOfRun(payload.actorContext)) return 'admitted'
  return prisma.$transaction(async (tx): Promise<RunAdmission> => {
    const message = await tx.message.findUnique({ where: { id: payload.messageId }, select: { metadata: true } })
    const wake = message
      ? await loadInternalEventWake(tx, {
          metadata: message.metadata, agentId: context.agent.id, threadId: context.run.threadId,
        })
      : null
    // Not a kickoff (a continuation after an approval): not this admission's to judge.
    if (!wake) return 'admitted'
    if (!wake.live) return 'cancelled'
    const checked = await fireHooksFor(wake.entry.name).recheck(tx, {
      entry: wake.entry, trigger: wake.row, fire: wake.fire, atRunStart: true, humanAuthorityAdmission,
    })
    if (checked.kind === 'ok') return 'admitted'
    return {
      triggerId: wake.row.id,
      deliveryIds: wake.kickoff.events.map(event => event.deliveryId),
      settle: async (writer) => {
        if (checked.kind === 'pause') {
          await recordTriggerHealthFailureInTransaction(writer, {
            error: { isReauthorizable: false, message: checked.message, reason: checked.reason },
            triggerId: wake.row.id, expectedConfig: wake.row.config, onlyActive: true,
          })
        }
        await skipInternalEventWake(writer, wake, checked.reason)
      },
    }
  })
}
