import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { useTabParam } from '../../../navigation/useTabParam'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { TabBar } from '../../primitives/TabBar'
import { EmptyState } from '../../shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../../shared/HelpRail'
import { PageBody } from '../../shared/PageBody'
import type { PageHeaderAction } from '../../shared/page-header-action-types'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import { ScreenHeader } from '../../shared/ScreenHeader'
import {
  REVIEW_TRACKS,
  type Coverage,
  type DeepTestReport,
  type FindingAnnouncement,
  type FindingSummary,
  type Review,
  type ReviewPartKind,
  type ReviewProject,
} from '../../../lib/deep-test-model'
import { SecurityProjectLine, useHeaderMark } from './deep-test-header'
import { ReviewStatePill, TrackPill, useDeepTestWords } from './deep-test-words'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import { FindingsFooter, FindingsTab } from './FindingsTab'
import { LiveAnnouncements } from './LiveAnnouncements'
import { ReportsTab } from './ReportsTab'
import { ReviewCoverage } from './ReviewCoverage'
import { ReviewProgress } from './ReviewProgress'
import { ReviewsTable } from './ReviewsTable'
import { FINDINGS_PARAMS, useFindingsView } from './useFindingsView'
import { useReviewPageTools } from './useReviewPageTools'

export const REVIEW_TABS = ['findings', 'reports', 'checked', 'reviews'] as const

/** Making tickets of findings and putting them aside. */
export type FindingDecisions = {
  busy: boolean
  onCreateTickets: (findings: readonly FindingSummary[]) => void
  onIgnore: (findings: readonly FindingSummary[], ignored: boolean) => void
}

export type ReviewPageProps = {
  announcements?: readonly FindingAnnouncement[]
  backLabel?: string
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  controlBusy?: boolean
  /** What the review covered; null before it has finished reading the repository. */
  coverage: Coverage | null
  /** Absent for a reader who may only look. */
  decisions?: FindingDecisions
  /** Made-up data shown to somebody deciding whether to use DeepTest: it says so and offers no actions. */
  example?: boolean
  findings: FindingSummary[]
  initialHelpOpen?: boolean
  memberCount?: number
  onBack?: () => void
  onClearAnnouncements?: () => void
  onControlReview?: (input: { action: 'cancel' | 'pause' | 'resume' | 'retry-blocked'; track?: ReviewPartKind }) => void
  onDownloadReport?: (reportId: string) => Promise<void>
  /** Opens the repository's address and token, to replace a refused one. */
  onFixAccess?: () => void
  onLoadReportContent?: (reportId: string) => Promise<{ contentType: string; text: string }>
  /** Opens the project's board, where the findings' tickets are. */
  onOpenBoard?: () => void
  onOpenFinding: (findingId: string) => void
  /** Only a security project chooses its own people. */
  onOpenMembers?: () => void
  onRequestReport?: (input: { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: ReviewPartKind }) => Promise<void>
  /** Shows the findings of another review of the project; null goes back to the latest. */
  onShowReview?: (reviewId: string | null) => void
  onStartReview?: () => void
  project: ReviewProject
  reports?: readonly DeepTestReport[]
  /** The review on the page when it is not the latest one. */
  review?: Review
  reviews: Review[]
}

/**
 * A project's reviews: how the latest one stands, what it found and what was decided about it, its reports
 * and what it checked. A security project and the Architecture section of any other project are this one
 * page; the project says which it is.
 */
