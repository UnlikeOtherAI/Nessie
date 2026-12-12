import { useRef, useState, type FormEvent } from 'react'
import { faCamera } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { BoardTaskRecord, TaskAttachmentRecord } from '@nessie/schemas'

import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { Input, Select, Textarea } from '../../components/shared/FormControls'
import { useStartTaskUpload, useTaskAttachments } from '../../facades/task-attachments/hooks'
import { useAssignTask, useUpdateTask } from '../../facades/tasks/hooks'
import { useAuthedObjectUrlFromPath } from '../../hooks/useAuthedFile'
import { claimError } from '../../lib/claimed-errors'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { dueInstant } from '../calendar/week'
import { FamilyButton } from '../shell'
import { dayFields } from './list-model'
import type { FamilyPerson } from './useFamilyPeople'

const Photo = ({ attachment, token }: { attachment: TaskAttachmentRecord; token: string | null }) => {
  const url = useAuthedObjectUrlFromPath(attachment.thumbnailPath ?? attachment.downloadPath, token)
  return url ? <img alt={attachment.filename} className="flist-sheet-photo" src={url} /> : null
}

/**
 * An item's small sheet: its name, who it is for, a day and optional time, a
 * note and a photo, through the ticket writers the work dialog uses
 * (`PATCH /api/v1/tasks/:id`, `/assign`, the one upload door). Remove asks first,
 * in the same sheet, and archives the item, as a work ticket is put away.
 */
export const ItemSheet = ({ item, onClose, people }: {
  item: BoardTaskRecord
  onClose: () => void
  people: readonly FamilyPerson[]
}) => {
  const { t } = useTranslation('family-lists')
  const { token } = useAuthSession()
  const update = useUpdateTask()
  const assign = useAssignTask()
  const startUpload = useStartTaskUpload()
  const attachments = useTaskAttachments(item.id)
  const photoInput = useRef<HTMLInputElement>(null)
  const initialDay = dayFields(item.dueDate)
  const [title, setTitle] = useState(item.title ?? '')
  const [who, setWho] = useState(item.assigneeUserId ?? '')
  const [day, setDay] = useState(initialDay.day)
  const [time, setTime] = useState(initialDay.time)
  const [note, setNote] = useState(item.detail ?? '')
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [removing, setRemoving] = useState(false)
  const saving = update.isPending || assign.isPending
  const photos = (attachments.data ?? []).filter((file) => !file.removed && file.mime.startsWith('image/'))

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const name = title.trim()
    if (!name) {
      setError(t('sheet.nameRequired'))
      return
    }
    const due = day ? dueInstant(day, time) : null
    const dueDate = due ? due.toISOString() : null
    const fields = {
      ...(name !== item.title ? { title: name } : {}),
      ...((note.trim() || null) !== (item.detail || null) ? { detail: note.trim() || null } : {}),
      ...(dueDate !== (item.dueDate ? new Date(item.dueDate).toISOString() : null) ? { dueDate } : {}),
    }
    setError(null)
    try {
      if (Object.keys(fields).length > 0) await update.mutateAsync({ id: item.id, ...fields })
      if ((who || null) !== item.assigneeUserId) await assign.mutateAsync({ id: item.id, assigneeUserId: who || null })
      onClose()
    } catch (failure) {
      claimError(failure)
      setError(t('sheet.saveFailed'))
    }
  }

  const addPhoto = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      await startUpload(file, { taskId: item.id }).result
    } catch {
      setError(t('sheet.photoFailed'))
    } finally {
      setUploading(false)
    }
  }

  const remove = () => {
    update.mutate({ id: item.id, archivedAt: new Date().toISOString() }, {
      onError: (failure) => {
        claimError(failure)
        setRemoving(false)
        setError(t('sheet.removeFailed'))
      },
      onSuccess: onClose,
    })
  }

  // Remove asks in the same sheet rather than opening a second dialog over it.
  if (removing) {
    return (
      <Dialog
        dismissDisabled={update.isPending}
        footer={(
          <div className="flist-sheet-actions">
            <FamilyButton disabled={update.isPending} onClick={() => setRemoving(false)} tone="quiet">{t('sheet.keep')}</FamilyButton>
            <FamilyButton className="flist-danger" disabled={update.isPending} onClick={remove}>{t('sheet.removeConfirm')}</FamilyButton>
          </div>
        )}
        onClose={onClose}
        open
        title={t('sheet.removeTitle')}
      >
        <p className="flist-sheet-question">{t('sheet.removeBody', { title: item.title ?? t('untitled') })}</p>
      </Dialog>
    )
  }

  return (
    <Dialog
      dismissDisabled={saving}
      footer={(
        <div className="flist-sheet-actions">
          <FamilyButton className="flist-sheet-remove" disabled={saving} onClick={() => setRemoving(true)} tone="quiet">
            {t('sheet.remove')}
          </FamilyButton>
          <FamilyButton disabled={saving} onClick={onClose} tone="quiet">{t('sheet.cancel')}</FamilyButton>
          <FamilyButton disabled={saving || uploading} form="flist-sheet-form" type="submit">{t('sheet.save')}</FamilyButton>
        </div>
      )}
      onClose={onClose}
      open
      title={t('sheet.title')}
    >
      <form className="flist-sheet" id="flist-sheet-form" noValidate onSubmit={(event) => void save(event)}>
        <FormField error={error ?? undefined} id="flist-sheet-name" label={t('sheet.name')} required>
          <Input autoComplete="off" onChange={(event) => setTitle(event.target.value)} value={title} />
        </FormField>
        <FormField id="flist-sheet-who" label={t('sheet.who')}>
          <Select onChange={(event) => setWho(event.target.value)} value={who}>
            <option value="">{t('sheet.nobody')}</option>
            {people.map((person) => (
              <option key={person.userId} value={person.userId}>{person.self ? t('sheet.you') : person.name}</option>
            ))}
          </Select>
        </FormField>
        <div className="flist-sheet-when">
          <FormField help={t('sheet.dayHelp')} id="flist-sheet-day" label={t('sheet.day')}>
            <Input onChange={(event) => setDay(event.target.value)} type="date" value={day} />
          </FormField>
          <FormField id="flist-sheet-time" label={t('sheet.time')}>
            <Input disabled={!day} onChange={(event) => setTime(event.target.value)} type="time" value={time} />
          </FormField>
        </div>
        <FormField id="flist-sheet-note" label={t('sheet.note')}>
          <Textarea onChange={(event) => setNote(event.target.value)} rows={3} value={note} />
        </FormField>
        <div className="flist-sheet-photos">
          {photos.map((photo) => <Photo attachment={photo} key={photo.id} token={token} />)}
          <FamilyButton disabled={uploading} onClick={() => photoInput.current?.click()} tone="quiet">
            <FontAwesomeIcon icon={faCamera} />
            {uploading ? t('sheet.photoAdding') : photos.length > 0 ? t('sheet.photoAnother') : t('sheet.photoAdd')}
          </FamilyButton>
          <input
            accept="image/*"
            aria-label={t('sheet.photoAdd')}
            className="flist-hidden-input"
            onChange={(event) => {
              void addPhoto(event.target.files?.[0])
              event.target.value = ''
            }}
            ref={photoInput}
            tabIndex={-1}
            type="file"
          />
        </div>
      </form>
    </Dialog>
  )
}
