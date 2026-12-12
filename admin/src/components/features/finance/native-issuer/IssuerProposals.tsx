import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIssuerProposalSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

export function IssuerProposals({ canConfigure, canCreateSeries, refresh }: {
  canConfigure: boolean; canCreateSeries: boolean; refresh: () => void
}) {
  const { t, i18n } = useTranslation('financeNativeIssuer')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const { t: common } = useTranslation('common')
  const [params] = useSearchParams()
  const id = FinanceNativeIdSchema.safeParse(params.get('proposal'))
  const proposals = useFinanceProposalReview({ key: ['native-issuer-proposals'],
    listPath: '/api/v1/finance/native/issuer/proposals', proposalId: id.data?.toLowerCase(),
    schema: FinanceNativeIssuerProposalSchema, matches: () => true, onCompleted: refresh })
  if (!proposals.target && !proposals.data?.length) return null
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  return <>
    {proposals.failure || proposals.isError ? <div className="grid gap-2 justify-items-start">
      <p role="alert">{t('unavailable')}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>
        {common('retry')}
      </button>
    </div> : null}
    {proposals.target && proposals.isLoading ? <p role="status">{t('loading')}</p> : null}
    {proposals.data?.map(row => {
      const issuer = row.operation === 'finance.native.issuer.configure'
      const details = issuer ? (() => {
        const { configuration, commercialProfile } = row.review.command
        const { business } = configuration
        const address = business.postalAddress
        const profile = commercialProfile
        const basis = profile?.ukTaxPointBasis
        const policy = (value: typeof configuration.ruleset) => value && `${value.id} ${value.version}`
        return [
          [t('fields.legalName'), business.legalName],
          [t('fields.address1'), address && [...(address.lines ?? []), address.locality, address.region,
            address.postalCode, address.countryCode].filter(Boolean).join(', ')],
          [t('fields.registrations'), business.registrations.map(item => `${item.scheme} ${item.value}`).join(', ')],
          [t('fields.taxRegistrations'), business.taxRegistrations.map(item => `${item.scheme} ${item.value}`).join(', ')],
          [t('fields.country'), configuration.issuingCountryCode], [t('fields.currency'), configuration.defaultCurrencyCode],
          [t('fields.rules'), policy(configuration.ruleset)],
          [t('countryAndRules'), policy(configuration.retentionPolicy)],
          [t('fields.legalForm'), profile?.legalForm && t(`options.legalForm.${profile.legalForm}`)],
          [t('fields.establishedCountry'), profile?.issuerEstablishedCountryCode],
          [t('fields.territory'), profile?.territory && t(`options.territory.${profile.territory}`)],
          [t('fields.regime'), profile?.regime && t(`options.regime.${profile.regime}`)],
          [t('fields.vatStatus'), profile?.vatStatus && t(`options.vatStatus.${profile.vatStatus}`)],
          [t('fields.vatFrom'), profile?.vatStatusValidFrom],
          [t('fields.vatUntil'), profile?.vatStatusValidThrough ?? (profile?.vatStatusValidThrough === null
            ? t('options.vatEnd.open') : undefined)],
          [t('fields.contact'), profile?.issuerContact], [t('fields.registerEntry'), profile?.czechRegisterEntry],
          [t('fields.ukMethod'), basis?.method && t(`options.ukMethod.${basis.method}`)],
          [t('fields.ukFrom'), basis?.validFrom],
          [t('fields.ukUntil'), basis && (basis.validThrough ?? t('options.ukEnd.open'))],
        ]
      })() : [
        [t('fields.legalName'), row.review.issuerName],
        [t('fields.kind'), t(`options.kind.${row.review.command.kind}`)],
        [t('fields.prefix'), row.review.command.prefix || t('noPrefix')],
        [t('fields.firstNumber'), row.review.command.firstNumber],
      ]
      const title = t(issuer ? 'save' : 'createSeries')
      return <Section key={row.id} title={title}>
        <p role="status">{approval(statusKey[row.status])}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words">
          {details.map(([label, value]) => <div key={label} className="contents">
            <dt>{label}</dt><dd><bdi>{value || t('missing')}</bdi></dd>
          </div>)}
          {row.status === 'pending' ? <>
            <dt>{decision('expires')}</dt><dd>{dates.format(new Date(row.expiresAt))}</dd>
          </> : null}
        </dl>
        {row.status === 'pending' ? <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-primary"
            disabled={proposals.saving || !(issuer ? canConfigure : canCreateSeries) || !proposals.canUse()}
            onClick={() => { void proposals.decide(row, 'approved') }}>{approval('child.approvalGate.approve')}</button>
          <button type="button" className="admin-button admin-button-secondary"
            disabled={proposals.saving || !proposals.canUse()}
            onClick={() => { void proposals.decide(row, 'declined') }}>{decision('decline')}</button>
        </div> : null}
      </Section>
    })}
  </>
}
