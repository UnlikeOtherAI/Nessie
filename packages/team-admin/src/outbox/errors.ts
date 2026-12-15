import type { Prisma, PrismaClient } from '@prisma/client'
import type { OutboxErrorCode } from '@nessie/schemas'

/**
 * A refusal an Outbox function names (docs/standards/clients-outbox.md). The
 * functions throw it and their callers — a route, the worker's job, an agent
 * tool — answer its code, so no rule is restated between them.
 */

/** Never 401: the admin's client reads that as an expired session and repeats the request. */
const STATUS: Record<OutboxErrorCode, number> = {
  OUTBOX_BODY_REQUIRED: 400,
  OUTBOX_BODY_TOO_LONG: 400,
  OUTBOX_CHANNEL_UNSUPPORTED: 409,
  OUTBOX_ITEM_NOT_FOUND: 404,
  OUTBOX_NOT_ANSWERABLE: 409,
  OUTBOX_NOT_AUTHORIZED: 403,
  OUTBOX_RECIPIENTS_INVALID: 400,
  OUTBOX_REQUEST_FULL: 409,
  OUTBOX_REQUEST_NOT_FOUND: 404,
  OUTBOX_REVISION_CONFLICT: 409,
  OUTBOX_SCHEDULE_IN_PAST: 400,
  OUTBOX_SCHEDULE_TOO_FAR: 400,
  OUTBOX_SEND_FAILED: 409,
  OUTBOX_SENDER_UNAVAILABLE: 403,
  OUTBOX_SUBJECT_REQUIRED: 400,
}

export class OutboxError extends Error {
  override readonly name = 'OutboxError'
  readonly status: number

  constructor(readonly code: OutboxErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message)
    this.status = STATUS[code]
  }
}

export const outboxItemNotFound = (): OutboxError => new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Message not found')

/** The team an Outbox read acts in. */
export type OutboxTeamScope = { organizationId: string; teamId: string }

/** The team an Outbox function acts in, and the person reading or answering. */
export type OutboxScope = OutboxTeamScope & { userId: string;
  privateSenders?: import('./private-email-senders.js').PrivateSenderAccess }

export type OutboxDb = PrismaClient | Prisma.TransactionClient
