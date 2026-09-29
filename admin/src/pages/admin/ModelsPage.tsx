import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ModelAvailabilitySettings } from '../../components/features/inference-models/ModelAvailabilitySettings'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { useAdminScope } from '../../components/features/settings/useAdminScope'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { modelScopeOptions } from './scope-entitlements'

// The catalogue's page belongs to the scope it was read at.
const CATALOGUE_PAGE_PARAMS = ['cursor', 'direction', 'page'] as const

/**
 * AI models: which of the deployment's models the organisation offers for new
 * selections, and how each team narrows that — one page with a scope switch
 * rather than a copy on every team's page. Each scope also carries its policy
 * for AI models on people's own computers.
 *
 * Organisation owners and admins can choose either the organisation or any
 * team scope. Both use the same catalogue and test controls.
 */
export const ModelsPage = () => {
  const { t } = useTranslation('operations')
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const teams = useTeams()
  const options = useMemo(
    () => (teams.data ? modelScopeOptions({ isOrganizationAdmin }, teams.data) : null),
    [isOrganizationAdmin, teams.data],
  )
  const { resolution, strip } = useAdminScope({
    ariaLabel: t('adminPages.whoseModels'),
    clears: CATALOGUE_PAGE_PARAMS,
    failed: teams.isError,
    options,
    preferredTeamId: me?.context.teamId ?? null,
  })
  const host: SettingsTabHostProps = { eyebrow: t('adminPages.organisation'), tabs: strip, title: t('adminPages.models') }

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={t('adminPages.modelsRefusal')}
        resolution={resolution}
        title={t('adminPages.models')}
      />
    )
  }

  const { option, scope } = resolution
  return (
    <ModelAvailabilitySettings
      host={host}
      // A scope is a different list: its test results, its pending switch and
      // its messages belong to the list they were made in.
      key={option.value}
      {...(scope.kind === 'team' ? { teamId: scope.teamId } : {})}
      {...(isOrganizationAdmin
        ? {}
        : { testUnavailableReason: t('adminPages.modelTestRefusal') })}
    />
  )
}
