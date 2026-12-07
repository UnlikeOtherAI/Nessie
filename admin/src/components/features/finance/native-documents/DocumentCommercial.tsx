import '../finance-controls.css'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeDocument } from '@nessie/schemas'
import { sameNativeClient, nativeDocumentMoney } from '../../../../facades/finance-native-documents/model'
import { Section } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'

export const DocumentCommercial = ({ document }: { document: FinanceNativeDocument }) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const issuer = document.issuerConfiguration.business
  const customer = document.content.billTo.commercial
  const payer = document.content.payer?.commercial
  const address = customer.address
  const rows = document.calculation.lines.map(line => ({ ...line,
    description: document.content.lines.find(input => input.lineId === line.lineId)?.description.value }))
  const money = (amount: string) => nativeDocumentMoney({
    currency: document.calculation.currency, amount }, i18n.language)
  return <>
    <Section title={t('commercial')}>
      <p className="text-sm text-[color:var(--tx2)]">{t('historical')}</p>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div><dt className="text-sm text-[color:var(--tx2)]">{t('issuer')}</dt>
          <dd>{issuer.legalName ?? t('missingName')}</dd>
          {issuer.postalAddress ? <dd>{[...(issuer.postalAddress.lines ?? []), issuer.postalAddress.locality,
            issuer.postalAddress.region, issuer.postalAddress.postalCode, issuer.postalAddress.countryCode]
            .filter(Boolean).join(', ')}</dd> : null}
          {issuer.registrations.map(registration => <dd key={registration.scheme + registration.value}>
            {registration.scheme + ': ' + registration.value}</dd>)}
          {issuer.taxRegistrations.map(registration => <dd key={registration.scheme + registration.value}>
            {registration.scheme + ': ' + registration.value}</dd>)}
        </div>
        <div><dt className="text-sm text-[color:var(--tx2)]">{t('customer')}</dt>
          <dd>{customer.legalName?.value ?? t('missingName')}</dd>
          {address ? <dd>{[...address.lines.map(line => line.value), address.locality?.value, address.region?.value,
            address.postalCode?.value, address.countryCode.value].filter(Boolean).join(', ')}</dd> : null}
          {customer.registration ? <dd>{t('registration', { value: customer.registration.value })}</dd> : null}
          {customer.taxIdentifier ? <dd>{t('taxIdentifier', { value: customer.taxIdentifier.value })}</dd> : null}
        </div>
        {payer ? <div><dt className="text-sm text-[color:var(--tx2)]">{t('documentPayer')}</dt>
          <dd>{payer.legalName?.value ?? t('missingName')}</dd>
          <dd className="text-sm text-[color:var(--tx2)]">{t('payerNote')}</dd></div> : null}
      </dl>
      {!sameNativeClient(document.economicDebtor, document.association.client)
        ? <p>{t('associationChanged')}</p> : null}
    </Section>
    <Section title={t('lines')}>
      {document.kind === 'credit' ? <p className="text-sm text-[color:var(--tx2)]">{t('credit.lineNote')}</p> : null}
      <DataTable viewportClassName="finance-table" expandable={false} label={t('lines')} rows={rows} rowKey={line => line.lineId} layout="fixed" stackBelowSm
        columns={[
          { key: 'description', header: t('description'), render: line => line.description ?? t('missingDescription') },
          { key: 'net', align: 'right', header: t('net'), render: line => money(line.netAmount) },
          { key: 'tax', align: 'right', header: t('tax'), render: line => line.taxComponents.length
            ? line.taxComponents.map(component => <div key={component.componentId}>{money(component.amount)}</div>) : t('noTax') },
          { key: 'gross', align: 'right', header: t(document.kind + '.gross'), render: line => money(line.grossAmount) },
        ]} />
      <dl className="grid gap-3 sm:grid-cols-3">
        {(['netAmount', 'taxAmount', 'grossAmount'] as const).map(field => <div key={field}>
          <dt className="text-sm text-[color:var(--tx2)]">{t('totals.' + field)}</dt>
          <dd className="tabular-nums">{money(document.calculation[field])}</dd>
        </div>)}
      </dl>
      {document.content.terms ? <p className="whitespace-pre-wrap">{document.content.terms.value}</p> : null}
    </Section>
  </>
}
