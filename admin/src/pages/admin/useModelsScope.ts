import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import type { ModelsScope } from '../../components/features/inference-models/home/models-home-model'
import { useAdminScope, type AdminScopeSwitch } from '../../components/features/settings/useAdminScope'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { adminScopeOf, type AdminScope } from '../../lib/admin-scope'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { currentTeamScopes, modelScopeOptions } from '../../facades/admin-scope/entitlements'

/**
 * The scope switch of AI models: the organisation and the team the person is
 * working in — teams are wholly independent, so no other team's narrowing is
 * offered — plus a team the address already names, so a team page's doorway
 * still opens.
 */
export const useModelsScope = (): AdminScopeSwitch & {
  isOrganizationAdmin: boolean
  /** The resolved scope in the screens' words, with the team's name. */
  scopeOf: (scope: AdminScope) => ModelsScope
  teamsFailed: boolean
} => {
  const { t } = useTranslation('aiModels')
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const teams = useTeams()
  const [searchParams] = useSearchParams()
  const currentTeamId = me?.context.teamId ?? null
  const requested = adminScopeOf(searchParams.get('scope') ?? '')
  const requestedTeamId = requested.kind === 'team' ? requested.teamId : null
  const options = useMemo(
    () => (teams.data
      ? modelScopeOptions({ isOrganizationAdmin }, currentTeamScopes(teams.data, currentTeamId, requestedTeamId))
      : null),
    [currentTeamId, isOrganizationAdmin, requestedTeamId, teams.data],
  )
  const admin = useAdminScope({
    ariaLabel: t('scopeLabel'),
    failed: teams.isError,
    options,
    preferredTeamId: currentTeamId,
  })
  const scopeOf = (scope: AdminScope): ModelsScope => scope.kind === 'team'
    ? { kind: 'team', teamId: scope.teamId, teamName: teams.data?.find((team) => team.id === scope.teamId)?.name ?? '' }
    : { kind: 'organisation' }
  return { ...admin, isOrganizationAdmin, scopeOf, teamsFailed: teams.isError }
}
