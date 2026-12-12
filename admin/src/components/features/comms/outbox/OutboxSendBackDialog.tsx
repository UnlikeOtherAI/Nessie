import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../../primitives/Checkbox'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

/**
 * Sending a message back is a note to the agent that wrote it: what to
 * change. The agent rewrites it and it returns to To review, with the note
 * beside it, so the reviewer checks the change rather than trusting it. When
 * the same request has others waiting, the note can go with all of them —
 * "don't quote the price" should not be typed four hundred times.
 */
export const OutboxSendBackDialog = ({ agentName, busy = false, onClose, onSendBack, othersWaiting, problem }: {
  agentName: string
  /** The note is on its way; the dialog waits for the answer. */
  busy?: boolean
  onClose: () => void
  onSendBack: (note: string, everyWaiting: boolean) => void
  /** The request's other messages still waiting for review. */
  othersWaiting: number
  /** Why the note was refused, said in the dialog that sent it. */
  problem?: string
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: common } = useTranslation('common')
  const formId = useId()
  const [note, setNote] = useState('')
  const [everyWaiting, setEveryWaiting] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!note.trim()) return
    onSendBack(note.trim(), everyWaiting)
  }
  return (
    <Dialog
      description={t('sendBack.lead', { agent: agentName })}
      dismissDisabled={busy}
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
        <FormField
          error={attempted && !note.trim() ? common('required') : undefined}
          help={t('sendBack.noteHelp')}
          label={t('sendBack.note')}
          required
        >
          <Textarea autoFocus onChange={(event) => setNote(event.target.value)} rows={4} value={note} />
        </FormField>
        {othersWaiting > 0 ? (
          <Checkbox
            checked={everyWaiting}
            description={t('sendBack.everyHelp')}
            label={t('sendBack.every', { count: othersWaiting })}
            onChange={setEveryWaiting}
          />
        ) : null}
        <FormError>{problem}</FormError>
      </form>
    </Dialog>
  )
}
