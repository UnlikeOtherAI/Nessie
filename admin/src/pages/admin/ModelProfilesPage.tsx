import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'


import { ModelProfilesScreen } from '../../components/features/inference-models/home/ModelProfilesScreen'
import {
  toDraft, toProfileRow, type ProfileEdit, type ProfileModelOption,
} from '../../components/features/inference-models/home/model-profiles'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import {
  useCuratedProfiles,
  useSaveCuratedProfile,
} from '../../facades/inference-profiles/hooks'
import { useModelTierPlan } from '../../facades/inference-models/tiers'
import { SUPER_USERS_PATH } from '../../layouts/admin-shell/admin-nav-items'

export { toProfileRow }

/**
 * Model profiles (`/admin/advanced/model-profiles`): this organisation's
 * named models for kinds of work, which the Agent Designer pins when it
 * prepares a team of agents. A profile names a model, and only the instance
 * operator names models — so the page is the operator's, opened from Super
 * users. Saving offers a profile; there is no second approval.
 */
export const ModelProfilesPage = () => {
  const { t } = useTranslation('aiModels')
  const navigate = useOpenRoute()
  const isSuperAdmin = useIsSuperAdmin()
  const profiles = useCuratedProfiles(isSuperAdmin)
  // Every model this Nessie can run: the operator's own list, not an organisation's.
  const plan = useModelTierPlan(isSuperAdmin)
  const save = useSaveCuratedProfile()
  const onBack = () => navigate(SUPER_USERS_PATH)

  if (!isSuperAdmin) {
    return (
      <SettingsPanel backLabel={t('profiles.back')} onBack={onBack} title={t('profiles.title')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('profiles.refused')}</p>
      </SettingsPanel>
    )
  }

  if (!profiles.data) {
    return (
      <SettingsPanel backLabel={t('profiles.back')} onBack={onBack} title={t('profiles.title')}>
        <QueryState errorLabel={t('profiles.loadFailed')} loadingLabel={t('profiles.loading')} query={profiles}>
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  const options: ProfileModelOption[] = (plan.data?.choices ?? []).map((model) => ({
    displayName: model.displayName,
    model: model.model,
    provider: model.provider,
    providerDisplayName: model.providerDisplayName,
  }))
  const rows = profiles.data.map((profile) => toProfileRow(profile, options))

  // The profile as the server holds it now, so an edit is written over the latest version.
  const onSave = (edit: ProfileEdit, id?: string) => {
    const profile = id ? profiles.data?.find((candidate) => candidate.id === id) : undefined
    return save.mutateAsync({ ...(profile ? { profile } : {}), draft: toDraft(edit) })
  }

  return (
    <ModelProfilesScreen
      modelQuery={{
        isError: plan.isError || plan.data?.choices === null,
        isLoading: plan.isFetching && !plan.data?.choices,
        refetch: plan.refetch,
      }}
      models={options}
      onBack={onBack}
      onSave={onSave}
      profiles={rows}
    />
  )
}
