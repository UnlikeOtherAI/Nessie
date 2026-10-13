import type { AgentConversationRecord, ProductAccess } from '@nessie/schemas'
import { productHistoryVisible } from './product-access'

/** A preview's original source date never inherits unrelated later activity. */
export const productConversationVisible = (access: ProductAccess | undefined,
  row: AgentConversationRecord): AgentConversationRecord => {
  const titleVisible = row.isGeneral || row.ticket || row.document || productHistoryVisible(access, row.createdAt)
  const previewVisible = row.lastMessageCreatedAt
    ? productHistoryVisible(access, row.lastMessageCreatedAt) : productHasFullHistory(access)
  const progressVisible = row.activeRun?.startedAt
    ? productHistoryVisible(access, row.activeRun.startedAt) : productHasFullHistory(access)
  return { ...row,
    ...(!titleVisible ? { title: 'New conversation', titleIsDefault: true } : {}),
    ...(!previewVisible ? { lastMessagePreview: null, lastMessageNotice: undefined } : {}),
    ...(row.activeRun && !progressVisible ? { activeRun: { ...row.activeRun, progressLine: null } } : {}),
  }
}

/** Untraceable cached chat-derived text is withheld until fresh full authority returns. */
export const productHasFullHistory = (access: ProductAccess | undefined): boolean =>
  productHistoryVisible(access, '1970-01-01T00:00:00.000Z')
