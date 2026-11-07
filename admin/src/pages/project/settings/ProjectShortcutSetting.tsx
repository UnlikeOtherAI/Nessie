import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/auth-session-context'
import { useUpdatePreferences } from '../../../facades/auth/hooks'
import { SwitchRow } from '../../../components/shared/SwitchRow'
import { FormError } from '../../../components/shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'

/** Personal navigation does not require permission to edit the shared project. */
export const ProjectShortcutSetting = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('projects')
  const { me } = useAuthSession()
  const mutation = useUpdatePreferences()
  const ids = (mutation.isPending ? mutation.variables?.navigationProjects : undefined)
    ?? me?.user.preferences?.navigationProjects ?? []
  const checked = ids.includes(projectId)
  return <div>
    <SwitchRow checked={checked} disabled={mutation.isPending || (!checked && ids.length >= 20)}
      label={t('projectSettings.navigationShortcut')}
      onChange={enabled => mutation.mutate({ navigationProjects: enabled
        ? [...ids, projectId] : ids.filter(id => id !== projectId) })} />
    <FormError>{mutation.isError
      ? formErrorMessage(mutation.error, t('projectSettings.navigationShortcutError')) : undefined}</FormError>
  </div>
}
