import { enqueueQueueJob } from '@nessie/db'
import {
  CLIENTS_SERVICE_RESULT_TOOL_ID, COMMS_AGENT_WAKE_TOPIC, CommsServiceResultSchema, type CommsServiceResult,
} from '@nessie/schemas'
import {
  appendCommsConversationNote, commsServiceHandoverReason, lockCommsConversation,
  settleCommsServiceRequestInTransaction,
} from '@nessie/team-admin'

import { CLIENTS_SERVICE_ENDED, CLIENTS_SERVICE_NOT_A_SERVICE_RUN, clientsServiceRequestIdOf }
  from '../execute/clients-service-setup.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { result } from './ticket-context.js'

/**
 * `clients_service_result { outcome, summary, reference? }`
 * (docs/standards/clients-services.md → "Result, reply"): the one result of
 * the request this run carries out. Which request is the run's, never the
 * model's: it comes from the actor context the start job stamped. Inside one
 * transaction, under the conversation's locks, the request is settled by a
 * conditional update that only a running request passes — so a result is
 * written once — and then:
 *
 * - `done` / `not_possible`: an internal note on the conversation, authored by
 *   the agent, and one `comms.agent.wake` carrying the request, keyed by it,
 *   so the customer hears the result from a fresh customer wake;
 * - `needs_person`: the conversation is handed over instead.
 *
 * A request whose service was edited or paused since the customer asked ends
 * `failed` and is handed over; the run's result is not used.
 */

const OUTCOME_WORDS: Readonly<Record<CommsServiceResult['outcome'], string>> = {
  done: 'done', not_possible: 'not possible', needs_person: 'needs a person',
}

const issuesOf = (error: { issues: Array<{ path: Array<string | number>; message: string }> }): string =>
  error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') : 'result'}: ${issue.message}`).join('; ')

/** The internal note's words: the service, the message it answers, and the run's typed result. */
export const clientsServiceResultNote = (input: {
  serviceName: string; inboundMessageId: string; result: CommsServiceResult
}): string => [
  `Result of the service "${input.serviceName}" for customer message ${input.inboundMessageId}: `
    + `${OUTCOME_WORDS[input.result.outcome]}.`,
  input.result.summary,
  ...(input.result.reference ? [`Reference: ${input.result.reference}`] : []),
].join('\n')

export const runClientsServiceResultTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const requestId = clientsServiceRequestIdOf(context.actorContext)
  if (!requestId) throw new Error(CLIENTS_SERVICE_NOT_A_SERVICE_RUN)
  const parsed = CommsServiceResultSchema.safeParse(input)
  if (!parsed.success) throw new Error(`The result does not have the shape this tool takes — ${issuesOf(parsed.error)}.`)
  const reported = parsed.data
  const actor = { actorType: 'agent' as const, actorId: context.agentId }
  const outcome = await context.prisma.$transaction(async (tx) => {
    const pending = await tx.commsServiceRequest.findFirst({ where: { id: requestId, runId: context.run.id },
      select: { conversationId: true } })
    if (!pending) return 'ended' as const
    await lockCommsConversation(tx, pending.conversationId)
    const current = await tx.commsServiceRequest.findFirst({ where: { id: requestId, runId: context.run.id,
      status: 'running' }, include: { service: { select: { name: true, revision: true, pausedAt: true } } } })
    if (!current) return 'ended' as const
    const name = current.service.name
    if (current.service.revision !== current.serviceRevision || current.service.pausedAt) {
      await settleCommsServiceRequestInTransaction(tx, { requestId, from: ['running'], status: 'failed',
        failureReason: 'revision', handoverReason: commsServiceHandoverReason(name, 'revision'), actor })
      return 'changed' as const
    }
    if (reported.outcome === 'needs_person') {
      await settleCommsServiceRequestInTransaction(tx, { requestId, from: ['running'], status: 'needs_person',
        result: reported, handoverReason: `${commsServiceHandoverReason(name, 'needs_person')}\n${reported.summary}`,
        actor })
      return 'handed_over' as const
    }
    if (!await settleCommsServiceRequestInTransaction(tx, { requestId, from: ['running'], status: reported.outcome,
      result: reported, actor })) return 'ended' as const
    const note = await appendCommsConversationNote(tx, { conversationId: current.conversationId,
      authorAgentId: context.agentId,
      body: clientsServiceResultNote({ serviceName: name, inboundMessageId: current.inboundMessageId,
        result: reported }) })
    await tx.commsServiceRequest.update({ where: { id: requestId }, data: { resultNoteId: note.id } })
    await enqueueQueueJob(tx, { topic: COMMS_AGENT_WAKE_TOPIC,
      payload: { conversationId: current.conversationId, serviceRequestId: requestId },
      idempotencyKey: `clients-service-result:${requestId}` })
    return 'reported' as const
  })
  switch (outcome) {
    case 'ended': throw new Error(CLIENTS_SERVICE_ENDED)
    case 'changed': throw new Error('The service was changed or paused after the customer asked, so this result was '
      + 'not used and a person takes the conversation over. Stop now.')
    case 'handed_over': return result(CLIENTS_SERVICE_RESULT_TOOL_ID, `requestId=${requestId}`,
      'A person takes this customer over. Nothing more is needed: end now without writing anything else.')
    case 'reported': return result(CLIENTS_SERVICE_RESULT_TOOL_ID, `requestId=${requestId}`,
      'Result recorded. The customer is told in a fresh reply. End now without writing anything else.')
  }
}

/** Dispatched by id, beside the other table-dispatched tools. */
export const CLIENTS_SERVICE_TOOL_RUNNERS: Readonly<Record<string, typeof runClientsServiceResultTool>> = {
  [CLIENTS_SERVICE_RESULT_TOOL_ID]: runClientsServiceResultTool,
}
