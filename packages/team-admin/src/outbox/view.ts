import { OutboxChannelSchema } from '@nessie/schemas'
import {
  DEFAULT_SALES_STAGES, SalesStageListSchema,
  OutboxEvidenceSchema,
  OutboxFailureSchema,
  OutboxFindingSchema,
  OutboxItemStatusSchema,
  OutboxItemSchema,
  type OutboxItem,
} from '@nessie/schemas'
import { z } from 'zod'

import { outboxTrackingDisabledBy } from './pixel-origin.js'
import type { OutboxItemRow } from './rows.js'

/**
 * An item as its reader is shown it (docs/standards/clients-outbox.md). The
 * people on it are named by the people directory at read time and never
 * stored; a name the directory cannot give is null.
 */

export type OutboxPersonNames = ReadonlyMap<string, string | null>
/** The audience of each sending channel, by endpoint id; a channel without one is absent. */
export type OutboxSenderAudiences = ReadonlyMap<string, 'personal' | 'team'>

const Findings = z.array(OutboxFindingSchema)
const Evidence = z.array(OutboxEvidenceSchema)

/** The people an item names, for one directory read per page. */
export const outboxItemPeople = (rows: readonly OutboxItemRow[]): string[] => [...new Set(rows.flatMap((row) =>
  [row.sentBackByUserId, row.scheduledByUserId, row.sentByUserId, row.skippedByUserId]
    .filter((id): id is string => Boolean(id))))]

const iso = (at: Date): string => at.toISOString()

const mark = (at: Date | null, by: string | null, names: OutboxPersonNames) =>
  at ? { at: iso(at), by: by ? names.get(by) ?? null : null } : undefined

/** The account it leaves from: an address, or a number with the name the team gave it. */
export const outboxFrom = (endpoint: OutboxItemRow['endpoint']): string =>
  endpoint.provider === 'email' || endpoint.label.trim() === '' || endpoint.label === endpoint.address
    ? endpoint.address : `${endpoint.address} · ${endpoint.label}`

/**
 * `sendable` holds the channels the reader may send from, `answerable` the
 * items they may change (`outboxAnswerableItems`); an item in neither is
 * theirs to read only.
 */
export const outboxItemView = (
  row: OutboxItemRow,
  input: { names: OutboxPersonNames; sendable: ReadonlySet<string>; answerable: ReadonlySet<string>
    audiences?: OutboxSenderAudiences; seen?: ReadonlySet<string> },
): OutboxItem => {
  const fromAudience = input.audiences?.get(row.emailSenderEndpointId ?? row.endpointId)
  const channel = OutboxChannelSchema.parse(row.channel)
  const trackingDisabledBy = outboxTrackingDisabledBy(row.endpoint.team.outboxTrackingEnabled)
  const sentBack = mark(row.sentBackAt, row.sentBackByUserId, input.names)
  const relationship = row.salesRelationship
  const stage = relationship && SalesStageListSchema.parse(relationship.team.salesStages ?? DEFAULT_SALES_STAGES)
    .find(candidate => candidate.key === relationship.stage)
  const failure = OutboxFailureSchema.safeParse(row.failureCode)
  return {
    id: row.id,
    requestId: row.requestId,
    requestTitle: row.request?.title ?? null,
    endpointId: row.emailSenderEndpointId ?? row.endpointId,
    channel,
    status: OutboxItemStatusSchema.parse(row.status),
    revision: row.revision,
    contentVersion: row.contentVersion,
    ...(input.seen !== undefined ? { seen: input.seen.has(row.id) } : {}),
    ...(stage ? { lifecycle: stage.key,
      lifecycleStage: { key: stage.key, label: stage.label, mark: stage.mark, color: stage.color } } : {}),
    recipient: {
      address: row.recipientAddress,
      ...(row.recipientBusiness ? { business: row.recipientBusiness } : {}),
      name: row.recipientName,
      ...(row.recipientRole ? { role: row.recipientRole } : {}),
      seed: row.recipientAddress.trim().toLowerCase(),
    },
    agent: row.request?.agent ?? null,
    from: row.emailSenderAddress ?? outboxFrom(row.endpoint),
    ...(fromAudience ? { fromAudience } : {}),
    preparedAt: iso(row.createdAt),
    reason: row.reason,
    findings: Findings.safeParse(row.findings).data ?? [],
    evidence: Evidence.safeParse(row.evidence).data ?? [],
    message: { body: row.body, ...(channel === 'email' ? {
      subject: row.subject ?? '',
      trackOpens: row.trackOpens,
      ...(row.emailTo != null ? { to: row.emailTo } : {}),
      ...(row.emailCc != null ? { cc: row.emailCc } : {}),
      ...(row.emailSenderEndpointId ? { senderEndpointId: row.emailSenderEndpointId } : {}),
    } : {}) },
    ...(channel === 'email' ? {
      trackingAllowed: !trackingDisabledBy,
      trackingDisabledBy,
      pixelIssued: Boolean(row.pixelToken),
      ...(row.firstOpenedAt ? { firstOpenedAt: iso(row.firstOpenedAt) } : {}),
    } : {}),
    ...(channel === 'email' || channel === 'apple_business' ? {
      deliveryReport: OutboxItemSchema.shape.deliveryReport.parse(row.deliveryReport ?? undefined),
    } : {}),
    agentMessage: row.agentBody === null ? null : { ...(channel === 'email' ? { subject: row.agentSubject ?? '' } : {}), body: row.agentBody },
    ...(row.suggestedSendAt ? { suggestedSendAt: iso(row.suggestedSendAt) } : {}),
    rewritten: row.rewrittenAt !== null,
    ...(sentBack && row.sentBackNote ? { sentBack: { ...sentBack, note: row.sentBackNote } } : {}),
    ...(row.status === 'scheduled' ? { scheduled: mark(row.scheduledFor, row.scheduledByUserId, input.names) } : {}),
    ...((row.status === 'sent' || row.status === 'sending') && row.sentAt
      ? { sent: { ...mark(row.sentAt, row.sentByUserId, input.names)!, conversationId: row.conversationId,
        messageId: row.messageId } } : {}),
    ...(row.status === 'skipped' ? { skipped: mark(row.skippedAt, row.skippedByUserId, input.names) } : {}),
    ...(failure.success && row.failedAt ? { failure: { at: iso(row.failedAt), code: failure.data } } : {}),
    canSend: input.answerable.has(row.id) && input.sendable.has(row.emailSenderEndpointId ?? row.endpointId),
    canChange: input.answerable.has(row.id),
  }
}
