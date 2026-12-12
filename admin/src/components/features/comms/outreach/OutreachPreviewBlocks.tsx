import { useTranslation } from 'react-i18next'
import {
  outreachBatchCardBlocks,
  UiLanguageSchema,
  type AgentCardBlock,
  type OutreachBatchPreview,
  type PresentedAgentCardBlock,
} from '@nessie/schemas'

import { AgentCardBlocks } from '../../channels/AgentCardBlocks'
import { ProgressLine } from '../delivery/DeliveryProgress'
import { formatCount } from '../newsletter/newsletter-format'
import { useOutreachRefusal } from './outreach-errors'
import type { ReviewState } from './useOutreachReview'

/**
 * What a batch's Send would send, drawn one way wherever a person is asked to
 * send it: the batch page's Review dialog and the approval card in a
 * conversation. Both render `outreachBatchCardBlocks` through the agent card's
 * own block renderer (docs/standards/agent-cards.md), read-only.
 */

/** The outreach card is text, fields and folds: it never asks for a secret. */
const shown = (blocks: AgentCardBlock[]): PresentedAgentCardBlock[] =>
  blocks.flatMap((block) => (block.type === 'secret' ? [] : [block]))

const READ_ONLY = { agentName: '', disabled: true, onChoiceChange: () => undefined, onQuickAnswer: () => undefined,
  onSecretChange: () => undefined, onValueChange: () => undefined, ownAnswers: {}, providedSecretKeys: [],
  quickChoiceKey: null, secrets: {}, settled: true, values: {} }

export const OutreachPreviewBlocks = ({ preview, recorded = false }: {
  preview: OutreachBatchPreview
  recorded?: boolean
}) => {
  const { i18n } = useTranslation()
  const ui = UiLanguageSchema.safeParse(i18n.language)
  return (
    <div className="agent-card-body">
      <AgentCardBlocks {...READ_ONLY} blocks={shown(outreachBatchCardBlocks(preview,
        ui.success ? ui.data : 'en-GB', { recorded }))}
        detailsOpen />
    </div>
  )
}

/** The step before the preview: the audience being read, with how far, or why it stopped. */
export const OutreachReviewReading = ({ onRetry, state }: { onRetry: () => void; state: ReviewState }) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  if (state.phase === 'failed') {
    return (
      <p className="text-sm text-[color:var(--danger-text)]" role="alert">
        {refusal(state.error, t('review.failed'))}{' '}
        <button className="underline" onClick={onRetry} type="button">{t('actions.retry')}</button>
      </p>
    )
  }
  if (state.phase !== 'reading') return null
  const { audience } = state
  const label = audience && audience.total > 0
    ? t('review.reading', { looked: formatCount(audience.looked, i18n.language),
      total: formatCount(audience.total, i18n.language) })
    : t('review.starting')
  return (
    <div className="grid gap-2" role="status">
      <p className="text-sm text-[color:var(--tx2)]">{label}</p>
      <ProgressLine label={label} share={audience && audience.total > 0 ? audience.looked / audience.total : 0} />
    </div>
  )
}
