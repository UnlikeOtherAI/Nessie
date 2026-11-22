import type { TFunction } from 'i18next'
import {
  OUTREACH_CHANNELS,
  type CommsEndpoint,
  type OutreachBatchStatus,
  type OutreachBatchSummary,
  type OutreachChannel,
  type OutreachRecipientState,
} from '@nessie/schemas'

import type { PillTone } from '../../../primitives/Pill'
import { formatCount, formatHour, formatMoment } from '../newsletter/newsletter-format'

/**
 * What the Outreach pages work out from the contract's own types
 * (`@nessie/schemas` `outreach.ts`), kept pure so the pages, the fixture and
 * the tests read the same answer. Nothing here is fetched.
 */

export const OUTREACH_HOME_PATH = '/comms/outreach'

/**
 * A field as a person types it, for sentences that show one. It travels as a
 * value because a catalogue's own `{{…}}` is i18next's placeholder.
 */
export const FIELD_EXAMPLE = { field: '{{first_name}}' } as const

/**
 * The home's tabs, one `tab` param, and the Outreach section's rows in the
 * Clients menu: the batches, and the team's message templates.
 */
export const OUTREACH_HOME_TABS = ['batches', 'templates'] as const
export type OutreachHomeTab = (typeof OUTREACH_HOME_TABS)[number]

export const outreachHomePath = (tab: OutreachHomeTab): string =>
  tab === 'batches' ? OUTREACH_HOME_PATH : `${OUTREACH_HOME_PATH}?tab=${tab}`

/** One batch's page: its setup until it is sent, its delivery after. */
export const outreachBatchPath = (id: string): string => `${OUTREACH_HOME_PATH}/batches/${encodeURIComponent(id)}`

/** A list's "Message this list…" door: New batch, with that list chosen. */
export const outreachNewBatchForListPath = (listId: string): string =>
  `${OUTREACH_HOME_PATH}?new=1&list=${encodeURIComponent(listId)}`

export const STATUS_TONE: Record<OutreachBatchStatus, PillTone> = {
  approved: 'info', cancelled: 'muted', draft: 'muted', paused: 'warning', proposed: 'accent', rejected: 'muted',
  sending: 'accent', sent: 'success',
}

/** A batch's wording and audience can still change: nobody has pressed Send. */
export const isEditable = (status: OutreachBatchStatus): boolean => status === 'draft' || status === 'proposed'

/** Something has gone, or is going: the page is its delivery, not its setup. */
export const hasGone = (status: OutreachBatchStatus): boolean =>
  status === 'sending' || status === 'paused' || status === 'sent'

/** A batch that has not finished may still be stopped. */
export const isCancellable = (batch: Pick<OutreachBatchSummary, 'cancelRequested' | 'status'>): boolean =>
  !batch.cancelRequested && ['draft', 'proposed', 'approved', 'sending', 'paused'].includes(batch.status)

/** A Clients channel a batch can go out on: SMS, email or WhatsApp, connected, and the reader may send on it. */
export const outreachChannelOf = (endpoint: Pick<CommsEndpoint, 'provider'>): OutreachChannel | null =>
  OUTREACH_CHANNELS.find((channel) => channel === endpoint.provider) ?? null

/** A WhatsApp number connected through Meta answers one customer at a time; batches use a template sender. */
export const sendableEndpoints = (endpoints: readonly CommsEndpoint[]): CommsEndpoint[] =>
  endpoints.filter((endpoint) => outreachChannelOf(endpoint) !== null && endpoint.status === 'active'
    && endpoint.canReply && (endpoint.provider !== 'whatsapp' || endpoint.whatsAppTemplateSender !== false))

/** Newest first: by when it went, is due, or was last touched. */
export const batchMoment = (batch: Pick<OutreachBatchSummary, 'scheduledFor' | 'sentAt' | 'updatedAt'>): string =>
  batch.sentAt ?? batch.scheduledFor ?? batch.updatedAt

/** The status word and its moment in one phrase: "Sent 1 Oct 2026, 09:30", "Sends …", "Sent to 12 of 40". */
export const statusSentence = (batch: OutreachBatchSummary, t: TFunction<'commsOutreach'>, locale: string): string => {
  switch (batch.status) {
    case 'draft': return t('status.editedOn', { when: formatMoment(batch.updatedAt, locale) })
    case 'proposed': return t('status.proposedSentence')
    case 'approved': return t('status.scheduledFor', { when: formatMoment(batch.scheduledFor ?? batch.updatedAt, locale) })
    case 'sending':
      return t('status.sentSoFar', { sent: formatCount(batch.counts.sent, locale),
        total: formatCount(batch.counts.recipients, locale) })
    case 'paused':
      return batch.paused?.until
        ? t('status.pausedUntil', { when: formatHour(batch.paused.until, locale) }) : t('status.pausedSentence')
    case 'sent': return t('status.sentOn', { when: formatMoment(batch.sentAt ?? batch.updatedAt, locale) })
    case 'cancelled': return t('status.cancelledSentence')
    case 'rejected': return t('status.rejectedSentence')
  }
}

/** The recipients strip: everything, or one state; `sending` rows read as waiting. */
export const RECIPIENT_FILTERS = ['all', 'sent', 'pending', 'failed', 'unknown', 'skipped'] as const
export type RecipientFilter = (typeof RECIPIENT_FILTERS)[number]

export const recipientFilterState = (filter: RecipientFilter): OutreachRecipientState | null =>
  filter === 'all' ? null : filter

export const RECIPIENT_TONE: Record<OutreachRecipientState, PillTone> = {
  failed: 'danger', pending: 'outline', sending: 'outline', sent: 'success', skipped: 'muted', unknown: 'warning',
}
