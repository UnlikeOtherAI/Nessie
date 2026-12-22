import { useTranslation } from 'react-i18next'
import { getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { Pill } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { FinanceKeyValueList } from '../FinanceProposalSection'
import { humanVatLabel } from './preview-locales'

export function useIssuerJurisdiction(countryCode: string) {
  const { t } = useTranslation('financeNativeIssuer')
  const spec = countryCode ? getFinanceInvoicingJurisdiction(countryCode) : null
  if (!spec) return null

  const allReduced = [
    ...spec.vat.reducedRatePercents,
    ...(spec.vat.datedReducedRates ?? []).map(item => `${item.ratePercent}% (${item.effectiveFrom})`),
  ]
  const reduced = allReduced.length > 0
    ? allReduced.map(rate => (rate.includes('%') ? rate : `${rate}%`)).join(', ')
    : t('jurisdiction.none')

  const pdfAllowed = spec.eInvoicing2026.pdfIssuePermitted.domesticB2bVat
    && spec.eInvoicing2026.domesticB2bStatus === 'pdf_permitted_with_consent'
  const eInvTone: 'outline' | 'warning' = pdfAllowed ? 'outline' : 'warning'
  const eInvBadge = pdfAllowed
    ? t('jurisdiction.eInvoicingPdfAllowed')
    : t('jurisdiction.eInvoicingMandate')
  const minRetentionYears = Math.max(spec.retention.accountingYears, spec.retention.vatYears)
  const vatActCitation = spec.statutorySources[0]?.citation ?? spec.retention.statutoryBasis

  const items = [
    { label: t('jurisdiction.currency'), value: spec.currency },
    { label: t('jurisdiction.standardVat'), value: `${spec.vat.standardRatePercent}%` },
    { label: t('jurisdiction.reducedVat'), value: reduced },
    { label: t('jurisdiction.vatIdentifier'), value: `${humanVatLabel(spec.countryCode)} (e.g. ${spec.vat.vatExample})` },
    { label: t('jurisdiction.register'), value: `${spec.companyRegister.registrationLabel} (e.g. ${spec.companyRegister.registrationExample})` },
    {
      label: t('jurisdiction.retention'),
      value: t('jurisdiction.retentionYears', { years: minRetentionYears }),
    },
  ]
  const basis = t('jurisdiction.legalBasis', {
          vatAct: vatActCitation,
          deadline: spec.issueDeadline.ruleSummary.replace(/\.+$/, ''),
          fx: spec.vat.fxSourceLabel,
        })
  return { t, spec, items, basis, eInvBadge, eInvTone }
}

export function IssuerJurisdictionCard({ countryCode }: { countryCode: string }) {
  const model = useIssuerJurisdiction(countryCode)
  if (!model) return null
  const { t, spec, items, basis, eInvBadge, eInvTone } = model
  return (
    <section
      className="admin-card grid min-w-0 gap-3 p-4"
      data-finance-jurisdiction-card={spec.countryCode}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CountryFlag country={spec.countryCode} />
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">
            {t('jurisdiction.title', { country: spec.countryName, code: spec.countryCode })}
          </h3>
        </div>
        <Pill radius="chip" size="sm" tone={eInvTone}>{eInvBadge}</Pill>
      </div>
      <FinanceKeyValueList
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        variant="grid"
        items={items}
      />
      <p className="text-sm text-[color:var(--tx2)]">{spec.eInvoicing2026.effectiveNote}</p>
      <p className="text-xs text-[color:var(--tx3)]">
        {basis}
      </p>
    </section>
  )
}
