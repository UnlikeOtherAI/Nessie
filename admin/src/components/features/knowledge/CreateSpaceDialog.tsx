import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import type { KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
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
  onCreate: (
    name: string,
    memberAgentIds: string[],
    visibility: SpaceVisibility,
  ) => Promise<void> | void
  open: boolean
  pending?: boolean
}

const VISIBILITY_OPTIONS: { value: SpaceVisibility; label: string; description: string }[] = [
  { value: 'private', label: 'Private', description: 'Only you and people or agents you add' },
  { value: 'channel', label: 'Channel', description: 'Everyone in a channel you pick' },
  { value: 'team', label: 'Team', description: 'Everyone on your team' },
  { value: 'project', label: 'Project', description: 'Everyone on the project' },
  { value: 'organization', label: 'Organisation', description: 'Everyone in the organisation' },
]

export const CreateSpaceDialog = ({
  onClose,
  onCreate,
  open,
  pending,
  submitLabel,
  title,
}: CreateSpaceDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const [name, setName] = useState('')
  const [memberAgentIds, setMemberAgentIds] = useState<string[]>([])
  const [visibility, setVisibility] = useState<SpaceVisibility>('private')
  const [formError, setFormError] = useState<string | undefined>()
  const agentsQuery = useAgents()

  const handleClose = () => {
    setName('')
    setMemberAgentIds([])
    setVisibility('private')
    setFormError(undefined)
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) return
    setFormError(undefined)
    try {
      await onCreate(trimmedName, memberAgentIds, visibility)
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
      <form className="grid gap-4" onSubmit={handleSubmit}>
        <FormField label={t('name')} required>
          <Input
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            placeholder={t('spaceNamePlaceholder')}
            value={name}
            ref={initialFieldRef}
          />
        </FormField>

        <ChoiceGroup
          label={t('visibility')}
          onChange={setVisibility}
          options={(['private', 'channel', 'team', 'project', 'organization'] as const).map((value) => ({
            value,
            label: t(`visibility.${value}`),
            description: t(`visibilityDescription.${value}`),
          }))}
          value={visibility}
          variant="card"
        />

        <FormField label={t('agents')}>
          <MemberChecklist
            emptyLabel={t('noAgentsAvailable')}
            members={(agentsQuery.data ?? []).map((agent) => ({
              agentVisibility: agent.visibility,
              id: agent.id,
              label: agent.name,
            }))}
            onChange={setMemberAgentIds}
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
            disabled={!name.trim() || pending}
            type="submit"
          >
            {submitLabel ?? t('createSpace')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
