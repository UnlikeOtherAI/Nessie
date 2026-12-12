import { Prisma, type PrismaClient } from '@prisma/client'
import {
  OUTREACH_BODY_LIMITS,
  OUTREACH_CHANNELS,
  outreachMalformedTokens,
  type OutreachAudienceDefinition,
  type OutreachBatchListQuery,
  type OutreachBatchPage,
  type OutreachBatchUpdate,
  type OutreachChannel,
  type OutreachPurpose,
} from '@nessie/schemas'

import { resetOutreachAudience } from './audience.js'
import { outreachBatchDoorwayWhere } from './doorways.js'
import { OutreachError, type OutreachDb, type OutreachScope, type OutreachTeamScope } from './errors.js'
import { lockOutreachBatch, outreachBatchInclude, type OutreachBatchRow } from './rows.js'
import { finishOutreachBatchIfSettled } from './settle.js'
import { readOutreachSettings } from './settings.js'
import { outreachBatchSummary } from './view.js'

/**
 * Making, editing, cancelling and listing batches (docs/standards/outreach.md
 * → "Lifecycle"). A batch is a draft a person writes, or proposed by an agent;
 * either way nothing goes out until a person's Send admits it
 * (`admitOutreachBatch`).
 */

export type OutreachBatchInput = {
  name: string
  endpointId: string
  purpose: OutreachPurpose
  templateId?: string | null
  subject?: string | null
  body?: string
  sourceLanguage?: string
  translate?: boolean
  audience: OutreachAudienceDefinition
  fields?: Record<string, string>
  scheduledFor?: Date | null
}

export type OutreachBatchOrigin =
  | { status: 'draft' }
  | { status: 'proposed'; proposedByAgentId: string; proposedInRunId: string | null }

const isChannel = (provider: string): provider is OutreachChannel =>
  (OUTREACH_CHANNELS as readonly string[]).includes(provider)

/**
 * The channel a batch goes out from: an active Clients endpoint of the team that sends SMS, email or WhatsApp.
 * A WhatsApp batch goes out from a template sender; a number connected through Meta's Cloud API
 * (`whatsAppConnection`) answers one customer at a time and is never a batch sender.
 */
export const requireOutreachEndpoint = async (db: OutreachDb, scope: OutreachTeamScope, endpointId: string) => {
  const endpoint = await db.commsEndpoint.findFirst({ where: { id: endpointId, organizationId: scope.organizationId,
    teamId: scope.teamId }, select: { id: true, provider: true, status: true,
    whatsAppConnection: { select: { endpointId: true } } } })
  if (!endpoint) throw new OutreachError('OUTREACH_SENDER_UNAVAILABLE', 'Choose a channel of this team')
  if (!isChannel(endpoint.provider) || endpoint.whatsAppConnection) {
    throw new OutreachError('OUTREACH_CHANNEL_UNSUPPORTED', 'Batches go out by SMS, email or a WhatsApp template sender')
  }
  if (endpoint.status !== 'active') {
    throw new OutreachError('OUTREACH_SENDER_UNAVAILABLE', 'This channel is not sending')
  }
  return { id: endpoint.id, provider: endpoint.provider, status: endpoint.status }
}

type Wording = Pick<OutreachBatchInput, 'body' | 'scheduledFor' | 'subject' | 'templateId'>

/** The wording rules every write checks, whoever writes: lengths, well-formed fields, a WhatsApp template. */
const checkWording = async (
  db: OutreachDb, scope: OutreachTeamScope, channel: OutreachChannel, input: Wording, now: Date,
): Promise<{ defaultLanguage: string | null }> => {
  if (input.scheduledFor && input.scheduledFor <= now) {
    throw new OutreachError('OUTREACH_SCHEDULE_IN_PAST', 'Choose a time that has not passed')
  }
  if (channel === 'whatsapp' && !input.templateId) {
    throw new OutreachError('OUTREACH_TEMPLATE_REQUIRED', 'A WhatsApp batch is sent as an approved template')
  }
  if (input.templateId) {
    const template = await db.messageTemplate.findFirst({ where: { id: input.templateId,
      organizationId: scope.organizationId, teamId: scope.teamId, archivedAt: null },
    select: { defaultLanguage: true } })
    if (!template) throw new OutreachError('OUTREACH_TEMPLATE_NOT_FOUND', 'Template not found')
    return { defaultLanguage: template.defaultLanguage }
  }
  const body = input.body ?? ''
  if (!body.trim()) throw new OutreachError('VALIDATION_ERROR', 'Write the message')
  if (body.length > OUTREACH_BODY_LIMITS[channel]) {
    throw new OutreachError('OUTREACH_BODY_TOO_LONG', 'The message is too long for this channel',
      { max: OUTREACH_BODY_LIMITS[channel] })
  }
  const malformed = [...outreachMalformedTokens(body), ...outreachMalformedTokens(input.subject ?? '')]
  if (malformed.length > 0) {
    throw new OutreachError('OUTREACH_MERGE_FIELD_INVALID', 'A field is not written as {{field_name}}', { malformed })
  }
  if (channel === 'email' && !input.subject?.trim()) throw new OutreachError('VALIDATION_ERROR', 'Write a subject')
  return { defaultLanguage: null }
}

