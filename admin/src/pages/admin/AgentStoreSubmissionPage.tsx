import { useOpenRoute } from '../../navigation/useOpenRoute'
import type { AgentStoreReviewDecision, AgentStoreSubmissionItem } from '@nessie/schemas'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useSearchParams } from 'react-router-dom'
import { AgentListingHero } from '../../components/features/agent-store/AgentListingHero'
import { ListingAboutTab } from '../../components/features/agent-store/ListingAboutTab'
import { ListingChecksTab } from '../../components/features/agent-store/ListingChecksTab'
import { ListingItemList } from '../../components/features/agent-store/ListingItemList'
import { ListingItemReader } from '../../components/features/agent-store/ListingItemReader'
import { agentStoreErrorCode } from '../../components/features/agent-store/agent-store-errors'
import { useStoreDates } from '../../components/features/agent-store/agent-store-dates'
import { AGENT_STORE_REVIEW_PATH } from '../../components/features/agent-store/agent-store-view'
import { isListingGroup, type ListingGroup } from '../../components/features/agent-store/listing-view'
import { PublishFindingRow } from '../../components/features/agent-store/publish/PublishFindingRow'
import { orderFindings } from '../../components/features/agent-store/publish/publish-view'
import { instructionsOpened } from '../../components/features/agent-store/review/review-instructions'
import { ReviewDecisionBar } from '../../components/features/agent-store/review/ReviewDecisionBar'
import { CatalogueReadError } from '../../components/features/apps/CatalogueChrome'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { Skeleton } from '../../components/primitives/Skeleton'
import { TabBar } from '../../components/primitives/TabBar'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useAgentStoreSubmission, useAgentStoreSubmissionItem } from '../../facades/agent-store/review-hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useTabParam } from '../../navigation/useTabParam'
import { useToasts } from '../../providers/ToastProvider'

const TABS = ['about', 'inside', 'checks'] as const

/** One item as a reviewer reads it: the text to be published, and what its publisher kept. */
const SubmissionItemBody = ({ item, onRead, versionId }: {
  item: AgentStoreSubmissionItem
  onRead: (id: string) => void
  versionId: string
}) => {
  const { t } = useTranslation('agentStore')
  const detail = useAgentStoreSubmissionItem(versionId, item.id)
  // Count only a mounted reader with the requested text, including a row opened from Checks.
  useEffect(() => {
    if (detail.isSuccess && detail.data?.id === item.id) onRead(item.id)
  }, [detail.isSuccess, detail.data?.id, item.id, onRead])
  if (detail.isError) {
    return <CatalogueReadError label={t('listing.itemLoadError')} onRetry={() => void detail.refetch()} />
  }
  if (!detail.data) return <Skeleton label={t('listing.itemLoading')} variant="detail" />
  const findings = orderFindings(detail.data.findings)

  return (
    <div className="grid gap-3">
      {findings.length > 0 ? (
        <div data-testid="review-item-findings">
          <p className="text-xs font-medium text-[color:var(--tx3)]">{t('review.keptHeading')}</p>
          <ul className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
            {findings.map((finding) => (
              <PublishFindingRow actions={null} finding={finding} key={finding.id} text={detail.data.text} />
            ))}
          </ul>
        </div>
      ) : null}
      <ListingItemReader
        marks={findings.map((finding) => ({ end: finding.end, start: finding.start }))}
        testId="listing-item-text"
        text={detail.data.text}
      />
    </div>
  )
}

/**
 * `/admin/advanced/agent-store-review/:versionId` — one public submission, as
 * an installer will see it, with who sent it and what its publisher kept. A
 * reviewer never sees the original text or what the preparation changed.
 */
export const AgentStoreSubmissionPage = () => {
  const { versionId } = useParams<{ versionId?: string }>()
  return <Submission key={versionId} versionId={versionId} />
}

