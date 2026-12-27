import { z } from 'zod'

/**
 * Ticket work in an agent DM's project conversation
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2): one live
 * ticket card per piece of work. Only questions get new replies. Older
 * status replies remain readable.
 */

const uuid = z.string().uuid()

/**
 * What a piece of news says happened: the agent asked the people on the
 * ticket something; the work was parked for a reason only a person can clear
 * (`stuck`: a goal blocked at done, an uncertain research effect); or the work
 * ended — finished, cancelled, or finished because its pull request merged.
 * Nothing ends as `failed`, so there is no such news.
 */
export const TicketWorkNewsEventSchema = z.enum(['question', 'stuck', 'finished', 'cancelled', 'merged'])
export type TicketWorkNewsEvent = z.infer<typeof TicketWorkNewsEventSchema>

/**
 * `ticket-work.news` queue job, enqueued in the transaction that settled the
 * state it reports, with idempotency key `ticket-work-news:<workId>:<key>`.
 * `key` names the occurrence: `end` for the one end a record has,
 * `question:<epoch ms>` for each question (the comment's own time) and
 * `stuck:<epoch ms>` for each parking, so two questions are two pieces of news
 * and a retry of either is none. The reply's id is derived from the work
 * and the key, never from the conversation, so news is posted once even when
 * the conversation moved between a retry and the next.
 */
export const TICKET_WORK_NEWS_TOPIC = 'ticket-work.news'

export const TicketWorkNewsJobPayloadSchema = z.object({
  organizationId: uuid,
  workId: uuid,
  event: TicketWorkNewsEventSchema,
  key: z.string().min(1).max(64),
}).strict()
export type TicketWorkNewsJobPayload = z.infer<typeof TicketWorkNewsJobPayloadSchema>

/** `Message.metadata.ticketWorkNews`: a reply under a ticket work card, pointing at its work. */
export const TICKET_WORK_NEWS_METADATA_KEY = 'ticketWorkNews'

export const TicketWorkNewsSchema = z.object({
  schemaVersion: z.literal(1),
  workId: uuid,
  taskId: uuid,
  event: TicketWorkNewsEventSchema,
}).strict()
export type TicketWorkNews = z.infer<typeof TicketWorkNewsSchema>

/**
 * `Message.metadata.ticketWorkSteerWorkId`, beside `ticketWorkSteer`: the work
 * record a steer forwarded from a conversation was meant for. Its dispatch
 * wakes nothing when that record is no longer the thread's live one, so an
 * answer for finished work never wakes a later restart of the ticket. A post
 * written directly in the work thread names no record and follows the live one.
 */
export const TICKET_WORK_STEER_WORK_ID_METADATA_KEY = 'ticketWorkSteerWorkId'

/** The record a steer names, or null when it names none. */
export const readTicketWorkSteerWorkId = (metadata: unknown): string | null => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const parsed = uuid.safeParse((metadata as Record<string, unknown>)[TICKET_WORK_STEER_WORK_ID_METADATA_KEY])
  return parsed.success ? parsed.data : null
}
