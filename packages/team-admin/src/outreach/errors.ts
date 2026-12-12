import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, OutreachErrorCode } from '@nessie/schemas'

/**
 * A refusal an outreach function names (docs/standards/outreach.md). The
 * functions throw it and their callers — a route, an approval effect, an agent
 * tool — answer its code, so no rule is restated between them.
 */
export type OutreachRefusalCode = OutreachErrorCode | 'VALIDATION_ERROR'

/** Never 401: the admin's client reads that as an expired session and repeats the request. */
const STATUS: Record<OutreachRefusalCode, number> = {
  OUTREACH_AUDIENCE_NOT_READY: 409,
  OUTREACH_AUDIENCE_TOO_LARGE: 409,
  OUTREACH_BATCH_NOT_FOUND: 404,
  OUTREACH_BODY_TOO_LONG: 400,
  OUTREACH_CHANNEL_UNSUPPORTED: 409,
  OUTREACH_MERGE_FIELD_INVALID: 400,
  OUTREACH_NOBODY_TO_SEND_TO: 409,
  OUTREACH_NOT_AUTHORIZED: 403,
  OUTREACH_NOT_CANCELLABLE: 409,
  OUTREACH_NOT_EDITABLE: 409,
  OUTREACH_NOT_RESUMABLE: 409,
  OUTREACH_NOT_SENDABLE: 409,
  OUTREACH_RENDERING_STALE: 409,
  OUTREACH_REVISION_CONFLICT: 409,
  OUTREACH_SCHEDULE_IN_PAST: 400,
  OUTREACH_SENDER_UNAVAILABLE: 409,
  OUTREACH_TEMPLATE_NAME_TAKEN: 409,
  OUTREACH_TEMPLATE_NOT_FOUND: 404,
  OUTREACH_TEMPLATE_REQUIRED: 400,
  OUTREACH_TRANSLATION_FIELDS_CHANGED: 502,
  OUTREACH_TRANSLATION_UNAVAILABLE: 409,
  OUTREACH_VARIANT_NOT_FOUND: 404,
  OUTREACH_VARIANT_NOT_SUBMITTABLE: 409,
  OUTREACH_WHATSAPP_SUBMIT_FAILED: 502,
  OUTREACH_WHATSAPP_UNAVAILABLE: 503,
  VALIDATION_ERROR: 400,
}

export class OutreachError extends Error {
  override readonly name = 'OutreachError'
  readonly status: number

  constructor(
    readonly code: OutreachRefusalCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.status = STATUS[code]
  }
}

export const outreachBatchNotFound = (): OutreachError =>
  new OutreachError('OUTREACH_BATCH_NOT_FOUND', 'Batch not found')

/** The team an outreach function acts in, and the person acting. */
export type OutreachScope = {
  organizationId: string
  teamId: string
  userId: string
  actorContext?: AuthorizedActionContext
}

/** The team alone: a batch, its report and its recipients are the whole team's to read. */
export type OutreachTeamScope = Pick<OutreachScope, 'organizationId' | 'teamId'>

export type OutreachDb = PrismaClient | Prisma.TransactionClient
