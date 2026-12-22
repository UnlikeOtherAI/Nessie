import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'


import { AuditEventList } from '../components/features/audit/AuditEventList'
import { AuditFilters } from '../components/features/audit/AuditFilters'
import { AuditVerificationResult } from '../components/features/audit/AuditVerificationResult'
import { AUDIT_OUTCOME_FILTERS, AUDIT_PAGE_PARAMS, auditQueryParams, hasAuditFilters, readAuditFilters, withAuditFilter, withAuditWhere, withoutAuditFilters } from '../components/features/audit/audit-filters'
import { Icon } from '../components/primitives/icons'
import { FormError } from '../components/shared/FormActions'
import { PageBody, PageFooter, Section } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { SettingsTabHostProps } from '../components/shared/SettingsPanel'
import { OrganizationAdminGate } from '../components/shared/OrganizationAdminGate'
import { downloadAuditExport, useAuditLog, useAuditVerification } from '../facades/audit/hooks'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { useTabParam } from '../navigation/useTabParam'
import { useAuthSession } from '../providers/AuthSessionProvider'

/**
 * Security › Audit log: who did what, whether it worked, when and where — the
 * filters the API already takes, each in the address — every row opening its
 * entry, a copy of what the filters match (Export), and Verify integrity,
 * which answers in a sentence.
 */
export function useAuditPage() {
  const { t } = useTranslation('operations')
  // Still the page's own flag: every read below stays disabled for a
  // non-owner, exactly as before OrganizationAdminGate wrapped the render.
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { token } = useAuthSession()
  const [searchParams] = useSearchParams()
  const [outcome, setOutcome, , updateSearch] = useTabParam('outcome', AUDIT_OUTCOME_FILTERS, 'all', {
    clears: AUDIT_PAGE_PARAMS,
  })
  const filters = readAuditFilters(searchParams, outcome)
  const params = auditQueryParams(filters)
  const rows = useAuditLog(params, isOrganizationAdmin)

  const [verifyRequested, setVerifyRequested] = useState(false)
  const verification = useAuditVerification(isOrganizationAdmin && verifyRequested)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  // Every filter is a replace that carries the entry's state, like a tab: a
  // narrower trail is what this screen shows, not somewhere new to go Back from.
  // A second tap can arrive while the outcome change is still committing. Use
  // the same pending parameters for all filters, including the date pickers.
  const rewrite = (update: (current: URLSearchParams) => URLSearchParams) =>
    updateSearch(current => {
      const next = update(current)
      for (const key of new Set(current.keys())) current.delete(key)
      for (const [key, value] of next) current.append(key, value)
    })

  const verify = () => {
    if (verifyRequested) void verification.refetch()
    else setVerifyRequested(true)
  }

  const exportTrail = async () => {
    setExportError(null)
    setExporting(true)
    try {
      await downloadAuditExport(params, token)
    } catch {
      setExportError(t('audit.exportError'))
    } finally {
      setExporting(false)
    }
  }

  return { verifyRequested, t, isOrganizationAdmin, filters, rows, verification, exporting, exportError,
    verify, exportTrail, rewrite, outcome, setOutcome }
}

export const AuditLogPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t, isOrganizationAdmin, filters, rows, verification, exporting, exportError, verify, exportTrail, rewrite,
    outcome, setOutcome } = useAuditPage()
  return (
    <section className="settings-page flex h-full min-h-0 flex-col">
      {/* The header is always rendered: a refusal is a state of this screen,
          not a screen of its own, so Back never disappears with it. */}
      <ScreenHeader
        eyebrow={host ? host.eyebrow : t('policy.organisation')}
        tabs={host?.tabs}
        title={host?.title ?? t('audit.title')}
      />
      <OrganizationAdminGate>
        <PageBody>
          <div className="settings-panel-content">
            <AuditVerificationResult verification={verification} />
            <FormError>{exportError}</FormError>
            <Section title={t('audit.events')}>
            <AuditFilters
              actions={isOrganizationAdmin ? (
                <>
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    disabled={verification.isFetching} onClick={verify} type="button">
                    <Icon name="security" size="sm" />
                    {verification.isFetching ? t('audit.verifying') : t('audit.verifyIntegrity')}
                  </button>
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    disabled={exporting} onClick={() => void exportTrail()}
                    title={hasAuditFilters(filters) ? t('audit.downloadMatching') : t('audit.downloadAll')}
                    type="button">
                    <Icon name="download" size="sm" />
                    {exporting ? t('audit.exporting') : t('audit.export')}
                  </button>
                </>
              ) : undefined}
              enabled={isOrganizationAdmin}
              filters={filters}
              onChange={(name, value) => rewrite((current) => withAuditFilter(current, name, value))}
              onClear={() => rewrite(withoutAuditFilters)}
              onOutcome={setOutcome}
              onWhere={(where) => rewrite((current) => withAuditWhere(current, where))}
              outcome={outcome}
              total={rows.total}
            />

            <QueryState
              emptyLabel={hasAuditFilters(filters)
                ? t('audit.nothingMatches')
                : t('audit.nothingRecorded')}
              errorLabel={t('audit.loadFailed')}
              isEmpty={rows.items.length === 0}
              loadingLabel={t('audit.loading')}
              query={rows.query}
            >
              {() => (
                <>
                  <AuditEventList entries={rows.items} />

                </>
              )}
            </QueryState>
            </Section>
          </div>
        </PageBody>
      <PageFooter><PaginationFooter {...rows} /></PageFooter>
      </OrganizationAdminGate>
    </section>
  )
}
