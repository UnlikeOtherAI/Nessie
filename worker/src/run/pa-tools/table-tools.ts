import {
  TABLE_CHANGED_EVENT, TABLE_FIXED_LIMITS, TableChangedPayloadSchema, type TableToolCall, type TableToolId,
} from '@nessie/schemas'
import { teamScope } from '@nessie/team-admin'
import type { TeamDataDeps } from '@nessie/team-data'
import {
  TABLE_TOOL_TIME_ZONE, parseTableToolCall, planTableTool, runTableTool, tableToolRefusals, type TableAudience,
} from '@nessie/team-data/tools'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { postTableCard } from './table-card.js'
import { assertTableWriteShareable, stampTableReads, type TableWriteAlsoRead } from './table-disclosure.js'
import { deliverTableExport } from './table-export-delivery.js'
import { resolveRunImportSource } from './table-import-source.js'
import { tableViewerForRun } from './table-viewer.js'

/*
 * The `table_*` builtins (docs/plans/2026-11-17-team-databases/access-and-agents.md
 * → "Agent tools"). Each call is parsed by the shared shapes and run by
 * `@nessie/team-data/tools`, which the `nessie_table_*` MCP mirrors run too.
 * What is the run's own is done here: its viewer, what it read, whether it may
 * publish into the table's audience, the card in its conversation, and the
 * `table.changed` hint.
 */

/** What one agent call may receive: refused past it, never truncated. */
const AGENT_ANSWER_LIMIT = { maxRows: TABLE_FIXED_LIMITS.agentMaxRows, maxCells: TABLE_FIXED_LIMITS.agentMaxCells }

/** `table.changed` on the team scope, as the routes publish it. A lost hint costs a stale screen, never data. */
const announceChange = async (
  context: BuiltinToolRuntimeContext, change: { tableId: string; seq: number },
): Promise<void> => {
  await context.realtimeTransport.publishWs([teamScope(context.channel.organizationId, resolveRunTeamId(context))], {
    event: TABLE_CHANGED_EVENT,
    data: TableChangedPayloadSchema.parse(change),
  }).catch((error: unknown) => console.warn('[tables] table.changed broadcast failed', error))
}

/**
 * What a call reads itself before it writes: its filters' tables, and for an
 * import its file, read into a sink of its own so the run's record is
 * unchanged until the write is allowed (the exact-request permit is bound to
 * that record).
 */
const callReads = async (
  context: BuiltinToolRuntimeContext, call: TableToolCall, filterReads: readonly TableAudience[],
): Promise<TableWriteAlsoRead> => {
  if (call.tool !== 'table_import' || !call.input.source) return { scopes: filterReads }
  const probe = createConsumedSourceSink()
  await resolveRunImportSource({ ...context, consumedSources: probe }, call.input.source)
  return { scopes: [...filterReads, ...probe.list()], privateSources: probe.privateConversationSources() }
}

const runCall = async (
  context: BuiltinToolRuntimeContext, deps: TeamDataDeps, toolId: TableToolId, args: Record<string, unknown>,
): Promise<{ outputPreview: string }> => {
  const call = parseTableToolCall(toolId, args)
  const viewer = await tableViewerForRun(context)
  const plan = await planTableTool(deps, viewer, call)
  // Held to what the run has read before anything changes, what the call reads itself included.
  if (plan.publishesTo) {
    await assertTableWriteShareable(context, { toolName: toolId, args }, plan.publishesTo,
      await callReads(context, call, plan.reads))
  }
  stampTableReads(context, plan.reads)
  const outcome = await runTableTool(deps, viewer, call, {
    answerLimit: AGENT_ANSWER_LIMIT, timeZone: TABLE_TOOL_TIME_ZONE,
    transfer: { origin: context.actorContext, importSource: (request) => resolveRunImportSource(context, request),
      roomProjectId: context.channel.projectId ?? null },
  })
  stampTableReads(context, outcome.reads)
  if (outcome.changed) await announceChange(context, outcome.changed)
  const card = outcome.card
    ? await postTableCard(context, outcome.card.ref, { table: outcome.card.table, ...(outcome.card.view
      ? { view: outcome.card.view } : {}) })
    : null
  const delivered = outcome.file && call.tool === 'table_export'
    ? await deliverTableExport(context, call.input, outcome.file, {
      name: String((outcome.result.table as { name: string }).name),
      projectId: (outcome.result.table as { projectId: string | null }).projectId })
    : null
  return { outputPreview: JSON.stringify({ ...outcome.result, ...(card ? { cardPosted: true } : {}),
    ...(delivered ? { file: delivered } : {}) }) }
}

/** One `table_*` call. A refusal comes back as the tool's error, in the one refusal shape. */
export const runTableBuiltin = async (
  context: BuiltinToolRuntimeContext, toolId: TableToolId, args: Record<string, unknown>,
): Promise<{ outputPreview: string }> => {
  const teamData = context.teamData
  if (!teamData?.settings.enabled) throw new Error('Tables are not available on this deployment.')
  try {
    return await runCall(context, { teamData, prisma: context.prisma }, toolId, args)
  } catch (error) {
    const refusals = tableToolRefusals(error)
    if (refusals) throw new Error(JSON.stringify({ refused: refusals }))
    throw error
  }
}