const Submission = ({ versionId }: { versionId: string | undefined }) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const navigate = useOpenRoute()
  const phoneNavigation = usePhoneNavigation()
  const { pushToast } = useToasts()
  const isSuperAdmin = useIsSuperAdmin()
  const { data, error, isPending, refetch } = useAgentStoreSubmission(versionId, isSuperAdmin)
  const [tab, selectTab] = useTabParam('tab', TABS, 'about')
  const [searchParams, setSearchParams] = useSearchParams()
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const recordRead = useCallback((id: string) => {
    setOpened((current) => current.has(id) ? current : new Set(current).add(id))
  }, [])
  const groupParam = searchParams.get('group')
  const group: ListingGroup | null = isListingGroup(groupParam) ? groupParam : null
  const instructionsRead = instructionsOpened(data?.items ?? [], opened)

  const back = () => {
    if (phoneNavigation) {
      phoneNavigation.performBack()
      return
    }
    void navigate(AGENT_STORE_REVIEW_PATH)
  }
  const openGroup = (next: ListingGroup) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('tab', 'inside')
      params.set('group', next)
      params.delete('item')
      return params
    }, { replace: true })
  }
  const openItem = (itemId: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('tab', 'inside')
      params.set('item', itemId)
      params.delete('group')
      return params
    }, { replace: true })
  }
  const decided = (decision: AgentStoreReviewDecision) => {
    const name = data?.listing.name ?? ''
    pushToast({
      body: decision === 'approve'
        ? t('review.approvedToast', { name })
        : decision === 'reject' ? t('review.rejectedToast', { name }) : t('review.changesToast', { name }),
      title: name,
    })
    void navigate(AGENT_STORE_REVIEW_PATH, { replace: true })
  }

  const header = (
    <ScreenHeader
      backLabel={t('review.back')}
      eyebrow={t('review.title')}
      onBack={back}
      title={data?.listing.name ?? t('review.title')}
    />
  )
  const message = (text: string, testId: string) => (
    <div className="flex h-full min-w-0 flex-col" data-testid="agent-store-submission-page">
      {header}
      <p className="px-[var(--page-gutter)] py-16 text-center text-sm text-[color:var(--tx3)]" data-testid={testId}>
        {text}
      </p>
    </div>
  )

  if (!isSuperAdmin) return message(t('review.notReviewer'), 'review-not-reviewer')
  if (!data) {
    if (isPending) {
      return (
        <div className="flex h-full min-w-0 flex-col" data-testid="agent-store-submission-page">
          {header}
          <div className="px-[var(--page-gutter)]"><Skeleton variant="detail" /></div>
        </div>
      )
    }
    if (agentStoreErrorCode(error) === 'AGENT_STORE_VERSION_NOT_FOUND' || !error) {
      return message(t('review.submissionNotFound'), 'review-submission-missing')
    }
    return (
      <div className="flex h-full min-w-0 flex-col" data-testid="agent-store-submission-page">
        {header}
        <CatalogueReadError className="mx-[var(--page-gutter)]" label={t('review.submissionLoadError')}
          onRetry={() => void refetch()} testId="review-submission-error" />
      </div>
    )
  }

  const waiting = data.status === 'in_review'
  const submission = { date: dates.date(data.submittedAt), number: data.number }
  const sentBy = data.publisherName && data.organizationName
    ? t('review.sentBy', { ...submission, organization: data.organizationName, person: data.publisherName })
    : [data.publisherName, data.organizationName, t('review.sentOn', submission)].filter(Boolean).join(' · ')
  // The listing exposes a review date only for approval. Other outcomes are on the version.
  const approved = Boolean(data.listing.checks.reviewedAt)
  const outcome = (() => {
    if (waiting) return undefined
    if (data.status === 'rejected') return t('review.decisionReject')
    if (data.status === 'changes_requested') return t('review.decisionChanges')
    return approved ? t('review.decisionApprove') : t('review.decided')
  })()

  return (
    <div className="flex h-full min-w-0 flex-col overflow-x-hidden" data-testid="agent-store-submission-page">
      {header}
      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="grid min-w-0 w-full gap-6 px-[var(--page-gutter)] pb-10">
          <Notice data-testid="review-sent-by" tone={waiting ? 'info' : 'neutral'}>
            {sentBy}
            {outcome ? <span className="ml-2" data-testid="review-already-decided">{outcome}</span> : null}
          </Notice>
          <AgentListingHero listing={data.listing} showTrust={waiting || approved} />
          <div className="grid min-w-0 gap-5">
            <TabBar
              ariaLabel={t('listing.tabsLabel')}
              idPrefix="agent-store-submission"
              items={[
                { label: t('listing.tabAbout'), value: 'about' },
                { label: t('listing.tabInside'), value: 'inside' },
                { label: t('listing.tabChecks'), value: 'checks' },
              ]}
              onChange={selectTab}
              value={tab}
            />
            <div
              aria-labelledby={`agent-store-submission-tab-${tab}`}
              className="min-w-0"
              data-testid={`agent-store-submission-panel-${tab}`}
              id={`agent-store-submission-tabpanel-${tab}`}
              role="tabpanel"
            >
              {tab === 'inside' ? (
                <ListingItemList
                  initialGroup={group}
                  initialItemId={searchParams.get('item')}
                  items={data.items}
                  key={searchParams.get('item') ?? 'all'}
                  renderBody={(item) => (
                    <SubmissionItemBody item={item} onRead={recordRead} versionId={data.versionId} />
                  )}
                  renderMark={(item) => (item.findings.length > 0 ? (
                    <Pill tone="warning" uppercase={false}>{item.findings.length}</Pill>
                  ) : null)}
                />
              ) : tab === 'checks' ? (
                <ListingChecksTab
                  listing={data.listing}
                  onOpenItem={openItem}
                  onReadInstructions={() => openGroup('instructions')}
                  reviewOutcome={outcome}
                />
              ) : (
                <ListingAboutTab listing={data.listing} onOpenGroup={openGroup} />
              )}
            </div>
          </div>
        </div>
      </div>
      {waiting ? (
        <ReviewDecisionBar
          instructionsRead={instructionsRead}
          onDecided={decided}
          publisherName={data.publisherName}
          versionId={data.versionId}
        />
      ) : null}
    </div>
  )
}
