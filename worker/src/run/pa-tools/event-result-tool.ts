import { Prisma } from '@prisma/client'
import { SUPPORT_TRIAGE, SupportAssessment } from '@nessie/schemas'
import { EVENT_RESULT_SUBMIT_TOOL_ID } from '@nessie/runtime'

import { fireHooksFor } from '../../control/internal-event-hooks.js'
import { internalEventRunOf } from '../execute/internal-event-run-setup.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { writeSupportAssessment } from '../execute/support-triage-scope.js'
import { assertProjectWriteDestination, result } from './ticket-context.js'

/**
 * `event_result_submit { result }` (docs/standards/internal-events.md →
 * "Results"): the one result of the wake this run serves. Which delivery is
 * the run's, never the model's: it comes from the actor context the fire
 * stamped. The result is validated against the event's own schema, written
 * on the delivery by a conditional update that only an empty result passes,
 * and handed to the event's source (`onResult`) in the same transaction.
 */

class ResultAlreadySubmitted extends Error {}

const issuesOf = (error: { issues: Array<{ path: Array<string | number>; message: string }> }): string =>
  error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') : 'result'}: ${issue.message}`).join('; ')

export const runEventResultSubmitTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const run = internalEventRunOf(context.actorContext)
  if (!run?.entry.result) throw new Error('No internal event that takes a result woke this run, so there is nothing to submit.')
  const parsed = run.entry.result.safeParse(input['result'])
  if (!parsed.success) throw new Error(`The result does not have the shape this event takes — ${issuesOf(parsed.error)}.`)
  const support = run.entry.name === SUPPORT_TRIAGE
  if (support) {
    if (!context.channel.projectId || !context.consumedSources) throw new Error('Missing project authority.')
    await assertProjectWriteDestination(context, { organizationId: context.channel.organizationId,
      projectId: context.channel.projectId })
  }
  // Trigger history may be visible outside the project. Leave technical notes on the ticket only.
  const receipt = support ? { disposition: SupportAssessment.parse(parsed.data).disposition } : parsed.data
  const hooks = fireHooksFor(run.entry.name)
  let deliveryId = run.deliveryId
  try {
    await context.prisma.$transaction(async (tx) => {
      if (support) deliveryId = await writeSupportAssessment(tx, context, parsed.data)
      const written = await tx.$queryRaw<Array<{ triggerId: string }>>(Prisma.sql`
        UPDATE "agent_trigger_deliveries"
           SET "result" = ${JSON.stringify(receipt)}::jsonb, "result_at" = now()
         WHERE "id" = ${deliveryId}::uuid AND "result_at" IS NULL
        RETURNING "trigger_id" AS "triggerId"
      `)
      const delivery = written[0]
      if (!delivery) throw new ResultAlreadySubmitted()
      await hooks.onResult?.(tx, {
        delivery: { id: deliveryId, triggerId: delivery.triggerId },
        runId: context.run.id,
        result: parsed.data,
      })
    })
  } catch (error) {
    if (error instanceof ResultAlreadySubmitted) throw new Error('This delivery already has a result.')
    throw error
  }
  return result(EVENT_RESULT_SUBMIT_TOOL_ID, `deliveryId=${deliveryId}`,
    `Result recorded for delivery ${deliveryId} of ${run.entry.name}. Nothing more is needed for it.`)
}

/** Dispatched by id, beside the other table-dispatched tools. */
export const INTERNAL_EVENT_TOOL_RUNNERS: Readonly<Record<string, typeof runEventResultSubmitTool>> = {
  [EVENT_RESULT_SUBMIT_TOOL_ID]: runEventResultSubmitTool,
}
