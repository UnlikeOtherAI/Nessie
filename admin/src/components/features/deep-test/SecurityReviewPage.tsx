import type { ReactNode } from 'react'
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
import { SecurityProjectLine, useHeaderMark } from './deep-test-header'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import {
  REVIEW_TRACKS,
  type Coverage,
  type DeepTestReport,
  type FindingAnnouncement,
  type FindingSummary,
  type Review,
  type ReviewPartKind,
  type SecurityProject,
} from '../../../lib/deep-test-model'
import { ReviewStatePill, SeverityPill, TrackPill, useDeepTestWords } from './deep-test-words'
import { FindingsTable } from './FindingsTable'
import { ReportsTab } from './ReportsTab'
import { ReviewCoverage } from './ReviewCoverage'
import { ReviewProgress } from './ReviewProgress'
import { ReviewsTable } from './ReviewsTable'

export const SECURITY_REVIEW_TABS = ['findings', 'reports', 'checked', 'reviews'] as const

export type SecurityReviewPageProps = {
  announcements?: readonly FindingAnnouncement[]
  backLabel?: string
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  controlBusy?: boolean
  /** What the latest review covered; null before a review has finished reading the repository. */
  coverage: Coverage | null
  /** Made-up data shown to somebody deciding whether to use DeepTest: it says so and offers no actions. */
  example?: boolean
  findings: FindingSummary[]
  initialHelpOpen?: boolean
  liveConnected?: boolean
  memberCount: number
  onBack?: () => void
  onClearAnnouncements?: () => void
  onControlReview?: (input: { action: 'cancel' | 'pause' | 'resume' | 'retry-blocked'; track?: ReviewPartKind }) => void
  onDownloadReport?: (reportId: string) => Promise<void>
  /** Opens the project's settings, where the repository's access is replaced. */
  onFixAccess: () => void
  onLoadReportContent?: (reportId: string) => Promise<{ contentType: string; text: string }>
  onOpenFinding: (findingId: string) => void
  onOpenMembers: () => void
  onRequestReport?: (input: { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: ReviewPartKind }) => Promise<void>
  onStartReview: () => void
  project: SecurityProject
  reports?: readonly DeepTestReport[]
  reviews: Review[]
}

/**
 * A security project's Security section: live multi-track review progress, live WS finding
 * announcements, findings (track-filtered), DB-stored reports, coverage, and review history.
 */
