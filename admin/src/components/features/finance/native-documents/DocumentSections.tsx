import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeDocument } from '@nessie/schemas'
import type {
  FinanceNativeDocumentArtifacts, FinanceNativeDocumentsReader, NativeDocumentDetailRead, NativeDocumentPoint,
} from '../../../../facades/finance-native-documents/contracts'
import {
  nativeDocumentFailure, nativeDocumentMoney, nativeSnapshot, sameNativeClient, type NativeDocumentFailure,
} from '../../../../facades/finance-native-documents/model'
import { useNativeDocumentAmounts, useNativeDocumentReceipt } from '../../../../facades/finance-native-documents/reads'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { FinanceKeyValueList } from '../FinanceProposalSection'
import { FinanceReadState } from '../FinanceReadState'

export const DocumentState = ({ state, retry }: { state: NativeDocumentFailure; retry?: () => void }) => {
  const { t } = useTranslation('financeNativeDocuments')
  return <FinanceReadState
    className="grid min-w-0 gap-3 [overflow-wrap:anywhere]"
    message={t('states.' + state)}
    role={state === 'pending' ? 'status' : 'alert'}
    retry={retry} retryLabel={t('retry')} minHeight
  />
}

export const DocumentCoverage = ({ point }: { point: NativeDocumentPoint }) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const time = (value: string) => new Intl.DateTimeFormat(i18n.language,
    { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
  return <div className="grid min-w-0 gap-1 text-sm text-[color:var(--tx2)]">
    <p>{t('coverage.recorded')}</p>
    <p>{t('coverage.point', { known: time(point.knownThrough), effective: time(point.effectiveThrough) })}</p>
  </div>
}

export const DocumentAmounts = ({ reader, detail, enabled }: {
  reader: FinanceNativeDocumentsReader; detail: NativeDocumentDetailRead; enabled: boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const query = useNativeDocumentAmounts(reader, detail, enabled)
  const state = query.isError ? nativeDocumentFailure(query.error) : !query.data ? 'pending' : null
  const result = query.data
  const values = result?.kind === 'invoice' ? [
    ['invoice.payments', result.data.balance.activePayments], ['invoice.credits', result.data.balance.activeCredits],
    ['invoice.due', result.data.balance.outstanding],
  ] as const : result?.kind === 'credit' ? [
    ['credit.allocated', result.data.capacity.activeAllocated], ['credit.refunds', result.data.capacity.recordedRefunds],
    ['credit.available', result.data.capacity.available],
  ] as const : []
  return <Section title={t(detail.document.value.kind + '.balance')}>
    {state ? <DocumentState state={state} retry={query.refetch} /> : <FinanceKeyValueList
      variant="cards" className="grid gap-3 sm:grid-cols-3"
      items={values.map(([label, money]) => ({ label: t(label), value: nativeDocumentMoney(money, i18n.language) }))}
    />}
    <p className="text-sm text-[color:var(--tx2)]">{t(detail.document.value.kind + '.balanceNote')}</p>
  </Section>
}

export const DocumentArtifacts = ({ artifacts, detail, canUse }: {
  artifacts?: FinanceNativeDocumentArtifacts; detail: NativeDocumentDetailRead; canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeDocuments')
  const admission = useFinancePageAdmission()
  const scope = admission.identity + detail.document.value.id
  const [attempt, setAttempt] = useState<{ scope: string; state: 'pending' | 'failed' } | null>(null)
  const current = attempt?.scope === scope ? attempt.state : null
  const open = async (format: 'pdf' | 'html') => {
    if (!artifacts || !canUse() || current === 'pending') return
    const document = detail.document.value
    const pending = { scope, state: 'pending' as const }; setAttempt(pending)
    try {
      await artifacts.open({ kind: document.kind, documentId: document.id,
        evidenceHash: document.evidenceHash, snapshot: nativeSnapshot(detail.coverage.point), format }, canUse)
      setAttempt(value => value === pending ? null : value)
    } catch { setAttempt(value => value !== pending ? value : canUse() ? { scope, state: 'failed' } : null) }
  }
  return <Section title={t('artifacts.title')}>
    {artifacts ? <div className="flex min-w-0 flex-wrap gap-3">
      {(artifacts.formats ?? ['pdf', 'html'] as const).map(format => <button type="button" key={format}
        className="admin-button admin-button-secondary admin-button-wrap min-h-11"
        disabled={!canUse() || current === 'pending'} onClick={() => { void open(format) }}>{t('artifacts.' + format)}</button>)}
    </div> : <p>{t('artifacts.unavailable')}</p>}
    {current ? <p role={current === 'failed' ? 'alert' : 'status'}>{t('artifacts.' + current)}</p> : null}
    <p className="text-sm text-[color:var(--tx2)]">{t('artifacts.note')}</p>
  </Section>
}

export const DocumentRecovery = ({ reader, detail, canUse }: {
  reader: FinanceNativeDocumentsReader; detail: NativeDocumentDetailRead; canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeDocuments')
  const [checking, setChecking] = useState(false)
  const document = detail.document.value
  const query = useNativeDocumentReceipt(
    reader, nativeSnapshot(detail.coverage.point), document.operationId, checking && canUse(),
  )
  const receipt = query.data?.receipt
  const matches = !receipt || (receipt.resultId === document.id
    && receipt.action === (document.kind === 'invoice' ? 'invoice.issue' : 'credit.issue'))
  return <Section title={t('recovery.title')}>
    <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      disabled={!canUse()} onClick={() => { if (!canUse()) return; setChecking(true); query.refetch() }}>
      {t('recovery.check')}</button>
    {checking ? query.isError ? <DocumentState state={nativeDocumentFailure(query.error)} />
      : !matches ? <DocumentState state="unavailable" /> : query.data ? <p role="status">
        {t(receipt ? 'recovery.committed' : 'recovery.unknown')}</p> : <DocumentState state="pending" /> : null}
    <p className="text-sm text-[color:var(--tx2)]">{t('recovery.readOnly')}</p>
  </Section>
}

export const DocumentCommercial = ({ document }: { document: FinanceNativeDocument }) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const issuer = document.issuerConfiguration.business
  const customer = document.content.billTo.commercial
  const payer = document.content.payer?.commercial
  const address = customer.address
  const rows = document.calculation.lines.map(line => ({ ...line,
    description: document.content.lines.find(input => input.lineId === line.lineId)?.description.value }))
  const money = (amount: string) =>
    nativeDocumentMoney({ currency: document.calculation.currency, amount }, i18n.language)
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
      {!sameNativeClient(document.economicDebtor, document.association.client) ? <p>{t('associationChanged')}</p> : null}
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
      <FinanceKeyValueList variant="cards" className="grid gap-3 sm:grid-cols-3"
        items={(['netAmount', 'taxAmount', 'grossAmount'] as const).map(field => ({
          label: t('totals.' + field), value: money(document.calculation[field]),
        }))} />
      {document.content.terms ? <p className="whitespace-pre-wrap">{document.content.terms.value}</p> : null}
    </Section>
  </>
}
