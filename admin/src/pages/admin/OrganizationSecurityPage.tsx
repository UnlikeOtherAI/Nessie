import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { AUDIT_FILTER_PARAMS, AUDIT_PAGE_PARAMS } from '../../components/features/audit/audit-filters'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTabParam } from '../../navigation/useTabParam'
import { AuditLogPage } from '../AuditLogPage'
import { OrganizationPairedAgentsPage } from '../settings/OrganizationPairedAgentsPage'
import { OrganizationSsoPage } from './OrganizationSsoPage'

const SECURITY_TABS = ['audit', 'programs', 'sso'] as const

// The audit log's filters and its page belong to that tab's list: the
// programs tab has no use for them, and coming back starts the trail afresh.
const TAB_OWNED_PARAMS = [...AUDIT_FILTER_PARAMS, ...AUDIT_PAGE_PARAMS] as const

/**
 * Admin › Security: what happened (the audit log) and what is holding
 * people's logins (the programs signed in as them, and whether pairing is
 * allowed at all). The page is not owner-only: the audit log keeps its owner
 * gate inside its tab, and an organisation administrator reaches the programs
 * list, Allow pairing and revocation as before — so it is the tab they land on.
 */
export const OrganizationSecurityPage = () => {
  const { t } = useTranslation('settings')
  const { t: shellT } = useTranslation('shell')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [activeTab, setActiveTab] = useTabParam('tab', SECURITY_TABS, isOrganizationAdmin ? 'audit' : 'programs', {
    clears: TAB_OWNED_PARAMS,
  })
  const host: SettingsTabHostProps = {
    tabs: (
      <TabBar
        ariaLabel={t('security.sections')}
        items={[{ label: shellT('adminNav.items.auditLog'), value: 'audit' },
          { label: t('security.programs'), value: 'programs' },
          ...(isOrganizationAdmin ? [{ label: t('sso.title'), value: 'sso' as const }] : [])]}
        onChange={setActiveTab}
        value={activeTab}
      />
    ),
    title: t('security.title'),
  }

  if (activeTab === 'sso') return <OrganizationSsoPage host={host} />
  return activeTab === 'audit'
    ? <AuditLogPage host={host} />
    : <OrganizationPairedAgentsPage host={host} />
}
