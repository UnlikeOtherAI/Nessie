import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { useAdminScope } from '../../components/features/settings/useAdminScope'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { SecurityKeysRedirect } from '../settings/SecurityKeysRedirect'
import { SecretsPanel } from '../settings/SecretsPanel'
import { keyScopeOptions } from '../../facades/admin-scope/entitlements'

/**
 * Keys: the organisation's credentials, which every team and person inherits,
 * and each team's own over them — one page with a scope switch, the same
 * `SecretsPanel` at either level. Saving or revoking a key above a person's own
 * is for organisation owners and admins; personal keys are in personal Security.
 */
export const KeysPage = SecurityKeysRedirect

export const KeysPanel = ({ host: parentHost }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('operations')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const teams = useTeams()
  const options = useMemo(
    () => (teams.data ? keyScopeOptions({ isOrganizationAdmin }, teams.data) : null),
    [isOrganizationAdmin, teams.data],
  )
  const { resolution, strip } = useAdminScope({
    ariaLabel: t('adminPages.whoseKeys'),
    failed: teams.isError,
    options,
  })
  const host: SettingsTabHostProps = {
    eyebrow: t('adminPages.organisation'), title: t('adminPages.keys'), ...parentHost,
    tabs: <div className="grid gap-3">{parentHost?.tabs}{strip}</div>,
  }

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={(
          <div className="grid justify-items-start gap-3">
            <p>
              {t('adminPages.keysRefusal')}
            </p>
            <Link className="admin-button admin-button-secondary admin-button-compact" to="/settings/security?tab=keys">
              {t('adminPages.openSavedKeys')}
            </Link>
          </div>
        )}
        resolution={resolution}
        title={t('adminPages.keys')}
      />
    )
  }

  const { option, scope } = resolution
  return scope.kind === 'team' ? (
    <SecretsPanel host={host} key={option.value} scope="team" teamId={scope.teamId} />
  ) : (
    <SecretsPanel host={host} key={option.value} scope="organization" />
  )
}
