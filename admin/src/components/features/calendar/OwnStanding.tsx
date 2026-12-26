import { useState, type FormEvent } from 'react'
import type { NessieEventDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAnswerCalendarEvent } from '../../../facades/team-calendar/schedule'
import { Input } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'
import { standingOf } from './PeopleFaces'

/**
 * What this shift asks of the reader, as one line with its next step: whether
 * they can, then that they have started and finished. For somebody who is not
 * on it while it still needs people, taking a place.
 */
export const OwnStanding = ({ detail, userId, now }: { detail: NessieEventDetail; userId: string; now: Date }) => {
  const { t } = useTranslation('calendarPlan')
  const answer = useAnswerCalendarEvent()
  const [declining, setDeclining] = useState(false)
  const [note, setNote] = useState('')
  const { event, canAnswer, canTake } = detail
  const eventId = event.id
  if (event.draft || (!canAnswer && !canTake)) return null
  const standing = standingOf(event, userId)
  const today = Date.parse(event.start) - now.getTime() < 12 * 60 * 60_000
  const busy = answer.isPending
  const press = (label: string, run: () => void, primary = false) => (
    <button className={`admin-button${primary ? ' admin-button-primary' : ''}`} disabled={busy} key={label} onClick={run} type="button">{label}</button>
  )
  const say = (value: 'accepted' | 'declined' | null) => () => answer.mutate({ eventId, answer: { answer: value } })
  const progress = (value: 'started' | 'finished' | 'reset') => () => answer.mutate({ eventId, progress: value })
  const decline = (submit: FormEvent) => {
    submit.preventDefault()
    answer.mutate({ eventId, answer: { answer: 'declined', ...(note.trim() ? { note } : {}) } }, { onSuccess: () => setDeclining(false) })
  }

  const steps = canTake && !canAnswer ? [press(t('answer.take'), () => answer.mutate({ eventId, take: true }), true)]
    : standing === 'finished' ? [press(t('answer.undo'), progress('reset'))]
      : standing === 'started' ? [press(t('answer.finish'), progress('finished'), true), press(t('answer.undo'), progress('reset'))]
        : standing === 'accepted' ? [...(today ? [press(t('answer.start'), progress('started'), true)] : []), press(t('answer.cannot'), () => setDeclining(true))]
          : standing === 'declined' ? [press(t('answer.canAfterAll'), say('accepted'), true)]
            : [press(t('answer.accept'), say('accepted'), true), press(t('answer.cannot'), () => setDeclining(true))]
  return (
    <div className="cal-standing-bar" data-standing={standing ?? (canAnswer ? 'ask' : 'open')}>
      <p>{t(canTake && !canAnswer ? 'answer.needsPeople' : standing ? `answer.is.${standing}` : 'answer.ask')}</p>
      <span className="cal-standing-steps">{steps}</span>
      <FormDialog cancelLabel={t('cancel')} onClose={() => setDeclining(false)} onSubmit={decline} open={declining} pending={busy}
        submitLabel={t('answer.cannot')} title={t('answer.whyTitle')} description={t('answer.whyHelp')}>
        <FormField id="cal-decline-note" label={t('answer.why')}>
          <Input autoComplete="off" maxLength={500} onChange={(change) => setNote(change.target.value)} value={note} />
        </FormField>
      </FormDialog>
    </div>
  )
}
