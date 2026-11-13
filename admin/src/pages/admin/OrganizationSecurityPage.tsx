import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { AUDIT_FILTER_PARAMS, AUDIT_PAGE_PARAMS } from '../../components/features/audit/audit-filters'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTabParam } from '../../navigation/useTabParam'
import { AuditLogPage } from '../AuditLogPage'
import { OrganizationPairedAgentsPage } from '../settings/OrganizationPairedAgentsPage'
import { KeysPanel } from './KeysPage'
import { OrganizationSsoPage } from './OrganizationSsoPage'

const SECURITY_TABS = ['keys', 'programs', 'sso', 'audit'] as const

// The audit log's filters and its page belong to that tab's list: the
// programs tab has no use for them, and coming back starts the trail afresh.
const TAB_OWNED_PARAMS = [...AUDIT_FILTER_PARAMS, ...AUDIT_PAGE_PARAMS, 'scope', 'status'] as const

/** Organisation Security keeps keys, Nessie MCP, SSO and the audit trail together. */
export const OrganizationSecurityPage = () => {
  const { t } = useTranslation('settings')
  const { t: shellT } = useTranslation('shell')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [activeTab, setActiveTab] = useTabParam('tab', SECURITY_TABS, 'keys', {
    clears: TAB_OWNED_PARAMS,
  })
  const host: SettingsTabHostProps = {
    tabs: (
      <TabBar
        ariaLabel={t('security.sections')}
        items={[{ label: t('secrets.title'), value: 'keys' },
          { label: t('security.nessieMcp'), value: 'programs' },
          ...(isOrganizationAdmin ? [{ label: t('sso.title'), value: 'sso' as const }] : []),
          { label: shellT('adminNav.items.auditLog'), value: 'audit' }]}
        onChange={setActiveTab}
        value={activeTab}
      />
    ),
    title: t('security.title'),
  }

  if (activeTab === 'keys') return <KeysPanel host={host} />
  if (activeTab === 'sso') return <OrganizationSsoPage host={host} />
  return activeTab === 'audit'
    ? <AuditLogPage host={host} />
    : <OrganizationPairedAgentsPage host={host} />
}
