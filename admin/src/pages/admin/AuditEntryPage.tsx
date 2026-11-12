import { auditLogPath } from '../../components/features/audit/audit-filters'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AuditEntryDetails } from '../../components/features/audit/AuditEntryDetails'
import { auditActionLabel } from '../../components/features/audit/audit-words'
import { OrganizationAdminGate } from '../../components/shared/OrganizationAdminGate'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useAuditEntry } from '../../facades/audit/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

/**
 * Admin › Security › one audit entry (`/admin/security/audit/:entryId`),
 * pushed from a row of the trail. Owner-only like the trail: the header stays
 * on every branch, so a refusal or a missing entry still has its way back.
 */
export const AuditEntryPage = () => {
  const { t } = useTranslation('operations')
  const { entryId } = useParams<{ entryId: string }>()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const entry = useAuditEntry(entryId, isOrganizationAdmin)
  const navigation = usePhoneNavigation()
  const navigate = useOpenRoute()
  // Back pops to the filtered trail the row was opened from; a cold link
  // lands on the trail itself.
  const back = () => {
    if (navigation) navigation.back({ fallback: auditLogPath({}) })
    else void navigate(auditLogPath({}))
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        backLabel={t('audit.backToSecurity')}
        eyebrow={t('audit.title')}
        onBack={back}
        title={entry.data ? auditActionLabel(entry.data.action) : t('audit.entry')}
      />
      <OrganizationAdminGate>
        <PageBody>
          <QueryState
            errorLabel={t('audit.entryLoadFailed')}
            loadingVariant="detail"
            loadingLabel={t('audit.entryLoading')}
            query={entry}
          >
            {() => (entry.data ? <AuditEntryDetails enabled={isOrganizationAdmin} entry={entry.data} /> : null)}
          </QueryState>
        </PageBody>
      </OrganizationAdminGate>
    </section>
  )
}