const audienceSize = (audience: OutreachAudienceDefinition): number | null =>
  audience.kind === 'records' ? audience.refs.length : audience.kind === 'addresses' ? audience.items.length : null

const checkAudience = async (db: OutreachDb, scope: OutreachTeamScope, audience: OutreachAudienceDefinition) => {
  if (audience.kind === 'list') {
    const list = await db.commsContactList.findFirst({ where: { id: audience.listId,
      organizationId: scope.organizationId, teamId: scope.teamId }, select: { id: true } })
    if (!list) throw new OutreachError('VALIDATION_ERROR', 'List not found')
  }
  const size = audienceSize(audience)
  const { maxRecipientsPerBatch } = await readOutreachSettings(db, scope)
  if (size !== null && size > maxRecipientsPerBatch) {
    throw new OutreachError('OUTREACH_AUDIENCE_TOO_LARGE', 'Too many people for one batch',
      { max: maxRecipientsPerBatch })
  }
}

/**
 * A new batch. A person's is a draft; an agent's is proposed, waiting for the
 * one card a person presses. Its audience is worked out separately, as a person
 * (`beginOutreachAudience`). An agent's run with nobody live in it proposes
 * with no person (`userId: null`): the definition is stored and the approver's
 * press reads it.
 */
export const createOutreachBatch = async (
  prisma: PrismaClient,
  scope: OutreachTeamScope & { userId: string | null },
  input: OutreachBatchInput,
  origin: OutreachBatchOrigin,
  now: Date = new Date(),
): Promise<OutreachBatchRow> => {
  const endpoint = await requireOutreachEndpoint(prisma, scope, input.endpointId)
  const { defaultLanguage } = await checkWording(prisma, scope, endpoint.provider, input, now)
  await checkAudience(prisma, scope, input.audience)
  return prisma.outreachBatch.create({
    data: {
      audience: input.audience as unknown as Prisma.InputJsonValue,
      body: input.templateId ? '' : input.body ?? '',
      channel: endpoint.provider,
      createdByUserId: scope.userId,
      endpointId: endpoint.id,
      fields: input.fields ?? {},
      name: input.name.trim(),
      organizationId: scope.organizationId,
      purpose: input.purpose,
      scheduledFor: input.scheduledFor ?? null,
      sourceLanguage: input.sourceLanguage ?? defaultLanguage ?? 'en',
      subject: input.templateId || endpoint.provider !== 'email' ? null : input.subject?.trim() ?? null,
      teamId: scope.teamId,
      templateId: input.templateId ?? null,
      // Each WhatsApp language is its own approved template; nothing is translated at send.
      translate: endpoint.provider === 'whatsapp' ? false : input.translate ?? false,
      ...(origin.status === 'proposed'
        ? { proposedByAgentId: origin.proposedByAgentId, proposedInRunId: origin.proposedInRunId, status: 'proposed' }
        : { status: 'draft' }),
    },
    include: outreachBatchInclude,
  })
}

/**
 * A draft's fields. Any change but its name drops the audience and the
 * renderings: what a person reviews next is the batch as it now stands.
 */
export const updateOutreachBatch = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  id: string,
  patch: OutreachBatchUpdate,
  now: Date = new Date(),
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, id)
  if (batch.status !== 'draft') throw new OutreachError('OUTREACH_NOT_EDITABLE', 'Only a draft can be changed')
  if (batch.revision !== patch.expectedRevision) {
    throw new OutreachError('OUTREACH_REVISION_CONFLICT', 'The batch changed; reload it', { revision: batch.revision })
  }
  const { name, scheduledFor } = patch
  const rest = { audience: patch.audience, body: patch.body, fields: patch.fields, purpose: patch.purpose,
    sourceLanguage: patch.sourceLanguage, subject: patch.subject, templateId: patch.templateId,
    translate: patch.translate }
  const next: Wording = {
    body: rest.body ?? batch.body,
    scheduledFor: scheduledFor === undefined ? batch.scheduledFor : scheduledFor ? new Date(scheduledFor) : null,
    subject: rest.subject === undefined ? batch.subject : rest.subject,
    templateId: rest.templateId === undefined ? batch.templateId : rest.templateId,
  }
  await checkWording(tx, scope, batch.channel as OutreachChannel, next, now)
  if (rest.audience) await checkAudience(tx, scope, rest.audience)
  const reworded = Object.values(rest).some((value) => value !== undefined)
  if (reworded) {
    await resetOutreachAudience(tx, batch.id)
    await tx.outreachRendering.deleteMany({ where: { batchId: batch.id } })
  }
  await tx.outreachBatch.update({ where: { id: batch.id }, data: {
    ...(name ? { name: name.trim() } : {}),
    ...(scheduledFor !== undefined ? { scheduledFor: next.scheduledFor ?? null } : {}),
    ...(reworded ? {
      audience: (rest.audience ?? batch.audience) as Prisma.InputJsonValue,
      body: next.templateId ? '' : next.body ?? '',
      estimate: Prisma.DbNull,
      fields: rest.fields ?? (batch.fields as Prisma.InputJsonValue),
      purpose: rest.purpose ?? batch.purpose,
      revision: { increment: 1 },
      sourceLanguage: rest.sourceLanguage ?? batch.sourceLanguage,
      subject: next.templateId || batch.channel !== 'email' ? null : next.subject?.trim() ?? null,
      templateId: next.templateId ?? null,
      translate: batch.channel === 'whatsapp' ? false : rest.translate ?? batch.translate,
    } : {}),
  } })
  return lockOutreachBatch(tx, scope, id)
})

