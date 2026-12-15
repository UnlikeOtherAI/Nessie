import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../../primitives/Checkbox'
import { Textarea } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'

/** Sending a message back with a note to the agent that wrote it. */
export const OutboxSendBackDialog = ({ agentName, busy = false, onClose, onSendBack, othersWaiting, problem }: {
  agentName: string
  busy?: boolean
  onClose: () => void
  onSendBack: (note: string, everyWaiting: boolean) => void
  othersWaiting: number
  problem?: string
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: common } = useTranslation('common')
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
    <FormDialog
      cancelLabel={t('sendBack.cancel')}
      description={t('sendBack.lead', { agent: agentName })}
      error={problem ?? null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={busy}
      size="lg"
      submitLabel={t('sendBack.submit')}
      title={t('sendBack.title', { agent: agentName })}
    >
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
    </FormDialog>
  )
}
