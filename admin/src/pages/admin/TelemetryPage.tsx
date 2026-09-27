import {
  ConnectorTelemetrySection,
  FileTelemetrySection,
  OutcomeTelemetrySection,
  TokenTelemetrySection,
} from '../../components/features/usage/TelemetrySections'
import { useTranslation } from 'react-i18next'
import { OwnerGate } from '../../components/shared/OwnerGate'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOwner } from '../../facades/auth/hooks'

/**
 * Advanced › Telemetry (`/admin/advanced/telemetry`): the token, run-outcome,
 * file and connection breakdowns behind Usage and limits, moved out of it so
 * that page answers "what did we use and what caps it" and this one answers
 * "where exactly did it go". Owner-only; local estimates, never credits.
 */
export const TelemetryPage = () => {
  const { t } = useTranslation('operations')
  // The reads stay disabled for anyone the gate refuses.
  const isOwner = useIsOwner()

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader eyebrow={t('rootPages.advanced')} title={t('telemetry.title')} />
      <OwnerGate>
        <PageBody>
          <TokenTelemetrySection enabled={isOwner} />
          <OutcomeTelemetrySection enabled={isOwner} />
          <FileTelemetrySection enabled={isOwner} />
          <ConnectorTelemetrySection enabled={isOwner} />
        </PageBody>
      </OwnerGate>
    </section>
  )
}
