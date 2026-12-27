import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import type { KnowledgeSpaceRecord, NewSpaceDetails } from '../../../facades/knowledge/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { ProjectChoiceField, selectableProjects } from '../../shared/ProjectChoiceField'
import { MemberChecklist } from './MemberChecklist'

type SpaceVisibility = KnowledgeSpaceRecord['visibility']

type CreateSpaceDialogProps = {
  /**
   * The Finder calls a top-level space a "shared folder", because that is what
   * a person sees in the root column; the word "space" survives only in the
   * API. One prop rather than a second dialog: the form is identical.
   */
  title?: string
  submitLabel?: string
  onClose: () => void
  onCreate: (input: NewSpaceDetails) => Promise<void> | void
  open: boolean
  pending?: boolean
}

export const CreateSpaceDialog = ({
  onClose,
  onCreate,
  open,
  pending,
  submitLabel,
  title,
}: CreateSpaceDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: commonText } = useTranslation('common')
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [memberAgentIds, setMemberAgentIds] = useState<string[]>([])
  const [visibility, setVisibility] = useState<SpaceVisibility>('private')
  const [projectId, setProjectId] = useState<string | null>(null)
  const projects = useProjects(open && visibility === 'project')
  const chosen = selectableProjects(projects).find(project => project.id === projectId)
  const [formError, setFormError] = useState<string | undefined>()
  const agentsQuery = useAgents({ enabled: open })

  const handleClose = () => {
    setName('')
    setNameError(undefined)
    setMemberAgentIds([])
    setVisibility('private')
    setProjectId(null)
    setFormError(undefined)
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    setNameError(trimmedName ? undefined : commonText('required'))
    if (!trimmedName || pending) return
    setFormError(undefined)
    try {
      const details = { name: trimmedName, memberAgentIds }
      if (visibility === 'project') {
        if (!chosen) return
        await onCreate({ ...details, visibility, projectId: chosen.id })
      } else await onCreate({ ...details, visibility })
      handleClose()
    } catch (error) {
      setFormError(toFormErrors(error).formError ?? t('createSpaceError'))
    }
  }

  /**
   * Opens on the first field rather than on the shell's close cross, which
   * precedes the form in the DOM. Each of these dialogs pinned focus before
   * its form moved to `FormField`; the ref was dropped because the field no
   * longer had a fixed id to target, so the dialog began opening on Close and
   * a person had to tab out of it to start typing.
   */
  const initialFieldRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      initialFocusRef={initialFieldRef}
      onClose={handleClose}
      open={open}
      title={title ?? t('createSpaceTitle')}
    >
      <form className="grid gap-4" noValidate onSubmit={handleSubmit}>
        <FormField error={nameError} label={t('name')} required>
          <Input
            autoComplete="off"
            onChange={(event) => { setName(event.target.value); setNameError(undefined) }}
            placeholder={t('spaceNamePlaceholder')}
            value={name}
            ref={initialFieldRef}
          />
        </FormField>

        <ChoiceGroup
          label={t('visibility')}
          onChange={next => { setVisibility(next); setProjectId(null) }}
          options={(['private', 'channel', 'team', 'project', 'organization'] as const).map((value) => ({
            value,
            label: t(`visibility.${value}`),
            description: t(`visibilityDescription.${value}`),
          }))}
          value={visibility}
          variant="card"
        />

        {visibility === 'project' ? (
          <ProjectChoiceField label={t('project')} onChange={setProjectId}
            placeholder={t('chooseProject')} query={projects} value={projectId} />
        ) : null}

        <FormField label={t('agents')}>
          <MemberChecklist
            directory="agents"
            members={(agentsQuery.data ?? []).map((agent) => ({
              agentVisibility: agent.visibility,
              id: agent.id,
              label: agent.name,
            }))}
            onChange={setMemberAgentIds}
            query={agentsQuery}
            selectedIds={memberAgentIds}
          />
        </FormField>

        <FormError>{formError}</FormError>

        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={handleClose} type="button">
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={pending || (visibility === 'project' && !chosen)}
            type="submit"
          >
            {submitLabel ?? t('createSpace')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
