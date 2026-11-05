import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'

import { Checkbox } from '../../../primitives/Checkbox'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

/**
 * Sending a message back is a note to the agent that wrote it: what to
 * change. The agent rewrites it and it returns to To review, with the note
 * beside it, so the reviewer checks the change rather than trusting it. When
 * the same request has others waiting, the note can go with all of them —
 * "don't quote the price" should not be typed four hundred times.
 */
export const OutboxSendBackDialog = ({ agentName, onClose, onSendBack, othersWaiting, itemId, busy, error }: {
  agentName: string
  onClose: () => void
  onSendBack: (note: string, everyWaiting: boolean) => void | Promise<boolean | void>
  itemId?: string
  busy?: boolean
  error?: string | null
  /** The request's other messages still waiting for review. */
  othersWaiting: number
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: common } = useTranslation('common')
  const formId = useId()
  const { draft, setDraft, clear } = useDraft(draftKey('outbox-send-back', itemId), {
    initial: { note: '', everyWaiting: false },
    revive: value => value && typeof value === 'object' && 'note' in value && typeof value.note === 'string'
      ? { note: value.note, everyWaiting: 'everyWaiting' in value && value.everyWaiting === true } : null,
  })
  const { note, everyWaiting } = draft
  const [attempted, setAttempted] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!note.trim()) return
    if (await onSendBack(note.trim(), everyWaiting) !== false) clear()
  }
  return (
    <Dialog
      description={t('sendBack.lead', { agent: agentName })}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={busy} onClick={onClose} type="button">
            {t('sendBack.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={busy} form={formId} type="submit">
            {t('sendBack.submit')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('sendBack.title', { agent: agentName })}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <FormField
          error={attempted && !note.trim() ? common('required') : undefined}
          help={t('sendBack.noteHelp')}
          label={t('sendBack.note')}
          required
        >
          <Textarea autoFocus disabled={busy} maxLength={5000}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })} rows={4} value={note} />
        </FormField>
        {othersWaiting > 0 ? (
          <Checkbox
            checked={everyWaiting}
            disabled={busy}
            description={t('sendBack.everyHelp')}
            label={t('sendBack.every', { count: othersWaiting })}
            onChange={value => setDraft({ ...draft, everyWaiting: value })}
          />
        ) : null}
      </form>
    </Dialog>
  )
}
