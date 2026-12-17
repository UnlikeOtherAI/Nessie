import { z } from 'zod'
import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import type { ConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'

export const specialistSourceIds = z.array(z.string().uuid()).max(20).optional()
  .transform(ids => [...new Set(ids)].sort())

export const writerQuestionScope = (itemId: string) => ({ scopeType: 'ticket_writer_question', scopeId: itemId })

export function outgoingTicketLineage(projectId: string, sources: ConsumedSourceSink | undefined,
  delegationIds: string[] = [], answerItemId?: string) {
  if (!sources) throw new Error('Ticket writer source tracking is unavailable.')
  const basis = sources.list().filter(source => !answerItemId || source.scopeType !== 'ticket_writer_question'
    || source.scopeId !== answerItemId)
  const lineage = { basis, privateSources: sources.privateConversationSources(), delegationIds }
  if (!isTicketAudienceLineage(lineage, projectId)) {
    throw new Error('The current sources cannot be shared with the ticket writer.')
  }
  return lineage
}
