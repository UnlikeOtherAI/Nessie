import {
  DocumentChangedStoredConfigSchema,
  DocumentTriggerDeliveryPayloadSchema,
  type DocumentTriggerKind,
} from '@nessie/schemas'
import { triggerText } from '../../../lib/trigger-text'

/**
 * How a `document_changed` trigger reads on the Schedules and triggers page: its one-line
 * summary in a list row, and what each delivery decided, in words
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md → "`document_changed`").
 * A delivery carries metadata only — never the document or its title — so the
 * line names versions, not text.
 */

/** "3 min", "45 s", "1 h 30 min": the quiet window as a person says it. */
export const formatQuietWindow = (seconds: number): string => {
  if (seconds < 60) return triggerText('document.duration.seconds', { count: seconds })
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return [hours ? triggerText('document.duration.hours', { count: hours }) : null,
    minutes ? triggerText('document.duration.minutes', { count: minutes }) : null,
    rest ? triggerText('document.duration.seconds', { count: rest }) : null]
    .filter(Boolean)
    .join(' ')
}

/** "documents and files", "documents", "files". */
export const documentKindsWord = (kinds: readonly DocumentTriggerKind[]): string =>
  kinds.includes('document') && kinds.includes('file')
    ? triggerText('document.kinds.both')
    : kinds.includes('file') ? triggerText('document.kinds.file.label').toLowerCase() : triggerText('document.kinds.document.label').toLowerCase()

/**
 * A document trigger in one line, from its stored (resolved) config. The space
 * and folder are ids there, and a list row knows no names, so it says what
 * kind of scope it is; the trigger's own page names them.
 */
export const getDocumentTriggerSummary = (config: unknown): string => {
  const parsed = DocumentChangedStoredConfigSchema.safeParse(config)
  if (!parsed.success) return triggerText('summary.configNeedsAttention')
  const { fireOn, folderPageId, kinds, labels, pageIds, quietSeconds } = parsed.data
  const scope = pageIds
    ? triggerText(pageIds.length === 1 ? 'document.scope.pageOne' : 'document.scope.pageMany', { count: pageIds.length })
    : triggerText(folderPageId ? 'document.scope.folder' : 'document.scope.space', { kinds: documentKindsWord(kinds) })
  const labelled = labels && labels.length > 0
    ? triggerText('document.summary.labels', { labels: labels.join(', ') }) : ''
  const hasLabels = Boolean(labels?.length)
  return triggerText(`document.summary.${hasLabels ? 'reviewWithLabels' : 'review'}`, {
    action: triggerText(`document.action.${fireOn}`),
    scope,
    labels: labelled,
    quiet: formatQuietWindow(quietSeconds),
  })
}

/**
 * A document delivery on a trigger's page: what the dispatcher did with one
 * quiet window. Null for any other trigger's payload, which keeps its raw
 * payload view.
 */
export const documentDeliveryLine = (payload: unknown): string | null => {
  const parsed = DocumentTriggerDeliveryPayloadSchema.safeParse(payload)
  if (!parsed.success) return null
  const delivery = parsed.data
  if (delivery.outcome === 'skipped' && delivery.skipReason) {
    return triggerText(`document.delivery.skipped.${delivery.skipReason}`)
  }
  const versions = delivery.fromVersionNumber
    ? triggerText('document.delivery.versionRange', { from: delivery.fromVersionNumber, to: delivery.toVersionNumber })
    : triggerText('document.delivery.version', { version: delivery.toVersionNumber })
  const saves = delivery.versionsCoalesced > 1
    ? triggerText('document.delivery.coalesced', { count: delivery.versionsCoalesced }) : ''
  return delivery.outcome === 'ticket_work'
    ? triggerText('document.delivery.ticketWork', { versions, saves })
    : triggerText('document.delivery.agentReview', { versions, saves })
}