export const ReviewPage = ({
  announcements = [], backLabel, banner, controlBusy = false, coverage, decisions, example = false, findings,
  initialHelpOpen, memberCount = 0, onBack, onClearAnnouncements, onControlReview,
  onDownloadReport, onFixAccess, onLoadReportContent, onOpenBoard, onOpenFinding, onOpenMembers, onRequestReport,
  onShowReview, onStartReview, project,
  reports = [], review: older, reviews,
}: ReviewPageProps) => {
  const { t } = useTranslation('deepTest')
  const { t: projects } = useTranslation('projects')
  const words = useDeepTestWords()
  const { security } = project
  const help = useHelpRail(security ? 'deep-test-review' : 'architecture-review', initialHelpOpen)
  const [tab, setTab] = useTabParam('tab', REVIEW_TABS, 'findings', { clears: FINDINGS_PARAMS })
  const review = older ?? project.review
  const view = useFindingsView({ canDecide: decisions !== undefined, findings, review: `${project.id}:${review?.id ?? ''}` })
  const root = useRef<HTMLDivElement>(null)
  useReviewPageTools(root, { decisions, example, findings, onOpenFinding, review, scope: `${project.id}:${review?.id ?? ''}` })
  const phone = useNavigationLayout() === 'single'
  const mark = useHeaderMark(security ? <ProjectAvatar security size={32} token={null} /> : undefined)

  const latest = project.review
  const running = latest?.state === 'running' || latest?.state === 'preparing'
  const active = !older && running
  const title = example ? t('example.title', { name: project.name }) : security ? project.name : t('architecture.title')
  const actions: PageHeaderAction[] = [
    // The first review is started from the page itself, which says what it does.
    ...(onStartReview && latest && !running ? [{
      // Beside the page's name a phone has room only for the mark.
      compact: phone, icon: 'play' as const, id: 'start-review', label: t('review.again'), onSelect: onStartReview, priority: 100,
    }] : []),
    ...(onOpenMembers ? [{
      compact: phone, icon: 'users' as const, id: 'project-members',
      label: projects('boardView.members', { count: memberCount }), onSelect: onOpenMembers, priority: 80,
    }] : []),
  ]
  const frame = (children: ReactNode, footer?: ReactNode) => (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic={security ? 'project' : 'architecture'} />} wide={help.wide}>
      <ScreenHeader actions={actions} backLabel={backLabel} leading={mark} onBack={onBack} title={title} />
      <PageBody>{children}</PageBody>
      {footer}
    </HelpRailLayout>
  )
  const top = (
    <>
      {banner}
      {example ? <Notice data-testid="deep-test-example-notice" tone="info">{t('example.notice')}</Notice> : null}
      {security ? <SecurityProjectLine name={title} /> : null}
    </>
  )

  if (!review) {
    const text = !security ? t(project.canEdit ? 'architecture.first.text' : 'architecture.first.readOnly')
      : t('review.first.text', { branch: project.repository?.branch, repository: project.repository?.label })
    return frame(
      <div className="grid gap-4" data-testid="deep-test-review">
        {top}
        <EmptyState action={onStartReview ? (
          <Button data-testid="deep-test-start-first" onClick={onStartReview} variant="primary">{t('review.start')}</Button>
        ) : undefined} title={t(security ? 'review.first.title' : 'architecture.first.title')}>{text}</EmptyState>
      </div>,
    )
  }

  const repository = project.repository?.label ?? ''
  const where = { branch: review.branch, commit: review.commit }
  const line = review.paused ? t('review.paused', where)
    : review.state === 'preparing' ? t('review.preparing', { branch: review.branch, repository })
      : review.state === 'running' ? t('review.running', { ...where, when: words.dateTime(review.startedAt) })
        : t(`review.${review.state}`, { ...where, date: words.date(review.finishedAt ?? review.startedAt) })
  const tracks = review.tracks?.length ? review.tracks
    : review.parts.length ? review.parts.map((part) => part.kind)
      : project.defaultTracks?.length ? project.defaultTracks : REVIEW_TRACKS
  // Its card says why it stopped and has the button that carries on.
  const needsSomebody = !older && (review.paused === true || review.state === 'stuck' || review.state === 'failed')
  const noFindings = active || review.paused ? (
    <EmptyState title={t('findings.empty.running.title')}>{review.paused ? line : t('findings.empty.running.text')}</EmptyState>
  ) : (
    <EmptyState title={t('findings.empty.clean.title')}>{t('findings.empty.clean.text')}</EmptyState>
  )
  return frame(
    <>
      <div ref={root} className="grid gap-4" data-testid="deep-test-review">
        {top}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <ReviewStatePill paused={review.paused} state={review.state} />
          {review.scopeKind === 'partial' ? (
            <Pill height="control" tone="info" uppercase={false}>
              {t('tracks.partialBadge', { ref: review.changedSince ?? 'HEAD' })}
            </Pill>
          ) : null}
          {security ? tracks.map((track) => <TrackPill key={track} track={track} />) : null}
          <p className="min-w-0 text-sm text-[color:var(--tx2)]">{line}</p>
        </div>
        {older ? (
          <Notice data-testid="deep-test-older-review" tone="info">
            <span className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 flex-1">{t('reviews.older', { date: words.date(older.startedAt) })}</span>
              <Button onClick={() => onShowReview?.(null)}>{t('reviews.showLatest')}</Button>
            </span>
          </Notice>
        ) : null}
        {!older && review.stuck === 'access' ? (
          <Notice data-testid="deep-test-review-stuck" role="alert" tone="warning">
            <span className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 flex-1">{t('review.stuckAccess', { repository })}</span>
              {onFixAccess ? <Button onClick={onFixAccess}>{t('review.fixAccess')}</Button> : null}
            </span>
          </Notice>
        ) : null}
        {active || needsSomebody ? (
          <ReviewProgress busy={controlBusy} onControl={onControlReview} review={review} />
        ) : null}
        <LiveAnnouncements announcements={announcements} onClear={onClearAnnouncements} onOpen={onOpenFinding}
          withTracks={security} />
        <TabBar ariaLabel={t('review.tabs.label')} items={[
          { count: findings.length, label: t('review.tabs.findings'), value: 'findings' },
          { count: reports.length, label: t('review.tabs.reports'), value: 'reports' },
          { label: t('review.tabs.checked'), value: 'checked' },
          { count: reviews.length, label: t('review.tabs.reviews'), value: 'reviews' },
        ]} onChange={setTab} value={tab} />
      </div>
      {tab === 'findings' ? (
        <FindingsTab empty={noFindings} onOpen={onOpenFinding} view={view} />
      ) : tab === 'reports' ? (
        <ReportsTab availableTracks={tracks} example={example} onDownloadReport={onDownloadReport}
          onLoadReportContent={onLoadReportContent} onRequestReport={onRequestReport} reports={reports} />
      ) : tab === 'checked' ? (
        coverage ? <ReviewCoverage coverage={coverage} />
          : <EmptyState title={t('coverage.empty.title')}>{t('coverage.empty.text')}</EmptyState>
      ) : (
        <ReviewsTable current={review.id} reviews={reviews} withTracks={security}
          onShow={onShowReview ? (id) => onShowReview(id === latest?.id ? null : id) : undefined} />
      )}
    </>,
    tab === 'findings' ? (
      <FindingsFooter busy={decisions?.busy ?? false} onCreateTickets={decisions?.onCreateTickets ?? nothing}
        onIgnore={decisions?.onIgnore ?? nothing} onOpenBoard={onOpenBoard} view={view} />
    ) : null,
  )
}

/** A reader who may only look is offered no decision, so nothing calls it. */
const nothing = (): void => undefined
