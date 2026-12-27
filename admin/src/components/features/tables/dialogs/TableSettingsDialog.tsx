import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse, TableUpdateRequest } from '@nessie/schemas'
import { useSessionTeam } from '../../../../facades/projects/hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import { Button } from '../../../primitives/Button'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { Disclosure } from '../../../shared/Disclosure'
import { SaveStatus } from '../../../shared/SaveStatus'
import { tableRefusalMessage, useUpdateTable } from '../api'
import type { TableAudience } from './TableAudienceField'
import { TableIdentityFields } from './TableIdentityFields'

type TableSettingsDialogProps = {
  detail: TableDetailResponse
  onClose: () => void
  onDelete: () => void
  open: boolean
}

export const TableSettingsDialog = ({ detail, onClose, onDelete, open }: TableSettingsDialogProps) => {
  const { t } = useTranslation('tables')
  const team = useSessionTeam()
  const update = useUpdateTable(detail.table.id)
  const autosave = useAutosave((patch: TableUpdateRequest) => update.mutateAsync(patch))
  const { table, access } = detail
  const [name, setName] = useState(table.name)
  const [description, setDescription] = useState(table.description)
  const [widening, setWidening] = useState(false)
  // Opening the picker is not a change of access. The current team retains
  // access until the person actually chooses a project.
  const [choosingProject, setChoosingProject] = useState(false)
  const audience: TableAudience = table.projectId || choosingProject
    ? { kind: 'project', projectId: table.projectId } : { kind: 'team' }

  const saveName = () => {
    const trimmed = name.trim()
    if (!trimmed) { setName(table.name); return }
    if (trimmed !== table.name) autosave.save({ name: trimmed })
  }
  const changeAudience = (next: TableAudience) => {
    if (next.kind === 'team') {
      setChoosingProject(false)
      if (table.projectId) setWidening(true)
      return
    }
    if (!next.projectId) {
      setChoosingProject(true)
      return
    }
    if (next.projectId !== table.projectId) autosave.save({ projectId: next.projectId })
  }

  return (
    <Dialog onClose={() => { autosave.flush(); onClose() }} open={open} title={t('settings.title')}>
      <div className="grid gap-4">
        <TableIdentityFields
          audience={audience}
          description={description}
          descriptionId="table-settings-description"
          name={name}
          nameId="table-settings-name"
          onAudienceChange={changeAudience}
          onDescriptionBlur={autosave.flush}
          onDescriptionChange={(value) => {
            setDescription(value)
            autosave.saveAfterRest({ description: value })
          }}
          onNameBlur={saveName}
          onNameChange={setName}
          onNameEnter={saveName}
          teamDisabledReason={
            table.projectId && !access.canWidenToTeam
              ? t('settings.widenNotAllowed', { project: table.project?.name ?? t('list.aProject') })
              : undefined
          }
        />
        <SaveStatus error={autosave.error ? tableRefusalMessage(autosave.error) : null} onRetry={autosave.retry}
          state={autosave.state} />
        <Disclosure label={t('settings.forAgents')}>
          <p className="text-sm text-[color:var(--tx2)]">
            <Trans components={{ code: <code /> }} i18nKey="settings.agentsCall" ns="tables" values={{ key: table.key }} />
          </p>
        </Disclosure>
        <div className="border-t border-[color:var(--sep)] pt-4">
          <Button className="text-[color:var(--danger-text)]" onClick={onDelete} variant="secondary">
            {t('page.delete')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        confirmLabel={t('settings.widenConfirm')}
        onCancel={() => setWidening(false)}
        onConfirm={() => { setWidening(false); autosave.save({ projectId: null }) }}
        open={widening}
        title={t('settings.widenTitle', { team: team?.name ?? t('settings.yourTeam') })}
      />
    </Dialog>
  )
}
