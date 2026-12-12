import {
  ConnectorTelemetrySection,
  FileTelemetrySection,
  OutcomeTelemetrySection,
  TokenTelemetrySection,
} from '../../components/features/usage/TelemetrySections'
import { useTranslation } from 'react-i18next'
import { SuperAdminGate, useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'

/**
 * Advanced › Telemetry (`/admin/advanced/telemetry`): the token, run-outcome,
 * file and connection breakdowns for verified instance operators. Customer
 * billing and credit budgets use UOA's separate authoritative projections.
 */
export const TelemetryPage = () => {
  const { t } = useTranslation('operations')
  // The reads stay disabled for anyone the gate refuses.
  const isSuperAdmin = useIsSuperAdmin()

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader eyebrow={t('rootPages.advanced')} title={t('telemetry.title')} />
      <SuperAdminGate>
        <PageBody>
          <TokenTelemetrySection enabled={isSuperAdmin} />
          <OutcomeTelemetrySection enabled={isSuperAdmin} />
          <FileTelemetrySection enabled={isSuperAdmin} />
          <ConnectorTelemetrySection enabled={isSuperAdmin} />
        </PageBody>
      </SuperAdminGate>
    </section>
  )
}
