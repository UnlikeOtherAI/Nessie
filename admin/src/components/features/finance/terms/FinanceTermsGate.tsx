import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  acceptFinanceTerms,
  collectBrowserSignatureMetadata,
  useFinanceTermsStatus,
  useMarkFinanceTermsAccepted,
  type FinanceTermsSurface,
} from '../../../../facades/finance-terms/api'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Button } from '../../../primitives/Button'
import { Checkbox } from '../../../primitives/Checkbox'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Skeleton } from '../../../primitives/Skeleton'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'

type FinanceTermsGateProps = {
  children: ReactNode
  surface?: FinanceTermsSurface
}

type AcknowledgementState = {
  notFinancialService: boolean
  userResponsibleForVerificationAndFiling: boolean
  aiMakesMistakesHumanReviewRequired: boolean
  liabilityLimitsAndAuditLogConsent: boolean
}

const INITIAL_ACKNOWLEDGEMENTS: AcknowledgementState = {
  notFinancialService: false,
  userResponsibleForVerificationAndFiling: false,
  aiMakesMistakesHumanReviewRequired: false,
  liabilityLimitsAndAuditLogConsent: false,
}

export function FinanceTermsGate({ children, surface = 'web_admin' }: FinanceTermsGateProps) {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const open = useOpenRoute()
  const status = useFinanceTermsStatus(true)
  const markAccepted = useMarkFinanceTermsAccepted()

  const [acks, setAcks] = useState<AcknowledgementState>(INITIAL_ACKNOWLEDGEMENTS)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const leaveFinance = () => {
    void open('/channels', { replace: true })
  }

  if (status.isPending || (!status.data && !status.isError)) {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="finance-terms-loading">
        <ScreenHeader
          title={t('terms.screenTitle')}
          leading={<Icon name="shieldAlert" size="lg" />}
        />
        <PageBody>
          <Skeleton className="p-2" variant="detail" />
        </PageBody>
      </div>
    )
  }

  if (status.isError || !status.data) {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="finance-terms-error">
        <ScreenHeader
          title={t('terms.screenTitle')}
          leading={<Icon name="shieldAlert" size="lg" />}
          onBack={leaveFinance}
        />
        <PageBody>
          <div className="mx-auto grid w-full max-w-2xl gap-4 py-4">
            <Notice padding="lg" radius="lg" role="alert" tone="danger">
              {t('terms.loadError')}
            </Notice>
            <div className="flex flex-wrap gap-3">
              <Button variant="primary" onClick={() => { void status.refetch() }}>
                {t('terms.retry')}
              </Button>
              <Button variant="secondary" onClick={leaveFinance}>
                {t('terms.declineAndLeave')}
              </Button>
            </div>
          </div>
        </PageBody>
      </div>
    )
  }

  if (status.data.accepted) {
    return <>{children}</>
  }

  const currentVersion = status.data.currentVersion
  const authoritativeDoc = status.data.document
  const shortDigest = status.data.termsContentSha256.slice(0, 12)

  const allChecked =
    acks.notFinancialService
    && acks.userResponsibleForVerificationAndFiling
    && acks.aiMakesMistakesHumanReviewRequired
    && acks.liabilityLimitsAndAuditLogConsent

  const handleAccept = async () => {
    if (!allChecked || submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const evidence = await collectBrowserSignatureMetadata()
      const response = await acceptFinanceTerms(api, {
        termsVersion: currentVersion,
        termsContentSha256: authoritativeDoc.contentSha256,
        uiLocale: (i18n.resolvedLanguage || i18n.language || 'en-GB').slice(0, 32),
        clientTimezone: evidence.clientTimezone,
        surface,
        pageUrl: evidence.pageUrl,
        clientMetadata: evidence.clientMetadata,
        acknowledgements: {
          notFinancialService: true,
          userResponsibleForVerificationAndFiling: true,
          aiMakesMistakesHumanReviewRequired: true,
          liabilityLimitsAndAuditLogConsent: true,
        },
      })
      markAccepted(response)
    } catch {
      setSubmitError(t('terms.submitError'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col"
      data-nessie-private
      data-testid="finance-terms-gate"
    >
      <ScreenHeader
        title={t('terms.screenTitle')}
        leading={<Icon name="shieldAlert" size="lg" />}
      />
      <PageBody>
        <article className="mx-auto grid w-full max-w-3xl gap-5 py-2">
          <header className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-[color:var(--tx)]">
                {t('terms.heading')}
              </h1>
              <Pill radius="capsule" size="sm" tone="info">
                {t('terms.versionBadge', { version: currentVersion })}
              </Pill>
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              {t('terms.intro')}
            </p>
          </header>

          <Notice
            data-testid="finance-terms-ai-warning"
            padding="lg"
            radius="lg"
            role="alert"
            tone="warning"
          >
            <div className="flex items-start gap-3">
              <Icon className="mt-0.5 shrink-0" name="shieldAlert" size="md" />
              <div className="grid gap-1">
                <strong className="font-semibold">
                  {t('terms.aiWarningTitle')}
                </strong>
                <p className="leading-relaxed">
                  {t('terms.aiWarningBody')}
                </p>
              </div>
            </div>
          </Notice>

          <section className="grid gap-4 rounded-xl border border-[color:var(--sep)] bg-[color:var(--surface)] p-5">
            <div className="grid gap-1.5">
              <h2 className="text-sm font-semibold text-[color:var(--tx)]">
                {t('terms.sections.notFinancialServiceTitle')}
              </h2>
              <p className="text-sm leading-relaxed text-[color:var(--tx2)]">
                {t('terms.sections.notFinancialServiceBody')}
              </p>
            </div>

            <div className="grid gap-3 border-t border-[color:var(--sep)] pt-4 md:grid-cols-2">
              <div className="grid gap-1.5 rounded-lg border border-[color:var(--sep)] bg-[color:var(--bg)] p-3.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx)]">
                  {t('terms.sections.ukTitle')}
                </h3>
                <p className="text-xs leading-relaxed text-[color:var(--tx2)]">
                  {t('terms.sections.ukBody')}
                </p>
              </div>
              <div className="grid gap-1.5 rounded-lg border border-[color:var(--sep)] bg-[color:var(--bg)] p-3.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx)]">
                  {t('terms.sections.czTitle')}
                </h3>
                <p className="text-xs leading-relaxed text-[color:var(--tx2)]">
                  {t('terms.sections.czBody')}
                </p>
              </div>
            </div>

            <div className="grid gap-1.5 border-t border-[color:var(--sep)] pt-4">
              <h2 className="text-sm font-semibold text-[color:var(--tx)]">
                {t('terms.sections.responsibilityTitle')}
              </h2>
              <p className="text-sm leading-relaxed text-[color:var(--tx2)]">
                {t('terms.sections.responsibilityBody')}
              </p>
            </div>

            <div className="grid gap-1.5 border-t border-[color:var(--sep)] pt-4">
              <h2 className="text-sm font-semibold text-[color:var(--tx)]">
                {t('terms.sections.liabilityTitle')}
              </h2>
              <p className="text-sm leading-relaxed text-[color:var(--tx2)]">
                {t('terms.sections.liabilityBody')}
              </p>
              <p className="text-xs leading-relaxed text-[color:var(--tx3)]">
                {t('terms.sections.statutoryCarveOut')}
              </p>
              <p className="text-sm font-medium text-[color:var(--tx)]">
                {t('terms.sections.optOutNotice')}
              </p>
            </div>
          </section>

          <details
            className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--surface)] p-4"
            data-testid="finance-terms-authoritative-document"
            open
          >
            <summary className="cursor-pointer select-none text-sm font-semibold text-[color:var(--tx)]">
              Authoritative legal terms (exact accepted text)
              <span className="ml-2 font-mono text-xs font-normal text-[color:var(--tx3)]">
                {authoritativeDoc.version} · SHA-256 {shortDigest}…
              </span>
            </summary>
            <div
              className="mt-3 grid gap-3 border-t border-[color:var(--sep)] pt-3"
              lang="en"
            >
              <p className="break-all font-mono text-xs text-[color:var(--tx3)]">
                Effective {authoritativeDoc.effectiveDate} · SHA-256: {authoritativeDoc.contentSha256}
              </p>
              {authoritativeDoc.clauses.map((clause) => (
                <div
                  className="grid gap-1 rounded-lg border border-[color:var(--sep)] bg-[color:var(--bg)] p-3"
                  data-clause-id={clause.id}
                  key={clause.id}
                >
                  <h3 className="text-xs font-semibold text-[color:var(--tx)]">
                    {clause.heading}
                  </h3>
                  <p className="text-xs leading-relaxed text-[color:var(--tx2)]">
                    {clause.body}
                  </p>
                </div>
              ))}
            </div>
          </details>

          <Notice padding="lg" radius="lg" size="sm" tone="info">
            <div className="grid gap-1">
              <strong className="font-semibold">{t('terms.auditNoticeTitle')}</strong>
              <p className="leading-relaxed">
                {t('terms.auditNoticeBody', {
                  version: currentVersion,
                  digest: shortDigest,
                })}
              </p>
            </div>
          </Notice>

          <fieldset className="grid gap-2.5">
            <legend className="mb-1 text-sm font-semibold text-[color:var(--tx)]">
              {t('terms.acknowledgementsHeading')}
            </legend>
            <Checkbox
              checked={acks.notFinancialService}
              disabled={submitting}
              id="finance-terms-ack-not-service"
              label={t('terms.checks.notFinancialService')}
              onChange={(checked) => setAcks((prev) => ({ ...prev, notFinancialService: checked }))}
              target="row"
            />
            <Checkbox
              checked={acks.userResponsibleForVerificationAndFiling}
              disabled={submitting}
              id="finance-terms-ack-responsibility"
              label={t('terms.checks.userResponsibleForVerificationAndFiling')}
              onChange={(checked) => setAcks((prev) => ({
                ...prev,
                userResponsibleForVerificationAndFiling: checked,
              }))}
              target="row"
            />
            <Checkbox
              checked={acks.aiMakesMistakesHumanReviewRequired}
              disabled={submitting}
              id="finance-terms-ack-ai-mistakes"
              label={t('terms.checks.aiMakesMistakesHumanReviewRequired')}
              onChange={(checked) => setAcks((prev) => ({
                ...prev,
                aiMakesMistakesHumanReviewRequired: checked,
              }))}
              target="row"
            />
            <Checkbox
              checked={acks.liabilityLimitsAndAuditLogConsent}
              disabled={submitting}
              id="finance-terms-ack-liability-audit"
              label={t('terms.checks.liabilityLimitsAndAuditLogConsent')}
              onChange={(checked) => setAcks((prev) => ({
                ...prev,
                liabilityLimitsAndAuditLogConsent: checked,
              }))}
              target="row"
            />
          </fieldset>

          {submitError ? (
            <Notice padding="md" radius="md" role="alert" tone="danger">
              {submitError}
            </Notice>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[color:var(--sep)] pt-4">
            <Button
              className="min-h-11"
              data-testid="finance-terms-decline"
              disabled={submitting}
              onClick={leaveFinance}
              variant="secondary"
            >
              {t('terms.declineAndLeave')}
            </Button>
            <Button
              className="min-h-11"
              data-testid="finance-terms-accept"
              disabled={!allChecked || submitting}
              loading={submitting}
              onClick={() => { void handleAccept() }}
              variant="primary"
            >
              {submitting ? t('terms.accepting') : t('terms.acceptAndContinue')}
            </Button>
          </div>
        </article>
      </PageBody>
    </div>
  )
}
