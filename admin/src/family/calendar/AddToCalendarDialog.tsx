import { useState, type FormEvent } from 'react'
import type { TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { Input, Select } from '../../components/shared/FormControls'
import { useCreateTask } from '../../facades/tasks/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'
import { FamilyButton } from '../shell'
import { dueInstant } from './week'

/**
 * Add to the family calendar: a dated item for the whole family or for one
 * person, kept on the family's To do list (`toDo`, found by the Lists
 * section's `useFamilyLists`) through the one task writer
 * (`POST /api/v1/tasks`). With no time it is a day's item.
 */
export const AddToCalendarDialog = ({ open, onClose, onAdded, defaultDay, people, toDo }: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  defaultDay: string
  people: TeamCalendarPerson[]
  /** Where the item goes; null while the family's lists are still being read. */
  toDo: { projectId: string; boardId: string } | null
}) => {
  const { t } = useTranslation('family-calendar')
  const create = useCreateTask()
  const [title, setTitle] = useState('')
  const [day, setDay] = useState(defaultDay)
  const [time, setTime] = useState('')
  const [who, setWho] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) {
      setError(t('add.titleRequired'))
      return
    }
    const due = dueInstant(day, time)
    if (!due) {
      setError(t('add.dayRequired'))
      return
    }
    if (!toDo) return
    setError(null)
    try {
      await create.mutateAsync({
        title: title.trim(),
        dueDate: due.toISOString(),
        projectId: toDo.projectId,
        boardId: toDo.boardId,
        ...(who ? { assigneeUserId: who } : {}),
      })
      setTitle('')
      setTime('')
      setWho('')
      onAdded()
    } catch {
      setError(t('add.failed'))
    }
  }

  return (
    <Dialog
      dismissDisabled={create.isPending}
      footer={(
        <div className="fcal-dialog-actions">
          <FamilyButton disabled={create.isPending} onClick={onClose} tone="quiet">{t('add.cancel')}</FamilyButton>
          <FamilyButton disabled={create.isPending || !toDo} form="fcal-add-form" type="submit">{t('add.save')}</FamilyButton>
        </div>
      )}
      onClose={onClose}
      open={open}
      title={t('add.title')}
    >
      <form className="fcal-add-form" id="fcal-add-form" noValidate onSubmit={(event) => void submit(event)}>
        <FormField error={error ?? undefined} id="fcal-add-what" label={t('add.what')} required>
          <Input autoComplete="off" onChange={(event) => setTitle(event.target.value)} placeholder={t('add.whatPlaceholder')} value={title} />
        </FormField>
        <div className="fcal-add-when">
          <FormField id="fcal-add-day" label={t('add.day')} required>
            <Input onChange={(event) => setDay(event.target.value)} type="date" value={day} />
          </FormField>
          <FormField help={t('add.timeHelp')} id="fcal-add-time" label={t('add.time')}>
            <Input onChange={(event) => setTime(event.target.value)} type="time" value={time} />
          </FormField>
        </div>
        <FormField id="fcal-add-who" label={t('add.who')}>
          <Select onChange={(event) => setWho(event.target.value)} value={who}>
            <option value="">{t('wholeFamily')}</option>
            {people.map((person) => (
              <option key={person.userId} value={person.userId}>
                {person.self ? t('people.you') : userDisplayLabel(person.displayName)}
              </option>
            ))}
          </Select>
        </FormField>
        <p className="fcal-add-note">{t('add.whereItGoes')}</p>
      </form>
    </Dialog>
  )
}
