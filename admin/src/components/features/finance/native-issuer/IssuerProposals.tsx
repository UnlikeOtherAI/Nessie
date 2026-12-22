import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIssuerProposalSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceKeyValueList, FinanceProposalSection, formatFinanceDateTime } from '../FinanceProposalSection'

export function useIssuerProposals(refresh: () => void) {
  const { t, i18n } = useTranslation('financeNativeIssuer')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const { t: common } = useTranslation('common')
  const [params] = useSearchParams()
  const id = FinanceNativeIdSchema.safeParse(params.get('proposal'))
  const proposals = useFinanceProposalReview({
    key: ['native-issuer-proposals'],
    listPath: '/api/v1/finance/native/issuer/proposals', proposalId: id.data?.toLowerCase(),
    schema: FinanceNativeIssuerProposalSchema, matches: () => true, onCompleted: refresh,
  })
  const describe = (row: NonNullable<typeof proposals.data>[number]) => {
    const issuer = row.operation === 'finance.native.issuer.configure'
    const details: [string, string | number | null | undefined][] = issuer ? (() => {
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
    return { issuer, details }
  }
  return { t, i18n, approval, decision, common, proposals, describe }
}

export function IssuerProposals({ canConfigure, canCreateSeries, refresh }: {
  canConfigure: boolean; canCreateSeries: boolean; refresh: () => void
}) {
  const { t, i18n, approval, decision, common, proposals, describe } = useIssuerProposals(refresh)
  return <FinanceProposalSection
    proposals={proposals}
    errorMessage={() => t('unavailable')}
    loadingMessage={t('loading')}
    retryLabel={common('retry')}
  >
    {rows => rows.map(row => {
      const { issuer, details } = describe(row)
      return <Section key={row.id} title={t(issuer ? 'save' : 'createSeries')}>
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <FinanceKeyValueList
          className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words"
          items={[
            ...details.map(([label, value]) => ({ label, value: value || t('missing'), bdi: true })),
            row.status === 'pending' && { label: decision('expires'), value: formatFinanceDateTime(row.expiresAt, i18n.language) },
          ]}
        />
        {row.status === 'pending' ? <FinanceProposalDecision
          approveLabel={approval('child.approvalGate.approve')}
          canApprove={issuer ? canConfigure : canCreateSeries}
          minHeight={false} saving={proposals.saving} canUse={proposals.canUse}
          decide={choice => { void proposals.decide(row, choice) }}
        /> : null}
      </Section>
    })}
  </FinanceProposalSection>
}
