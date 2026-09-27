import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { useAdminScope } from '../../components/features/settings/useAdminScope'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin, useIsOwner } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { SecretsPanel } from '../settings/SecretsPanel'
import { keyScopeOptions } from './scope-entitlements'

/**
 * Keys: the organisation's credentials, which every team and person inherits,
 * and each team's own over them — one page with a scope switch, the same
 * `SecretsPanel` at either level. Saving or revoking a key above a person's own
 * is the owner's, so nobody else is offered a scope here; the keys that reach
 * them are on their own Saved keys page.
 */
export const KeysPage = () => {
  const { t } = useTranslation('operations')
  const isOwner = useIsOwner()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const teams = useTeams()
  const options = useMemo(
    () => (teams.data ? keyScopeOptions({ isOrganizationAdmin, isOwner }, teams.data) : null),
    [isOrganizationAdmin, isOwner, teams.data],
  )
  const { resolution, strip } = useAdminScope({
    ariaLabel: t('adminPages.whoseKeys'),
    failed: teams.isError,
    options,
  })
  const host: SettingsTabHostProps = { eyebrow: t('adminPages.organisation'), tabs: strip, title: t('adminPages.keys') }

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={(
          <div className="grid justify-items-start gap-3">
            <p>
              {t('adminPages.keysRefusal')}
            </p>
            <Link className="admin-button admin-button-secondary admin-button-compact" to="/settings/keys">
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
