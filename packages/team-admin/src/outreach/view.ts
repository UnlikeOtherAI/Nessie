import {
  emptyOutreachSkipped,
  OutreachEstimateSchema,
  OutreachPauseReasonSchema,
  type OutreachAudience,
  type OutreachBatch,
  type OutreachBatchStatus,
  type OutreachBatchSummary,
  type OutreachChannel,
  type OutreachPurpose,
  type OutreachRecipient,
  type OutreachRecipientState,
  type OutreachSkipReason,
} from '@nessie/schemas'
import type { OutreachRecipient as OutreachRecipientRow } from '@prisma/client'

import {
  outreachAudienceDefinition,
  outreachAudienceProgress,
  outreachBatchFields,
  type OutreachBatchRow,
} from './rows.js'

/** A batch as its team reads it: one shape for the admin, the API and the agent tools. */

const iso = (value: Date | null): string | null => value?.toISOString() ?? null

export type OutreachBatchSummaryRow = Omit<OutreachBatchRow, 'renderings'>

export const outreachBatchSummary = (row: OutreachBatchSummaryRow): OutreachBatchSummary => {
  const reason = OutreachPauseReasonSchema.safeParse(row.pauseReason)
  const settled = row.sentCount + row.failedCount + row.unknownCount + row.skippedCount
  return {
    cancelRequested: row.cancelRequestedAt !== null,
    channel: row.channel as OutreachChannel,
    completedAt: iso(row.completedAt),
    counts: {
      failed: row.failedCount,
      pending: Math.max(0, row.recipientCount - settled),
      recipients: row.recipientCount,
      replied: row.repliedCount,
      sent: row.sentCount,
      skipped: row.skippedCount,
      unknown: row.unknownCount,
    },
    createdAt: row.createdAt.toISOString(),
    // A channel that left the team is no longer this batch's to send through.
    endpoint: row.endpoint.teamId === row.teamId
      ? { address: row.endpoint.address, id: row.endpoint.id, label: row.endpoint.label } : null,
    id: row.id,
    name: row.name,
    paused: row.status === 'paused' && reason.success
      ? { reason: reason.data, until: iso(row.pausedUntil) } : null,
    proposedByAgentId: row.proposedByAgentId,
    purpose: row.purpose as OutreachPurpose,
    revision: row.revision,
    scheduledFor: iso(row.scheduledFor),
    sentAt: iso(row.sentAt),
    sourceLanguage: row.sourceLanguage,
    status: row.status as OutreachBatchStatus,
    templateId: row.templateId,
    translate: row.translate,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export const outreachAudienceView = (row: OutreachBatchSummaryRow): OutreachAudience => {
  const progress = outreachAudienceProgress(row)
  return {
    looked: progress?.looked ?? 0,
    recipients: row.recipientCount,
    skipped: progress?.skipped ?? emptyOutreachSkipped(),
    state: row.audienceState === 'ready' ? 'ready' : row.audienceState === 'resolving' ? 'resolving' : 'none',
    total: progress?.total ?? 0,
  }
}

export const outreachBatchView = (row: OutreachBatchRow): OutreachBatch => {
  const estimate = OutreachEstimateSchema.safeParse(row.estimate)
  return {
    ...outreachBatchSummary(row),
    approvalId: row.approvalId,
    audience: outreachAudienceDefinition(row),
    audienceProgress: outreachAudienceView(row),
    body: row.body,
    estimate: estimate.success ? estimate.data : null,
    fields: outreachBatchFields(row),
    renderings: row.renderings
      .map((rendering) => ({ body: rendering.body, current: rendering.translatedFromRevision === row.revision,
        language: rendering.language, subject: rendering.subject }))
      .sort((left, right) => left.language.localeCompare(right.language)),
    subject: row.subject,
  }
}

export const outreachRecipientView = (row: OutreachRecipientRow): OutreachRecipient => ({
  address: row.address,
  contactId: row.contactId,
  conversationId: row.conversationId,
  failure: row.failure,
  id: row.id,
  language: row.language,
  messageId: row.messageId,
  name: row.name,
  record: row.authorityId && row.providerRecordId
    ? { authorityId: row.authorityId, providerRecordId: row.providerRecordId } : null,
  sentAt: iso(row.sentAt),
  skipReason: row.skipReason as OutreachSkipReason | null,
  state: row.state as OutreachRecipientState,
})
