import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { FormError } from '../../components/shared/FormActions'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { useOpenOrganizationSso, useOrganizationSso } from '../../facades/organization/sso'

export const OrganizationSsoPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('settings')
  const allowed = useIsOrganizationAdmin()
  const organization = useCurrentOrganization()
  const status = useOrganizationSso()
  const open = useOpenOrganizationSso()
  return <SettingsPanel host={host} title={t('sso.title')}>
    <SettingsGroup title={t('sso.title')} description={organization.data?.name
      ? t('sso.organization', { name: organization.data.name }) : undefined}>
    {!allowed ? <p>{t('organization.adminOnlyPage')}</p> : <QueryState query={status}
      loadingLabel={t('sso.loading')} errorLabel={t('sso.unavailable')}>
      {() => status.data ? <div className="settings-content-stack" data-testid="organization-sso">
          {status.data.mode === 'local' ? <p className="p-4 text-sm text-[color:var(--tx2)]">{t('sso.local')}</p> : <>
            <SettingsRow title={t('sso.connectionTitle')} description={t('sso.uoaHome')}>
              {status.data.canManage ? <button className="admin-button admin-button-primary" type="button"
                disabled={open.isPending}
                onClick={() => open.mutate()}>{t(open.isPending ? 'sso.opening' : 'sso.manage')}</button> : null}
            </SettingsRow>
            {!status.data.canManage && <p className="p-4 text-sm text-[color:var(--tx2)]">{t('sso.ownerManages')}</p>}
            {status.data.connections.length === 0 ? <p className="p-4 text-sm text-[color:var(--tx2)]">{t('sso.empty')}</p>
              : status.data.connections.map((connection) => <SettingsRow key={connection.id}
                title={connection.displayName}
                description={t(`sso.states.${connection.status}`)}>{null}</SettingsRow>)}
            <SettingsRow title={t('sso.requiredTitle')}
              description={t(`sso.enforcement.${status.data.enforcement}`)}>{null}</SettingsRow>
          </>}
      </div> : null}
    </QueryState>}
    </SettingsGroup>
    <FormError>{open.isError ? t(open.error instanceof ApiClientError
      && open.error.code === 'SSO_MANAGEMENT_REAUTH_REQUIRED' ? 'sso.reauthRequired' : 'sso.openFailed') : null}</FormError>
  </SettingsPanel>
}
