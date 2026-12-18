import { useTranslation } from 'react-i18next'
import { useProjects } from '../../../../facades/projects/hooks'
import { useAuthSession } from '../../../../providers/auth-session-context'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'

export type TableAudience = { kind: 'team' } | { kind: 'project'; projectId: string | null }

/** The audience as the API takes it: `null` is the whole team. */
export const audienceProjectId = (audience: TableAudience): string | null =>
  audience.kind === 'team' ? null : audience.projectId

type TableAudienceFieldProps = {
  error?: string
  /** Who may not widen a project's table to the whole team sees that choice greyed, with why. */
  teamDisabledReason?: string
  onChange: (audience: TableAudience) => void
  value: TableAudience
}

/**
 * "Who can see and change it": the whole team, or one project. New table and
 * Table settings share it, with the same line under each choice. A guest has
 * their projects and not the team, so they are only asked which project.
 * docs/plans/2026-11-17-team-databases/interface.md → "New table"
 */
export const TableAudienceField = ({ error, onChange, teamDisabledReason, value }: TableAudienceFieldProps) => {
  const { t } = useTranslation('tables')
  const projects = useProjects()
  const guest = useAuthSession().me?.context.standing === 'guest'
  const choices = (projects.data ?? []).filter((project) => !project.archivedAt)
  return (
    <div className="grid gap-3">
      {guest ? null : <ChoiceGroup
        label={t('audience.label')}
        onChange={(kind) => onChange(kind === 'team' ? { kind: 'team' }
          : { kind: 'project', projectId: value.kind === 'project' ? value.projectId : choices[0]?.id ?? null })}
        options={[
          { description: teamDisabledReason ?? t('audience.teamHelp'), disabled: Boolean(teamDisabledReason),
            label: t('audience.team'), value: 'team' },
          { description: t('audience.projectHelp'), label: t('audience.project'), value: 'project' },
        ]}
        value={value.kind}
        variant="card"
      />}
      {value.kind === 'project' ? (
        <FormField error={error} id="table-audience-project" label={t('audience.projectPicker')} required>
          <Select onChange={(event) => onChange({ kind: 'project', projectId: event.target.value || null })}
            value={value.projectId ?? ''}>
            <option disabled value="">{t('audience.chooseProject')}</option>
            {choices.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </Select>
        </FormField>
      ) : null}
    </div>
  )
}
