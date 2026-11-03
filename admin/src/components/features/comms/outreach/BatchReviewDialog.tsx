import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  outreachBatchCardBlocks,
  UiLanguageSchema,
  type AgentCardBlock,
  type OutreachBatchPreview,
  type PresentedAgentCardBlock,
} from '@nessie/schemas'

import { useSendOutreachBatch } from '../../../../facades/comms/outreach'
import { AgentCardBlocks } from '../../channels/AgentCardBlocks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { ProgressLine } from '../delivery/DeliveryProgress'
import { formatCount } from '../newsletter/newsletter-format'
import { outreachErrorCode, useOutreachRefusal } from './outreach-errors'
import { useOutreachReview, type ReviewState } from './useOutreachReview'

/** The outreach card is text, fields and folds: it never asks for a secret. */
const shown = (blocks: AgentCardBlock[]): PresentedAgentCardBlock[] =>
  blocks.flatMap((block) => (block.type === 'secret' ? [] : [block]))

const CARD = { agentName: '', disabled: true, onChoiceChange: () => undefined, onQuickAnswer: () => undefined,
  onSecretChange: () => undefined, onValueChange: () => undefined, ownAnswers: {}, providedSecretKeys: [],
  quickChoiceKey: null, secrets: {}, settled: true, values: {} }

/** The step before the card: the audience being read, with how far, or why it stopped. */
const Reading = ({ onRetry, state }: { onRetry: () => void; state: ReviewState }) => {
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

/**
 * Review: what pressing Send would do, as the approval card shows it — the
 * channel, how many people, who is left out and why, the text in every
 * language with its first recipient's values filled in, and the cost. It is
 * `outreachBatchCardBlocks` drawn by the card renderer, so a person reviewing
 * here and an approver answering an agent's card read the same thing. Send
 * cannot be taken back, so the button stays shut until all of it is known.
 */
export const BatchReviewDialog = ({ batch, onClose, onSent }: {
  batch: { id: string; revision: number }
  onClose: () => void
  onSent: () => void
}) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const ui = UiLanguageSchema.safeParse(i18n.language)
  const { changed, reread, retry, state } = useOutreachReview(batch.id)
  const send = useSendOutreachBatch()
  const [error, setError] = useState('')
  const preview: OutreachBatchPreview | null = state.phase === 'ready' ? state.preview : null
  const count = preview?.recipients ?? 0
  const scheduled = Boolean(preview?.scheduledFor)
  const press = () => {
    if (!preview || count === 0) return
    setError('')
    send.mutateAsync({ expectedRevision: batch.revision, id: batch.id }).then(onSent).catch((failure: unknown) => {
      // The audience moved under the dialog: the number on the button is no longer the truth, so it reads again.
      if (outreachErrorCode(failure) === 'OUTREACH_AUDIENCE_NOT_READY') reread()
      else setError(refusal(failure, t('review.sendFailed')))
    })
  }
  return (
    <Dialog
      dismissDisabled={send.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={send.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={!preview || count === 0 || send.isPending}
            onClick={press} type="button">
            {count > 0 ? t(scheduled ? 'review.confirmScheduled' : 'review.confirm', { count }) : t('review.send')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('review.title')}
    >
      <div className="grid gap-4 pt-3">
        {changed ? <p className="text-sm text-[color:var(--tx2)]">{t('review.changed')}</p> : null}
        <Reading onRetry={retry} state={state} />
        {preview ? (
          <>
            <div className="agent-card-body">
              <AgentCardBlocks {...CARD} blocks={shown(outreachBatchCardBlocks(preview, ui.success ? ui.data : 'en-GB'))} />
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              {count === 0 ? t('review.nobody') : t('review.irreversible')}
            </p>
          </>
        ) : null}
        <FormError>{error}</FormError>
      </div>
    </Dialog>
  )
}
