import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableColumnDefinition, TableCreateRequest } from '@nessie/schemas'
import { useAuthSession } from '../../../../providers/auth-session-context'
import { FormDialog } from '../../../shared/FormDialog'
import { audienceProjectId, type TableAudience } from './TableAudienceField'
import { TableIdentityFields } from './TableIdentityFields'

type NewTableDialogProps = {
  error: string | null
  initialProjectId?: string | null
  onClose: () => void
  onCreate: (request: TableCreateRequest) => void
  open: boolean
  pending: boolean
}

/** The three columns a new table starts with, named in the person's language; each can be renamed or removed. */
export const starterColumns = (name: string, notes: string, done: string): TableColumnDefinition[] => [
  { kind: 'text', name },
  { kind: 'text', name: notes, options: { format: 'multiline' } },
  { kind: 'boolean', name: done },
]

export const NewTableDialog = ({
  error, initialProjectId = null, onClose, onCreate, open, pending,
}: NewTableDialogProps) => {
  const { t } = useTranslation('tables')
  const { t: common } = useTranslation('common')
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const guest = useAuthSession().me?.context.standing === 'guest'
  const initialAudience: TableAudience = initialProjectId || guest
    ? { kind: 'project', projectId: initialProjectId } : { kind: 'team' }
  const [audience, setAudience] = useState<TableAudience>(initialAudience)
  const [nameError, setNameError] = useState<string | undefined>()
  const [projectError, setProjectError] = useState<string | undefined>()

  const close = () => {
    setName('')
    setDescription('')
    setAudience(initialAudience)
    setNameError(undefined)
    setProjectError(undefined)
    onClose()
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    const missingProject = audience.kind === 'project' && !audience.projectId
    setNameError(trimmed ? undefined : common('required'))
    setProjectError(missingProject ? common('required') : undefined)
    if (!trimmed || missingProject) return
    onCreate({
      name: trimmed,
      ...(description.trim() ? { description: description.trim() } : {}),
      projectId: audienceProjectId(audience),
      columns: starterColumns(t('starter.name'), t('starter.notes'), t('starter.done')),
    })
  }

  return (
    <FormDialog
      cancelLabel={common('cancel')}
      error={error}
      initialFocusRef={nameRef}
      largeClose={false}
      noValidate
      onClose={close}
      onSubmit={submit}
      open={open}
      pending={pending}
      submitLabel={t('newTable.create')}
      title={t('newTable.title')}
    >
      <TableIdentityFields
        audience={audience}
        description={description}
        descriptionId="new-table-description"
        name={name}
        nameError={nameError}
        nameId="new-table-name"
        nameRef={nameRef}
        onAudienceChange={(next) => { setAudience(next); setProjectError(undefined) }}
        onDescriptionChange={setDescription}
        onNameChange={(value) => { setName(value); setNameError(undefined) }}
        projectError={projectError}
      />
    </FormDialog>
  )
}
