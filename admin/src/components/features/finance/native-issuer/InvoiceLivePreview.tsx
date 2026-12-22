import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildMandatoryStatutoryStatements,
  defaultInvoiceLocaleForCountry,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import type { FinanceCurrency } from '@nessie/schemas'
import type { FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'
import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'
import type { IssuerForm } from '../../../../facades/finance-native-issuer/model'
import { buildInvoiceAppearance, buildStatutoryDisclosures } from '../../../../facades/finance-native-issuer/appearance-model'
import { downloadSampleInvoicePdf } from '../../../../facades/finance-native-issuer/branding-api'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { readTeamContentContext } from '../../../../lib/team-content-context'
import { Button } from '../../../primitives/Button'
import { humanTaxRegistrationLabel, previewLocaleWords } from './preview-locales'

type Props = {
  form: IssuerForm
  logoPreviewUrl: string | null
  entityId?: string | null
  canUse: () => boolean
}

const LOGO_HEIGHT_CLASS: Record<IssuerForm['logoSize'], string> = {
  small: 'max-h-8 max-w-28',
  medium: 'max-h-12 max-w-40',
  large: 'max-h-16 max-w-52',
}

const VALID_HEX = /^#[0-9A-Fa-f]{6}$/
export const SAMPLE_ISSUE_DATE = '2026-12-20'

const addDaysIso = (iso: string, days: number): string =>
  new Date(Date.parse(iso + 'T00:00:00.000Z') + Math.max(0, Math.min(365, days)) * 86_400_000).toISOString().slice(0, 10)

export function useInvoicePreview({ form, entityId, canUse }: Omit<Props, 'logoPreviewUrl'>) {
  const { t } = useTranslation('financeNativeIssuer')
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const spec = getFinanceInvoicingJurisdiction(form.country || 'GB') ?? getFinanceInvoicingJurisdiction('GB')!
  const previewLocale = (form.documentLocale
    || defaultInvoiceLocaleForCountry(spec.countryCode)) as FinanceInvoiceLocale
  const w = previewLocaleWords(previewLocale)
  const accent = VALID_HEX.test(form.accentColor.trim()) ? form.accentColor.trim() : '#152235'
  const currency = (form.currency || spec.currency) as FinanceCurrency
  const vatRegistered = form.vatStatus !== 'non_registered'
  const vatRate = vatRegistered ? Number(spec.vat.standardRatePercent) : 0
  const net = 1627.5
  const tax = Math.round(net * vatRate) / 100
  const gross = net + tax
  const numberFmt = new Intl.NumberFormat(previewLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const formatNum = (amount: number) => numberFmt.format(amount)
  const formatAmount = (amount: number) => `${formatNum(amount)} ${currency}`
  const dueDaysNum = Number.parseInt(form.defaultDueDays, 10)
  const sampleDueDate = addDaysIso(SAMPLE_ISSUE_DATE, Number.isFinite(dueDaysNum) ? dueDaysNum : 14)
  const disclosures = buildStatutoryDisclosures(form, form.registerEntry)
  const statements = buildMandatoryStatutoryStatements({
    countryCode: spec.countryCode,
    taxTreatment: vatRegistered ? 'domestic_standard' : 'non_registered_domestic',
    vatStatus: form.vatStatus || (vatRegistered ? 'registered' : 'non_registered'),
    legalForm: form.legalForm || 'eu_private_limited',
    disclosures,
  })
  const cityPostal = spec.countryCode === 'GB' || spec.countryCode === 'IE'
    ? [form.locality, form.postalCode].filter(Boolean).join(' ')
    : [form.postalCode, form.locality].filter(Boolean).join(' ')
  const addressParts = [
    form.address1, form.address2, form.address3, form.address4,
    cityPostal,
    form.region,
    form.addressCountry || spec.countryCode,
  ].filter(Boolean)
  const issuerIds = [
    ...form.registrations.filter(r => r.value.trim()).map(r => `${spec.companyRegister.registrationLabel}: ${r.value.trim()}`),
    ...form.taxRegistrations.filter(r => r.value.trim()).map(
      r => `${humanTaxRegistrationLabel(r.scheme, spec.vat.vatScheme, spec.countryCode)}: ${r.value.trim()}`,
    ),
  ]

  const handleDownloadSample = async () => {
    if (downloading || !canUse()) return
    setDownloading(true)
    setDownloadError('')
    try {
      const appearance = buildInvoiceAppearance(form, form.registerEntry, true)
      const locale = (form.documentLocale || defaultInvoiceLocaleForCountry(spec.countryCode)) as FinanceInvoiceLocale
      const addressLines = [form.address1, form.address2, form.address3, form.address4].filter(v => v.trim() !== '')
      await downloadSampleInvoicePdf(
        {
          countryCode: spec.countryCode as EuUkCountryCode,
          currency,
          locale,
          ...(form.legalName.trim() ? { legalName: form.legalName.trim() } : {}),
          ...(addressLines.length > 0 ? {
            address: {
              lines: addressLines,
              ...(form.locality.trim() ? { locality: form.locality.trim() } : {}),
              ...(form.region.trim() ? { region: form.region.trim() } : {}),
              ...(form.postalCode.trim() ? { postalCode: form.postalCode.trim() } : {}),
              countryCode: (form.addressCountry || spec.countryCode) as EuUkCountryCode,
            },
          } : {}),
          ...(form.registrations.filter(r => r.scheme.trim() && r.value.trim()).length > 0
            ? { registrations: form.registrations.filter(r => r.scheme.trim() && r.value.trim()) }
            : {}),
          ...(form.taxRegistrations.filter(r => r.scheme.trim() && r.value.trim()).length > 0
            ? { taxRegistrations: form.taxRegistrations.filter(r => r.scheme.trim() && r.value.trim()) }
            : {}),
          ...(form.contact.trim() ? { issuerContact: form.contact.trim() } : {}),
          taxTreatment: vatRegistered ? 'domestic_standard' : 'non_registered_domestic',
          legalForm: form.legalForm || 'eu_private_limited',
          appearance: appearance ?? null,
        },
        { entityId, token: readToken?.() ?? null, context: readTeamContentContext(), canUse },
      )
    } catch {
      setDownloadError(t('appearance.previewFailed'))
    } finally {
      setDownloading(false)
    }
  }

  return { t, spec, w, accent, vatRegistered, vatRate, net, tax, gross, formatNum, formatAmount, sampleDueDate,
    statements, addressParts, issuerIds, downloading, downloadError, handleDownloadSample }
}

export function InvoiceLivePreview({ form, logoPreviewUrl, entityId, canUse }: Props) {
  const { t, spec, w, accent, vatRegistered, vatRate, net, tax, gross, formatNum, formatAmount, sampleDueDate,
    statements, addressParts, issuerIds, downloading, downloadError, handleDownloadSample } =
    useInvoicePreview({ form, entityId, canUse })
  const isModern = form.template === 'modern'
  const isExecutive = form.template === 'executive'
  const isMinimal = form.template === 'minimal'
  const logoAlign = form.logoPlacement === 'center' ? 'justify-center'
    : form.logoPlacement === 'right' ? 'justify-end' : 'justify-start'

  return (
    <aside className="grid min-w-0 content-start gap-3 lg:sticky lg:top-4" data-invoice-live-preview>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('appearance.previewTitle')}</h3>
          <p className="text-xs text-[color:var(--tx2)]">
            {t('appearance.previewMeta', { paper: form.paperSize, country: spec.countryCode })}
          </p>
        </div>
        <Button
          compact
          loading={downloading}
          onClick={() => { void handleDownloadSample() }}
          variant="secondary"
        >
          {t('appearance.downloadSamplePdf')}
        </Button>
      </div>
      {downloadError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{downloadError}</p> : null}
      <div
        className="overflow-hidden rounded-lg border border-[color:var(--sep)] bg-white text-[#111827] shadow-sm"
        style={{ fontSize: '11px', lineHeight: 1.4 }}
      >
        {isModern || isExecutive ? <div style={{ height: isExecutive ? 10 : 5, backgroundColor: accent }} /> : null}
        <div
          className="grid gap-3 p-4"
          style={isModern ? { backgroundColor: '#f8fafc', borderBottom: `2px solid ${accent}` } : {
            borderBottom: isMinimal ? '1px solid #e5e7eb' : `2px solid ${accent}`,
          }}
        >
          {logoPreviewUrl ? (
            <div className={`flex ${logoAlign}`}>
              <img
                src={logoPreviewUrl}
                alt={t('appearance.logoAlt')}
                className={`object-contain ${LOGO_HEIGHT_CLASS[form.logoSize]}`}
              />
            </div>
          ) : null}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="grid gap-0.5">
              <div className="text-sm font-bold" style={{ color: accent }}>
                {form.legalName.trim() || t('appearance.sampleBusinessName', { country: spec.countryName })}
              </div>
              {form.tradingName.trim() ? <div className="text-[10px] text-[#4b5563]">{form.tradingName}</div> : null}
              {addressParts.length > 0 ? (
                <div className="text-[10px] text-[#4b5563]">{addressParts.join(', ')}</div>
              ) : null}
              {issuerIds.length > 0 ? (
                <div className="font-mono text-[9px] text-[#4b5563]">{issuerIds.join(' · ')}</div>
              ) : null}
            </div>
            <div className="text-right">
              <div className="text-xs font-bold tracking-wide uppercase" style={{ color: accent }}>
                {w.invoice}
              </div>
              <div className="font-mono text-[10px] text-[#374151]">{`${spec.countryCode}-2026-0001`}</div>
            </div>
          </div>
          {form.headerNote.trim() ? (
            <p className="rounded border-l-2 bg-[#f9fafb] px-2 py-1 text-[10px] text-[#374151]" style={{ borderColor: accent }}>
              {form.headerNote}
            </p>
          ) : null}
        </div>
        <div className="grid gap-3 p-4">
          <div className="grid grid-cols-2 gap-2 text-[10px]">
            <div>
              <div className="font-semibold uppercase text-[#6b7280]">{w.billTo}</div>
              <div className="font-medium">{t('appearance.sampleCustomerName')}</div>
              <div className="text-[#4b5563]">{t('appearance.sampleCustomerAddress', { country: spec.countryCode })}</div>
            </div>
            <div className="text-right">
              <div><span className="text-[#6b7280]">{w.issueDate}:</span> {SAMPLE_ISSUE_DATE}</div>
              <div>
                <span className="text-[#6b7280]">{w.dueDate}:</span> {sampleDueDate}
              </div>
            </div>
          </div>
          <table className="w-full border-collapse text-[10px]">
            <thead>
              <tr style={{ backgroundColor: isMinimal ? 'transparent' : `${accent}14`, borderBottom: `1px solid ${accent}` }}>
                {form.showLineNumbers ? <th className="py-1 text-left font-semibold">#</th> : null}
                <th className="py-1 text-left font-semibold">{w.description}</th>
                <th className="py-1 text-right font-semibold">{w.qty}</th>
                <th className="py-1 text-right font-semibold">{w.unit}</th>
                <th className="py-1 text-right font-semibold">{w.discount}</th>
                <th className="py-1 text-right font-semibold">{w.amount}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[#e5e7eb]">
                {form.showLineNumbers ? <td className="py-1">1</td> : null}
                <td className="py-1">{w.line1}</td>
                <td className="py-1 text-right">10</td>
                <td className="py-1 text-right">{formatNum(120)}</td>
                <td className="py-1 text-right">{form.showDiscountColumn ? '0%' : '—'}</td>
                <td className="py-1 text-right">{formatNum(1200)}</td>
              </tr>
              <tr className="border-b border-[#e5e7eb]">
                {form.showLineNumbers ? <td className="py-1">2</td> : null}
                <td className="py-1">{w.line2}</td>
                <td className="py-1 text-right">1</td>
                <td className="py-1 text-right">{formatNum(450)}</td>
                <td className="py-1 text-right">5%</td>
                <td className="py-1 text-right">{formatNum(427.5)}</td>
              </tr>
            </tbody>
          </table>
          <div className="ml-auto grid w-48 gap-0.5 text-[10px]">
            <div className="flex justify-between gap-2">
              <span className="text-[#4b5563]">{w.net}</span>
              <span className="tabular-nums">{formatAmount(net)}</span>
            </div>
            {vatRegistered ? (
              <div className="flex justify-between gap-2">
                <span className="text-[#4b5563]">{`${w.vat} (${vatRate}%)`}</span>
                <span className="tabular-nums">{formatAmount(tax)}</span>
              </div>
            ) : null}
            <div className="flex justify-between gap-2 border-t pt-1 font-bold" style={{ borderColor: accent, color: accent }}>
              <span>{w.total}</span>
              <span className="tabular-nums">{formatAmount(gross)}</span>
            </div>
          </div>
          {form.showPaymentDetails
            && (form.iban || form.bankName || form.ukSortCode || form.czAccountNumber || form.paymentInstructions) ? (
            <div className="rounded bg-[#f9fafb] p-2 text-[10px]">
              <div className="font-semibold" style={{ color: accent }}>{w.paymentDetails}</div>
              {form.bankAccountHolder ? <div>{form.bankAccountHolder}</div> : null}
              {form.bankName ? <div>{form.bankName}</div> : null}
              {form.iban ? <div className="font-mono">{`${w.iban}: ${form.iban}`}</div> : null}
              {form.bic ? <div className="font-mono">{`${w.bic}: ${form.bic}`}</div> : null}
              {form.ukSortCode ? <div className="font-mono">{`${w.sortCode}: ${form.ukSortCode}`}</div> : null}
              {form.ukAccountNumber ? <div className="font-mono">{`${w.accountNumber}: ${form.ukAccountNumber}`}</div> : null}
              {form.czAccountNumber ? <div className="font-mono">{`${w.accountNumber}: ${form.czAccountNumber}`}</div> : null}
              {form.paymentInstructions ? <div className="mt-1 text-[#4b5563]">{form.paymentInstructions}</div> : null}
            </div>
          ) : null}
          {statements.length > 0 || form.footerNote.trim() ? (
            <div className="grid gap-1 border-t border-[#e5e7eb] pt-2 text-[9px] text-[#4b5563]">
              {statements.slice(0, 4).map((line, index) => <div key={index}>{line}</div>)}
              {form.footerNote.trim() ? <div className="font-medium text-[#374151]">{form.footerNote}</div> : null}
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  )
}
