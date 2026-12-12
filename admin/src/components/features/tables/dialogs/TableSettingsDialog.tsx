import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse, TableUpdateRequest } from '@nessie/schemas'
import { useSessionTeam } from '../../../../facades/projects/hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { Disclosure } from '../../../shared/Disclosure'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { tableRefusalMessage, useUpdateTable } from '../api'
import { TableAudienceField, type TableAudience } from './TableAudienceField'

type TableSettingsDialogProps = {
  detail: TableDetailResponse
  onClose: () => void
  onDelete: () => void
  open: boolean
}

const audienceOf = (projectId: string | null): TableAudience =>
  projectId ? { kind: 'project', projectId } : { kind: 'team' }

/**
 * Table settings: the name, what one row is, and who can see and change it,
 * each saved as it changes. Showing a project's table to the whole team is a
 * person's act, for one who may change that project, and is said first.
 * docs/plans/2026-11-17-team-databases/interface.md → "9. Table settings"
 */
export const TableSettingsDialog = ({ detail, onClose, onDelete, open }: TableSettingsDialogProps) => {
  const { t } = useTranslation('tables')
  const team = useSessionTeam()
  const update = useUpdateTable(detail.table.id)
  const autosave = useAutosave((patch: TableUpdateRequest) => update.mutateAsync(patch))
  const { table, access } = detail
  const [name, setName] = useState(table.name)
  const [description, setDescription] = useState(table.description)
  const [widening, setWidening] = useState(false)
  const audience = audienceOf(table.projectId)

  const saveName = () => {
    const trimmed = name.trim()
    if (!trimmed) { setName(table.name); return }
    if (trimmed !== table.name) autosave.save({ name: trimmed })
  }
  const changeAudience = (next: TableAudience) => {
    if (next.kind === 'team') {
      if (table.projectId) setWidening(true)
      return
    }
    if (next.projectId && next.projectId !== table.projectId) autosave.save({ projectId: next.projectId })
  }

  return (
    <Dialog onClose={() => { autosave.flush(); onClose() }} open={open} title={t('settings.title')}>
      <div className="grid gap-4">
        <FormField id="table-settings-name" label={t('newTable.name')} required>
          <Input autoComplete="off" onBlur={saveName} onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') saveName() }} value={name} />
        </FormField>
        <FormField id="table-settings-description" label={t('newTable.description')}>
          <Input autoComplete="off" onBlur={autosave.flush}
            onChange={(event) => {
              setDescription(event.target.value)
              autosave.saveAfterRest({ description: event.target.value })
            }}
            placeholder={t('newTable.descriptionPlaceholder')} value={description} />
        </FormField>
        <TableAudienceField onChange={changeAudience}
          {...(table.projectId && !access.canWidenToTeam
            ? { teamDisabledReason: t('settings.widenNotAllowed', { project: table.project?.name ?? t('list.aProject') }) }
            : {})}
          value={audience} />
        <SaveStatus error={autosave.error ? tableRefusalMessage(autosave.error) : null} onRetry={autosave.retry}
          state={autosave.state} />
        <Disclosure label={t('settings.forAgents')}>
          <p className="text-sm text-[color:var(--tx2)]">
            <Trans components={{ code: <code /> }} i18nKey="settings.agentsCall" ns="tables" values={{ key: table.key }} />
          </p>
        </Disclosure>
        <div className="border-t border-[color:var(--sep)] pt-4">
          <button className="admin-button admin-button-secondary text-[color:var(--danger-text)]" onClick={onDelete}
            type="button">
            {t('page.delete')}
          </button>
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