export const SecurityReviewPage = ({
  announcements = [],
  backLabel,
  banner,
  controlBusy = false,
  coverage,
  example = false,
  findings,
  initialHelpOpen,
  liveConnected = false,
  memberCount,
  onBack,
  onClearAnnouncements,
  onControlReview,
  onDownloadReport,
  onFixAccess,
  onLoadReportContent,
  onOpenFinding,
  onOpenMembers,
  onRequestReport,
  onStartReview,
  project,
  reports = [],
  reviews,
}: SecurityReviewPageProps) => {
  const { t } = useTranslation('deepTest')
  const { t: projects } = useTranslation('projects')
  const words = useDeepTestWords()
  const help = useHelpRail('deep-test-review', initialHelpOpen)
  const [tab, setTab] = useTabParam('tab', SECURITY_REVIEW_TABS, 'findings')
  const review = project.review
  const active = review?.state === 'running' || review?.state === 'preparing'
  // Its card says why it stopped and has the button that carries on.
  const needsSomebody = review?.paused === true || review?.state === 'stuck' || review?.state === 'failed'
  const where = review ? { branch: review.branch, commit: review.commit } : null
  const line = !review || !where ? t('review.none', { repository: project.repository.label })
    : review.paused ? t('review.paused', where)
    : review.state === 'preparing' ? t('review.preparing', { branch: review.branch, repository: project.repository.label })
      : review.state === 'running' ? t('review.running', { ...where, when: words.dateTime(review.startedAt) })
        : t(`review.${review.state}`, { ...where, date: words.date(review.finishedAt ?? review.startedAt) })
  const open = findings.filter((finding) => finding.ticket?.progress !== 'verified').length
  const left = active || findings.length === 0 || open === findings.length ? null
    : open === 0 ? t('review.allFixed') : t('review.stillOpen', { count: findings.length, open })
  const phone = useNavigationLayout() === 'single'
  const actions: PageHeaderAction[] = example ? [] : [
    ...(active ? [] : [{
      compact: phone, icon: 'play' as const, id: 'start-review', label: t(review ? 'review.again' : 'review.start'),
      onSelect: onStartReview, primary: !review, priority: 100,
    }]),
    { compact: phone, icon: 'users', id: 'project-members',
      label: projects('boardView.members', { count: memberCount }), onSelect: onOpenMembers, priority: 80 },
  ]
  const title = example ? t('example.title', { name: project.name }) : project.name
  const mark = useHeaderMark(<ProjectAvatar security size={32} token={null} />)
  const selectedTracks = review?.tracks?.length
    ? review.tracks
    : review?.parts.length
      ? review.parts.map((p) => p.kind)
      : (project.defaultTracks?.length ? project.defaultTracks : REVIEW_TRACKS)
  const noFindings = !review ? (
    <EmptyState title={t('findings.empty.noneYet.title')}>
      {t('findings.empty.noneYet.text', { repository: project.repository.label, branch: project.repository.branch })}
    </EmptyState>
  ) : active || review.paused ? (
    <EmptyState title={t('findings.empty.running.title')}>{review.paused ? line : t('findings.empty.running.text')}</EmptyState>
  ) : (
    <EmptyState title={t('findings.empty.clean.title')}>{t('findings.empty.clean.text')}</EmptyState>
  )
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic="project" />} wide={help.wide}>
      <ScreenHeader actions={actions} backLabel={backLabel} leading={mark} onBack={onBack} title={title} />
      <PageBody>
        <div className="grid gap-4" data-testid="deep-test-review">
          {banner}
          {example ? <Notice data-testid="deep-test-example-notice" tone="info">{t('example.notice')}</Notice> : null}
          <SecurityProjectLine name={title} />
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
            {review ? <ReviewStatePill paused={review.paused} state={review.state} />
              : <Pill height="control" tone="muted" uppercase={false}>{t('reviewState.none')}</Pill>}
            {!example && review ? (
              <Pill data-testid="deep-test-live-status" height="control" tone={liveConnected ? 'success' : 'muted'} uppercase={false}>
                {t(liveConnected ? 'live.connected' : 'live.reconnecting')}
              </Pill>
            ) : null}
            {review?.scopeKind === 'partial' ? (
              <Pill height="control" tone="info" uppercase={false}>
                {t('tracks.partialBadge', { ref: review.changedSince ?? 'HEAD' })}
              </Pill>
            ) : null}
            {selectedTracks.map((track) => (
              <TrackPill key={track} track={track} />
            ))}
            <p className="min-w-0 text-sm text-[color:var(--tx2)]">{left ? `${line} ${left}` : line}</p>
          </div>
          {review?.stuck === 'access' ? (
            <Notice data-testid="deep-test-review-stuck" role="alert" tone="warning">
              <span className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 flex-1">{t('review.stuckAccess', { repository: project.repository.label })}</span>
                {example ? null : <Button onClick={onFixAccess}>{t('review.fixAccess')}</Button>}
              </span>
            </Notice>
          ) : null}
          {review && (active || needsSomebody || review.parts.length > 1) ? (
            <ReviewProgress
              busy={controlBusy}
              onControl={example ? undefined : onControlReview}
              review={review}
            />
          ) : null}
          {announcements.length > 0 ? (
            <Notice data-testid="deep-test-live-announcements" tone="info">
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[color:var(--tx)]">
                    {t('live.announcementsTitle', { count: announcements.length })}
                  </span>
                  {onClearAnnouncements ? (
                    <Button compact onClick={onClearAnnouncements}>{t('live.clear')}</Button>
                  ) : null}
                </div>
                <div className="grid gap-1.5">
                  {announcements.slice(0, 6).map((item) => (
                    <div key={`${item.eventSeq}-${item.findingId}`} className="flex flex-wrap items-center gap-2 text-xs">
                      {item.track ? <TrackPill track={item.track} /> : null}
                      <SeverityPill severity={item.severity} />
                      <button
                        className="text-left font-medium text-[color:var(--accent)] underline"
                        onClick={() => onOpenFinding(item.findingId)}
                        type="button"
                      >
                        {item.title}
                      </button>
                      <span className="font-mono text-[color:var(--tx3)]">{item.where}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Notice>
          ) : null}
          <TabBar ariaLabel={t('review.tabs.label')} items={[
            { label: t('review.tabs.findings'), value: 'findings', count: findings.length },
            { label: t('review.tabs.reports'), value: 'reports', count: reports.length },
            { label: t('review.tabs.checked'), value: 'checked' },
            { label: t('review.tabs.reviews'), value: 'reviews', count: reviews.length },
          ]} onChange={setTab} value={tab} />
        </div>
        {tab === 'findings' ? (
          <FindingsTable empty={noFindings} findings={findings} onOpen={onOpenFinding} />
        ) : tab === 'reports' ? (
          <ReportsTab
            availableTracks={selectedTracks}
            example={example}
            onDownloadReport={onDownloadReport}
            onLoadReportContent={onLoadReportContent}
            onRequestReport={onRequestReport}
            reports={reports}
          />
        ) : tab === 'checked' ? (
          coverage ? <ReviewCoverage coverage={coverage} />
            : <EmptyState title={t('coverage.empty.title')}>{t('coverage.empty.text')}</EmptyState>
        ) : reviews.length > 0 ? (
          <ReviewsTable reviews={reviews} />
        ) : (
          <EmptyState title={t('reviews.empty.title')}>{t('reviews.empty.text')}</EmptyState>
        )}
      </PageBody>
    </HelpRailLayout>
  )
}
