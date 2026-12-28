import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateProject } from '../../facades/projects/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { ProjectRecord } from '../../lib/api-client'
import { Dialog } from './Dialog'
import { FormField } from './FormField'
import { Input, Select } from './FormControls'

type CreateProjectDialogProps = {
  onClose: () => void
  open: boolean
}

export const CreateProjectDialog = ({ onClose, open }: CreateProjectDialogProps) => {
  const { t } = useTranslation('projects')
  const { t: tCommon } = useTranslation('common')
  const nameInputRef = useRef<HTMLInputElement>(null)
  const openRoute = useOpenRoute()
  const createProject = useCreateProject()
  // A project is created in the team the person is working in — the session's
  // active team — never one picked from a list. Placing it elsewhere is a team
  // switch first, the same as every other team-scoped action.
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const [name, setName] = useState('')
  // `public` by default, and the same default the server applies when the field
  // is absent — so a project made by the Agent Designer's `project_create` tool
  // lands in the same place as one made here.
  const [visibility, setVisibility] = useState<'protected' | 'public'>('public')
  const [formError, setFormError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | undefined>()

  const handleClose = () => {
    setName('')
    setVisibility('public')
    setFormError(null)
    setNameError(undefined)
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (createProject.isPending) return
    const trimmedName = name.trim()
    if (!trimmedName) {
      setNameError(t('createDialog.nameRequired'))
      nameInputRef.current?.focus()
      return
    }
    setNameError(undefined)
    if (!teamId) return

    setFormError(null)
    let created: ProjectRecord
    try {
      created = await createProject.mutateAsync({ name: trimmedName, teamId, visibility })
    } catch {
      // The server is the authority on placement; its refusal belongs on the
      // form rather than in a rejected promise nobody sees.
      setFormError(t('createDialog.error'))
      return
    }
    handleClose()
    void openRoute(`/projects/${created.id}`)
  }

  return (
    <Dialog
      dismissDisabled={createProject.isPending}
      initialFocusRef={nameInputRef}
      onClose={handleClose}
      open={open}
      title={t('createDialog.title')}
    >
      <form className="grid gap-4" noValidate onSubmit={handleSubmit}>
        <FormField error={nameError} id="project-name" label={t('createDialog.name')} required>
          <Input
            ref={nameInputRef}
            autoComplete="off"
            disabled={createProject.isPending}
            onChange={(event) => { setName(event.target.value); setNameError(undefined) }}
            placeholder={t('createDialog.namePlaceholder')}
            value={name}
          />
        </FormField>
        <FormField id="project-visibility" label={t('createDialog.visibility')}>
          <Select
            disabled={createProject.isPending}
            onChange={(event) => setVisibility(event.target.value as typeof visibility)}
            value={visibility}
          >
            <option value="public">{t('createDialog.public')}</option>
            <option value="protected">{t('createDialog.protected')}</option>
          </Select>
          <p className="text-xs text-[color:var(--tx3)]">
            {visibility === 'public'
              ? t('createDialog.publicDescription')
              : t('createDialog.protectedDescription')}
          </p>
        </FormField>

        {formError ? (
          <div className="text-xs text-[color:var(--danger-text)]" role="alert">
            {formError}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            className="admin-button admin-button-secondary"
            disabled={createProject.isPending}
            onClick={handleClose}
            type="button"
          >
            {tCommon('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={!teamId || createProject.isPending}
            type="submit"
          >
            {t('createDialog.create')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
