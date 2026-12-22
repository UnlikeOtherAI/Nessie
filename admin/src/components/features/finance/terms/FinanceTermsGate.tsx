import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  acceptFinanceTerms,
  collectAcceptanceContext,
  useFinanceTermsStatus,
  useMarkFinanceTermsAccepted,
  type FinanceTermsSurface,
} from '../../../../facades/finance-terms/api'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { OverlayPortal } from '../../../overlays/OverlayPortal'
import { useOverlay } from '../../../overlays/useOverlay'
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
  liabilityLimitsAccepted: boolean
}

const INITIAL_ACKNOWLEDGEMENTS: AcknowledgementState = {
  notFinancialService: false,
  userResponsibleForVerificationAndFiling: false,
  aiMakesMistakesHumanReviewRequired: false,
  liabilityLimitsAccepted: false,
}

const SCROLL_BOTTOM_TOLERANCE_PX = 24

export function useFinanceConsent(surface: FinanceTermsSurface = 'web_admin') {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const open = useOpenRoute()
  const activeLocale = i18n.resolvedLanguage || i18n.language || 'en-GB'
  const status = useFinanceTermsStatus(true, activeLocale)
  const markAccepted = useMarkFinanceTermsAccepted(activeLocale)

  const [acks, setAcks] = useState<AcknowledgementState>(INITIAL_ACKNOWLEDGEMENTS)
  const [scrolledToEnd, setScrolledToEnd] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const leaveFinance = useCallback(() => {
    void open('/channels', { replace: true })
  }, [open])

  const pending = useRef(false)
  const document = status.data?.document.contentSha256
  const [reviewed, review] = useState(document)
  if (document !== reviewed) {
    review(document)
    setAcks(INITIAL_ACKNOWLEDGEMENTS)
    setScrolledToEnd(false)
    setSubmitError(null)
  }
  const allChecked =
    acks.notFinancialService
    && acks.userResponsibleForVerificationAndFiling
    && acks.aiMakesMistakesHumanReviewRequired
    && acks.liabilityLimitsAccepted

  const canAccept = scrolledToEnd && allChecked && !submitting

  const handleAccept = async () => {
    if (!canAccept || pending.current || status.isError || !status.data || status.data.accepted) return
    const { currentVersion, document: authoritativeDoc } = status.data
    pending.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
      const ctx = collectAcceptanceContext()
      const response = await acceptFinanceTerms(api, {
        termsVersion: currentVersion,
        termsLanguage: authoritativeDoc.language,
        termsContentSha256: authoritativeDoc.contentSha256,
        uiLocale: activeLocale.slice(0, 32),
        clientTimezone: ctx.clientTimezone,
        surface,
        pageUrl: ctx.pagePath,
        scrolledToEnd,
        clientMetadata: {
          scrolledToEnd,
          termsLanguage: authoritativeDoc.language,
        },
        acknowledgements: {
          notFinancialService: true,
          userResponsibleForVerificationAndFiling: true,
          aiMakesMistakesHumanReviewRequired: true,
          liabilityLimitsAccepted: true,
        },
      })
      markAccepted(response)
    } catch {
      setSubmitError(t('terms.submitError'))
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  return { t, status, acks, setAcks, scrolledToEnd, setScrolledToEnd, submitting, submitError,
    leaveFinance, canAccept, handleAccept }
}

export function FinanceTermsGate({ children, surface = 'web_admin' }: FinanceTermsGateProps) {
  const { t, status, acks, setAcks, scrolledToEnd, setScrolledToEnd, submitting, submitError,
    leaveFinance, canAccept, handleAccept } = useFinanceConsent(surface)
  const clausesRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const checkScrollCompletion = useCallback(() => {
    const el = scrollRef.current
    const clauses = clausesRef.current
    if (!el || !clauses || !el.clientHeight || !clauses.offsetHeight) return
    if (clauses.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + SCROLL_BOTTOM_TOLERANCE_PX) {
      setScrolledToEnd(true)
    }
  }, [setScrolledToEnd])

  const showModal = Boolean(!status.isPending && !status.isError && status.data && !status.data.accepted)

  const overlay = useOverlay({
    id: useId(),
    kind: 'modal',
    label: t('terms.declineAndLeave'),
    open: showModal,
    onClose: leaveFinance,
    dismissDisabled: submitting,
    initialFocusRef: scrollRef,
  })

  useEffect(() => {
    if (!showModal) return
    const raf = window.requestAnimationFrame(checkScrollCompletion)
    return () => window.cancelAnimationFrame(raf)
  }, [showModal, status.data?.document.contentSha256, checkScrollCompletion])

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
  const shortDigest = authoritativeDoc.contentSha256.slice(0, 12)

  return (
    <OverlayPortal>
      <div
        {...overlay.scrimProps}
        className="fixed inset-0 flex items-center justify-center bg-[color:var(--scrim-strong)] p-3 sm:p-6"
        data-nessie-private
        data-testid="finance-terms-gate"
        style={overlay.layerStyle}
      >
        <div
          aria-describedby="finance-terms-top-summary"
          aria-labelledby="finance-terms-modal-title"
          aria-modal="true"
          className="flex max-h-[min(92dvh,100%)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-2xl"
          data-testid="finance-terms-modal"
          ref={overlay.panelRef}
          role="dialog"
          tabIndex={-1}
        >
          {/* Fixed Top Header + First Summary Paragraph above scrolling T&Cs */}
          <header className="grid max-h-[35dvh] shrink-0 gap-3 overflow-y-auto border-b border-[color:var(--sep)] bg-[color:var(--panel)] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Icon name="shieldAlert" size="md" />
                <h1
                  className="text-lg font-semibold text-[color:var(--tx)]"
                  id="finance-terms-modal-title"
                >
                  {t('terms.heading')}
                </h1>
              </div>
              <div className="flex items-center gap-2">
                <Pill radius="capsule" size="sm" tone="info">
                  {t('terms.versionBadge', { version: currentVersion })}
                </Pill>
                <span className="font-mono text-xs text-[color:var(--tx3)]">
                  {authoritativeDoc.language.toUpperCase()} · {shortDigest}…
                </span>
              </div>
            </div>

            <Notice
              data-testid="finance-terms-top-summary"
              padding="md"
              radius="lg"
              tone="warning"
            >
              <p
                className="text-sm leading-relaxed text-[color:var(--tx)]"
                id="finance-terms-top-summary"
              >
                {authoritativeDoc.topSummary}
              </p>
            </Notice>
          </header>

          {/* Keyboard-focusable, labelled Scrolling T&Cs Container (normal body text size) */}
          <div
            aria-label={t('terms.scrollRegionLabel')}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
            data-testid="finance-terms-scroll-container"
            onScroll={checkScrollCompletion}
            ref={scrollRef}
            role="region"
            tabIndex={0}
          >
            <div className="grid gap-4" lang={authoritativeDoc.language} ref={clausesRef}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--sep)] pb-2 text-xs text-[color:var(--tx3)]">
                <span className="font-medium text-[color:var(--tx2)]">
                  {t('terms.fullTermsHeading')}
                </span>
                <span className="break-all font-mono">
                  {t('terms.documentDigest', {
                    date: authoritativeDoc.effectiveDate, hash: authoritativeDoc.contentSha256,
                  })}
                </span>
              </div>

              {authoritativeDoc.clauses.map((clause) => (
                <section
                  className="grid gap-1.5 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-4"
                  data-clause-id={clause.id}
                  key={clause.id}
                >
                  <h2 className="text-sm font-semibold text-[color:var(--tx)]">
                    {clause.heading}
                  </h2>
                  <p className="text-sm leading-relaxed text-[color:var(--tx2)]">
                    {clause.body}
                  </p>
                </section>
              ))}
            </div>

            {/* Keep all four statements reachable on small screens and at large text sizes. */}
            <fieldset className="mt-5 grid min-w-0 gap-2">
              <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx2)]">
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
                checked={acks.liabilityLimitsAccepted}
                disabled={submitting}
                id="finance-terms-ack-liability"
                label={t('terms.checks.liabilityLimitsAccepted')}
                onChange={(checked) => setAcks((prev) => ({
                  ...prev,
                  liabilityLimitsAccepted: checked,
                }))}
                target="row"
              />
            </fieldset>
          </div>
          <footer className="grid shrink-0 gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-5 py-3">
            {!scrolledToEnd ? (
              <p
                className="text-xs font-medium text-[color:var(--tx2)]"
                data-testid="finance-terms-scroll-hint"
              >
                {t('terms.scrollToBottomHint')}
              </p>
            ) : null}

            {submitError ? (
              <Notice padding="md" radius="md" role="alert" tone="danger">
                {submitError}
              </Notice>
            ) : null}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <Button
                className="min-h-11 w-full"
                wrap
                data-testid="finance-terms-decline"
                disabled={submitting}
                onClick={leaveFinance}
                variant="secondary"
              >
                {t('terms.declineAndLeave')}
              </Button>
              <Button
                className="min-h-11 w-full"
                wrap
                data-testid="finance-terms-accept"
                disabled={!canAccept}
                loading={submitting}
                onClick={() => { void handleAccept() }}
                variant="primary"
              >
                {submitting ? t('terms.accepting') : t('terms.acceptAndContinue')}
              </Button>
            </div>
          </footer>
        </div>
      </div>
    </OverlayPortal>
  )
}