/** Pending rows of a batch that will never be sent, settled as skipped so the report counts them. */
export const skipPendingOutreachRecipients = async (tx: Prisma.TransactionClient, batchId: string): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    WITH skipped AS (
      UPDATE outreach_recipients SET state = 'skipped', skip_reason = 'cancelled'
       WHERE batch_id = ${batchId}::uuid AND state = 'pending'
      RETURNING id
    )
    UPDATE outreach_batches SET skipped_count = skipped_count + (SELECT count(*) FROM skipped)::int, updated_at = now()
     WHERE id = ${batchId}::uuid AND EXISTS (SELECT 1 FROM skipped)
  `)
}

const PRE_SEND: readonly string[] = ['draft', 'proposed', 'approved']

/**
 * Cancel. Before sending it simply stops; while sending, claims stop at once,
 * rows already handed to a worker finish and settle, and the batch is
 * cancelled with its counts when the last of them has. Nothing a provider
 * already took is recalled.
 */
export const cancelOutreachBatch = async (
  prisma: PrismaClient, scope: OutreachScope, id: string, now: Date = new Date(),
): Promise<OutreachBatchRow> => {
  await prisma.$transaction(async (tx) => {
    const batch = await lockOutreachBatch(tx, scope, id)
    if (PRE_SEND.includes(batch.status)) {
      await skipPendingOutreachRecipients(tx, batch.id)
      await tx.outreachBatch.update({ where: { id: batch.id },
        data: { cancelRequestedAt: now, completedAt: now, status: 'cancelled' } })
      return
    }
    if (batch.status !== 'sending' && batch.status !== 'paused') {
      throw new OutreachError('OUTREACH_NOT_CANCELLABLE', 'This batch has finished')
    }
    if (!batch.cancelRequestedAt) {
      await tx.outreachBatch.update({ where: { id: batch.id }, data: { cancelRequestedAt: now } })
    }
  })
  await finishOutreachBatchIfSettled(prisma, id, now)
  return prisma.$transaction((tx) => lockOutreachBatch(tx, scope, id))
}

/** The card was cancelled or expired without a Send: the proposal is over. */
export const rejectOutreachBatch = async (
  prisma: PrismaClient, scope: OutreachTeamScope, id: string, now: Date = new Date(),
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, id)
  if (batch.status !== 'proposed') throw new OutreachError('OUTREACH_NOT_CANCELLABLE', 'This batch is not waiting')
  await skipPendingOutreachRecipients(tx, batch.id)
  await tx.outreachBatch.update({ where: { id: batch.id }, data: { completedAt: now, status: 'rejected' } })
  return lockOutreachBatch(tx, scope, id)
})

/**
 * The team's batches, newest first, a page at a time. `readable` narrows them
 * for a reader who sees less than the team: an agent's
 * (`outreachAgentBatchWhere`).
 */
export const listOutreachBatches = async (
  db: OutreachDb, scope: OutreachTeamScope, query: OutreachBatchListQuery,
  readable: Prisma.OutreachBatchWhereInput = {},
): Promise<OutreachBatchPage> => {
  const rows = await db.outreachBatch.findMany({
    where: { AND: [{ organizationId: scope.organizationId, teamId: scope.teamId,
      ...(query.status ? { status: query.status } : {}), ...outreachBatchDoorwayWhere(query) }, readable] },
    include: { endpoint: outreachBatchInclude.endpoint },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, query.limit)
  return {
    meta: { hasMore: rows.length > query.limit, nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      prevCursor: null },
    rows: page.map((row) => outreachBatchSummary(row)),
  }
}
