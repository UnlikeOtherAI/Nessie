import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/auth-session-context'
import { useNavigationSections } from '../../../facades/auth/navigation-sections'
import { NAV_ITEMS } from '../../../navigation/nav-items'
import { SwitchRow } from '../../../components/shared/SwitchRow'
import { FormError } from '../../../components/shared/FormActions'
import { useProjects } from '../../../facades/projects/hooks'

/** Personal navigation does not require permission to edit the shared project. */
export const ProjectShortcutSetting = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('projects')
  const { me } = useAuthSession()
  const navigation = useNavigationSections()
  const { data: projects = [] } = useProjects()
  const teamId = me?.context.teamId
  const ids = (navigation.order ?? NAV_ITEMS.map(item => item.id)).filter(id =>
    !id.startsWith('project:') || projects.some(project => `project:${project.id}` === id && !project.archivedAt))
  const shortcut = `project:${projectId}` as const
  const checked = ids.includes(shortcut)
  const full = !checked && ids.length >= 80
  return <div>
    <SwitchRow checked={checked} disabled={!teamId || navigation.saving || full}
      description={full ? t('projectSettings.navigationShortcutLimit') : undefined}
      label={t('projectSettings.navigationShortcut')}
      onChange={enabled => {
        if (!teamId) return
        navigation.save(enabled ? [...ids.slice(0, 2), shortcut, ...ids.slice(2)] : ids.filter(id => id !== shortcut))
      }} />
    <FormError>{navigation.error ? t('projectSettings.navigationShortcutError') : undefined}</FormError>
  </div>
}
