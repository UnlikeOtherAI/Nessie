import { useState, type FormEvent } from 'react'
import type { TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Input, Select } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useCreateTask } from '../../facades/tasks/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'
import { FamilyFormDialog } from '../shell'
import { dueInstant } from './week'

export const AddToCalendarDialog = ({ open, onClose, onAdded, defaultDay, people, toDo }: {
  open: boolean; onClose: () => void; onAdded: () => void; defaultDay: string
  people: TeamCalendarPerson[]; toDo: { projectId: string; boardId: string } | null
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
    if (!title.trim()) { setError(t('add.titleRequired')); return }
    const due = dueInstant(day, time)
    if (!due) { setError(t('add.dayRequired')); return }
    if (!toDo) return
    setError(null)
    try {
      await create.mutateAsync({
        title: title.trim(), dueDate: due.toISOString(), projectId: toDo.projectId, boardId: toDo.boardId,
        ...(who ? { assigneeUserId: who } : {}),
      })
      setTitle(''); setTime(''); setWho(''); onAdded()
    } catch { setError(t('add.failed')) }
  }

  return (
    <FamilyFormDialog
      cancelLabel={t('add.cancel')}
      formClassName="fcal-add-form"
      formId="fcal-add-form"
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open={open}
      pending={create.isPending}
      submitDisabled={!toDo}
      submitLabel={t('add.save')}
      title={t('add.title')}
    >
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
      <p className="family-muted">{t('add.whereItGoes')}</p>
    </FamilyFormDialog>
  )
}
