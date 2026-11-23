import { z } from 'zod'

import { TaskIdSchema } from '@nessie/executor-protocol/ids'

// What a conversation record says of the thread it is. Kept apart from
// `ticket-work-view.ts` and `document-triggers.ts` so the conversation record,
// which the admin's start-up script parses, carries these two references and
// not the ticket-work and document-trigger schemas behind them.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/**
 * A conversation that is a ticket's work thread, named on the conversation
 * record from the thread's own metadata, so the conversation list can fold
 * ticket threads under their agent instead of flooding it.
 */
export const TicketWorkThreadRefSchema = z.object({ taskId: TaskIdSchema })
export type TicketWorkThreadRef = z.infer<typeof TicketWorkThreadRefSchema>

/**
 * A conversation that is a document's review thread, named on the
 * conversation record from the thread's own metadata, so the conversation
 * list folds review threads under Documents as it folds work threads under
 * Tickets. The page's id only: the thread's own title already says as much
 * of the page as its channel may hear.
 */
export const DocumentReviewThreadRefSchema = z.object({ pageId: z.string().uuid() })
export type DocumentReviewThreadRef = z.infer<typeof DocumentReviewThreadRefSchema>
