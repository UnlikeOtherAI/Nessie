import { AGENT_STORE_LIMITS, type AgentStoreReviewDecision } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDecideAgentStoreSubmission } from '../../../../facades/agent-store/review-hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageFooter } from '../../../shared/PageBody'
import { agentStoreErrorMessage } from '../agent-store-errors'

type ReviewDecisionBarProps = {
  /** Both instruction documents have been opened in this session. */
  instructionsRead: boolean
  onDecided: (decision: AgentStoreReviewDecision) => void
  publisherName: string | null
  versionId: string
}

type NoteDecision = Exclude<AgentStoreReviewDecision, 'approve'>

/**
 * The three decisions a reviewer can take, at the foot of a submission.
 * Approving is offered only once both instruction documents have been opened —
 * what is approved is what was read — and the other two ask for words the
 * publisher will be shown.
 */
export const ReviewDecisionBar = ({
  instructionsRead,
  onDecided,
  publisherName,
  versionId,
}: ReviewDecisionBarProps) => {
  const { t } = useTranslation('agentStore')
  const decide = useDecideAgentStoreSubmission(versionId)
  const [asking, setAsking] = useState<NoteDecision | null>(null)
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const send = (decision: AgentStoreReviewDecision, words: string | null) => {
    setError(null)
    decide.mutate({ decision, note: words }, {
      onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('review.decisionError'))),
      onSuccess: () => {
        setAsking(null)
        onDecided(decision)
      },
    })
  }

  return (
    <PageFooter>
      <div className="flex flex-col gap-2" data-testid="review-decision-bar">
        <div className="flex flex-wrap items-center gap-3">
          <button
            aria-describedby={instructionsRead ? undefined : 'review-approve-help'}
            className="admin-button admin-button-primary"
            data-testid="review-approve"
            disabled={!instructionsRead || decide.isPending}
            onClick={() => send('approve', null)}
            type="button"
          >
            {decide.isPending && asking === null ? t('review.approving') : t('review.approve')}
          </button>
          <button
            className="admin-button admin-button-secondary"
            data-testid="review-ask-changes"
            disabled={decide.isPending}
            onClick={() => {
              setNote('')
              setError(null)
              setAsking('request_changes')
            }}
            type="button"
          >
            {t('review.askChanges')}
          </button>
          <button
            className="admin-button admin-button-danger"
            data-testid="review-reject"
            disabled={decide.isPending}
            onClick={() => {
              setNote('')
              setError(null)
              setAsking('reject')
            }}
            type="button"
          >
            {t('review.reject')}
          </button>
          {!instructionsRead ? (
            <span className="text-xs text-[color:var(--tx3)]" id="review-approve-help">{t('review.approveHelp')}</span>
          ) : null}
        </div>
        {asking === null ? <FormError>{error}</FormError> : null}
      </div>

      <Dialog
        dismissDisabled={decide.isPending}
        onClose={() => setAsking(null)}
        open={asking !== null}
        title={asking === 'reject' ? t('review.reject') : t('review.askChanges')}
      >
        <form
          className="grid gap-4"
          data-testid="review-note-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!note.trim()) {
              setNoteError(t('publish.required'))
              return
            }
            setNoteError(undefined)
            if (asking) send(asking, note.trim())
          }}
          noValidate
        >
          <FormField
            help={publisherName ? t('review.noteHelp', { person: publisherName }) : t('review.noteHelpUnnamed')}
            error={noteError}
            label={asking === 'reject' ? t('review.reason') : t('review.note')}
            required
          >
            <Textarea
              maxLength={AGENT_STORE_LIMITS.noteChars}
              onChange={(event) => { setNote(event.target.value); setNoteError(undefined) }}
              rows={5}
              value={note}
            />
          </FormField>
          <FormError>{error}</FormError>
          <FormActions>
            <button
              className="admin-button admin-button-secondary"
              disabled={decide.isPending}
              onClick={() => setAsking(null)}
              type="button"
            >
              {t('install.cancel')}
            </button>
            <button
              className={asking === 'reject' ? 'admin-button admin-button-danger' : 'admin-button admin-button-primary'}
              data-testid="review-note-send"
              disabled={decide.isPending}
              type="submit"
            >
              {decide.isPending ? t('review.sending') : t('review.send')}
            </button>
          </FormActions>
        </form>
      </Dialog>
    </PageFooter>
  )
}
