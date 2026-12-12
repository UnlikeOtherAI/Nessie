import { useTranslation } from 'react-i18next'
import type { NativeActionContext, NativeActionReview } from '../../../../facades/finance-native-actions/contracts'
import { invoiceFieldGroups, creditFieldGroups } from '../../../../facades/finance-native-actions/fields'
import type { NativeActionBuffer } from '../../../../facades/finance-native-actions/model'
import { Section } from '../../../shared/PageBody'
import { FinanceKeyValueList } from '../FinanceProposalSection'

export const NativePartiesSummary = ({ context }: { context: NativeActionContext }) => {
  const { t } = useTranslation('financeNativeActions')
  const content = context.kind === 'invoice' ? context.draft.content : context.original.content
  return <FinanceKeyValueList
    className="grid min-w-0 gap-3 sm:grid-cols-3"
    items={[
      { label: t('issuer'), value: context.issuer.configuration.business.legalName ?? t('notRecorded') },
      { label: t('billTo'), value: content.billTo.commercial.legalName?.value ?? t('notRecorded') },
      { label: t('payer'), value: content.payer?.commercial.legalName?.value ?? t('notRecorded') },
    ]}
    variant="grid"
  />
}
export const NativeReviewSummary = ({ context, review, buffer }: {
  context: NativeActionContext; review: NativeActionReview; buffer: NativeActionBuffer
}) => {
  const { t } = useTranslation('financeNativeActions')
  const calculation = review.calculation
  const choices = [...invoiceFieldGroups.flat(), ...creditFieldGroups.flat()].filter(field => field.options)
  const content = context.kind === 'invoice' ? context.draft.content : context.original.content
  return <div className="grid min-w-0 gap-6">
    <NativePartiesSummary context={context} />
    <p>{t('immutableCommercial')}</p>
    {context.kind === 'credit' ? <p>{t('originalInvoice', { number: context.original.number })}</p>
      : <p>{t('savedRevision', { revision: context.draft.revision })}</p>}
    <FinanceKeyValueList
      items={[
        { label: t('fields.issueDate'), value: review.kind === 'credit' ? review.command.issueDate : content.issueDate?.value ?? t('notRecorded') },
        { label: t('dueDate'), value: content.dueDate?.value ?? t('notRecorded') },
      ]}
      variant="grid"
    />
    <NativeIssuerFacts context={context} />
    {calculation ? <Section title={t('reviewAmounts')}>
      {calculation.lines.map(line => <div key={line.lineId} className="grid min-w-0 gap-1">
        <p className="break-words font-medium">{content.lines.find(row => row.lineId === line.lineId)?.description.value
          ?? t('notRecorded')}</p>
        <p>{t('reviewQuantity', { quantity: content.lines.find(row => row.lineId === line.lineId)?.quantity.value
          ?? t('notRecorded') })}</p>
        <p>{t('lineNetGross', { currency: calculation.currency, net: line.netAmount, gross: line.grossAmount })}</p>
      </div>)}
      <FinanceKeyValueList items={(['netAmount', 'taxAmount', 'grossAmount'] as const).map(key => ({
        label: t(key), value: `${calculation.currency} ${calculation[key]}`,
      }))} />
    </Section> : review.kind === 'credit' ? <Section title={t('enteredReductions')}>
      {review.command.lines.map(line => <div key={line.lineId} className="grid gap-1">
        <p>{content.lines.find(row => row.lineId === line.lineId)?.description.value ?? t('notRecorded')}</p>
        <p>{t('reductionNet')}: {content.currency?.value} {line.netAmount}</p>
        <p>{t('reviewQuantity', { quantity: line.quantity })}</p>
      </div>)}
      <p>{t('creditEvaluationPending')}</p>
    </Section> : null}
    <Section title={t('reviewFacts')}>
      <FinanceKeyValueList
        items={Object.entries(buffer.fields).filter(([key]) => key !== 'seriesId').map(([key, value]) => ({
          key, label: t('fields.' + key),
          value: value ? choices.some(field => field.key === key) ? t('options.' + value) : value : t('notRecorded'),
        }))}
        variant="grid"
      />
    </Section>
    <p>{t('noCustomerAvailability')}</p>
    {review.kind === 'credit' ? <p>{t('recognitionPending')}</p> : null}
  </div>
}

export const NativeIssuerFacts = ({ context }: { context: NativeActionContext }) => {
  const { t } = useTranslation('financeNativeActions')
  const profile = context.issuer.commercialProfile
  const keys = ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus',
    'vatStatusValidFrom', 'vatStatusValidThrough', 'issuerContact', 'czechRegisterEntry'] as const
  return <Section title={t('issuerFacts')} description={t('issuerFactsHint')}>
    <FinanceKeyValueList
      items={keys.map(key => {
        const value = profile?.[key]
        return {
          key, label: t('fields.' + key),
          value: value ? ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus'].includes(key)
            ? t('options.' + value) : value : t('notRecorded'),
        }
      })}
      variant="grid"
    />
    {context.issuer.configuration.issuingCountryCode === 'GB'
      ? <p>{t(profile?.ukTaxPointBasis ? 'datedTaxPointRecorded' : 'datedTaxPointMissing')}</p>
      : context.issuer.configuration.issuingCountryCode === 'CZ' ? <p>{t('responsibilityAdmission')}</p> : null}
  </Section>
}
