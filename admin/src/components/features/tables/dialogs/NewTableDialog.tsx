import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableColumnDefinition, TableCreateRequest } from '@nessie/schemas'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { audienceProjectId, TableAudienceField, type TableAudience } from './TableAudienceField'

type NewTableDialogProps = {
  /** A refusal the dialog can act on, as a sentence; null when there is none. */
  error: string | null
  /**
   * The project the place it was opened from belongs to — a project's Tables,
   * or a project's folder in Docs — chosen under Who can see and change it;
   * null starts on the whole team. Remount (`key`) when it changes.
   */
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

/**
 * New table: a name, what one row is (what an agent reads first), and who
 * can see and change it. docs/plans/2026-11-17-team-databases/interface.md → "New table"
 */
export const NewTableDialog = ({
  error, initialProjectId = null, onClose, onCreate, open, pending,
}: NewTableDialogProps) => {
  const { t } = useTranslation('tables')
  const { t: common } = useTranslation('common')
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const initialAudience: TableAudience = initialProjectId ? { kind: 'project', projectId: initialProjectId }
    : { kind: 'team' }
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
    <Dialog initialFocusRef={nameRef} onClose={close} open={open} title={t('newTable.title')}>
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <FormField error={nameError} id="new-table-name" label={t('newTable.name')} required>
          <Input autoComplete="off" onChange={(event) => { setName(event.target.value); setNameError(undefined) }}
            placeholder={t('newTable.namePlaceholder')} ref={nameRef} value={name} />
        </FormField>
        <FormField id="new-table-description" label={t('newTable.description')}>
          <Input autoComplete="off" onChange={(event) => setDescription(event.target.value)}
            placeholder={t('newTable.descriptionPlaceholder')} value={description} />
        </FormField>
        <TableAudienceField error={projectError} onChange={(next) => { setAudience(next); setProjectError(undefined) }}
          value={audience} />
        {error ? <div className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</div> : null}
        <div className="flex justify-end gap-2 pt-1">
          <button className="admin-button admin-button-secondary" onClick={close} type="button">{common('cancel')}</button>
          <button aria-busy={pending} className="admin-button admin-button-primary" disabled={pending} type="submit">
            {t('newTable.create')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
