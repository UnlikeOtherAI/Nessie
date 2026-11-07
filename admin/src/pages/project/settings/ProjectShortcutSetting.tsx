import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/auth-session-context'
import { useUpdatePreferences } from '../../../facades/auth/hooks'
import { SwitchRow } from '../../../components/shared/SwitchRow'
import { FormError } from '../../../components/shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useProjects } from '../../../facades/projects/hooks'

/** Personal navigation does not require permission to edit the shared project. */
export const ProjectShortcutSetting = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('projects')
  const { me } = useAuthSession()
  const mutation = useUpdatePreferences()
  const { data: projects = [] } = useProjects()
  const teamId = me?.context.teamId
  const selected = (mutation.isPending ? mutation.variables?.navigationProjects : undefined)
    ?? me?.user.preferences?.navigationProjects ?? {}
  const ids = (selected[teamId ?? ''] ?? []).filter(id =>
    projects.some(project => project.id === id && !project.archivedAt))
  const checked = ids.includes(projectId)
  const full = !checked && ids.length >= 20
  return <div>
    <SwitchRow checked={checked} disabled={!teamId || mutation.isPending || full}
      description={full ? t('projectSettings.navigationShortcutLimit') : undefined}
      label={t('projectSettings.navigationShortcut')}
      onChange={enabled => {
        if (!teamId) return
        mutation.mutate({ navigationProjects: { ...selected, [teamId]: enabled
          ? [...ids, projectId] : ids.filter(id => id !== projectId) } })
      }} />
    <FormError>{mutation.isError
      ? formErrorMessage(mutation.error, t('projectSettings.navigationShortcutError')) : undefined}</FormError>
  </div>
}
