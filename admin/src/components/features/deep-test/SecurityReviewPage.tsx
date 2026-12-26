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
import type { Coverage, FindingSummary, Review, SecurityProject } from './deep-test-model'
import { ReviewStatePill, useDeepTestWords } from './deep-test-words'
import { FindingsTable } from './FindingsTable'
import { ReviewCoverage } from './ReviewCoverage'
import { ReviewProgress } from './ReviewProgress'
import { ReviewsTable } from './ReviewsTable'

export const SECURITY_REVIEW_TABS = ['findings', 'checked', 'reviews'] as const

export type SecurityReviewPageProps = {
  backLabel?: string
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  /** What the latest review covered; null before a review has finished reading the repository. */
  coverage: Coverage | null
  /** Made-up data shown to somebody deciding whether to use DeepTest: it says so and offers no actions. */
  example?: boolean
  findings: FindingSummary[]
  initialHelpOpen?: boolean
  memberCount: number
  onBack?: () => void
  /** Opens DeepTest, where a new project can be started with a new token. */
  onFixAccess: () => void
  onOpenFinding: (findingId: string) => void
  onOpenMembers: () => void
  onStartReview: () => void
  project: SecurityProject
  reviews: Review[]
}

/**
 * A security project's Security section: how the latest review stands, then
 * what it found, how far it looked and the reviews before it. Findings lead,
 * because "what do we fix next?" is why somebody opens this; each one opens on
 * its own page, where it can be made a ticket on the project's board.
 */
export const SecurityReviewPage = ({
  backLabel, banner, coverage, example = false, findings, initialHelpOpen, memberCount, onBack, onFixAccess,
  onOpenFinding,
  onOpenMembers, onStartReview, project, reviews,
}: SecurityReviewPageProps) => {
  const { t } = useTranslation('deepTest')
  const { t: projects } = useTranslation('projects')
  const words = useDeepTestWords()
  const help = useHelpRail('deep-test-review', initialHelpOpen)
  const [tab, setTab] = useTabParam('tab', SECURITY_REVIEW_TABS, 'findings')
  const review = project.review
  const active = review?.state === 'running' || review?.state === 'preparing'
  const where = review ? { branch: review.branch, commit: review.commit } : null
  const line = !review || !where ? t('review.none', { repository: project.repository.label })
    : review.state === 'preparing' ? t('review.preparing', { branch: review.branch, repository: project.repository.label })
      : review.state === 'running' ? t('review.running', { ...where, when: words.dateTime(review.startedAt) })
        : t(`review.${review.state}`, { ...where, date: words.date(review.finishedAt ?? review.startedAt) })
  // A finding stays in the list once its fix is verified, so the list can be longer than what is left to do.
  const open = findings.filter((finding) => finding.ticket?.progress !== 'verified').length
  const left = active || findings.length === 0 || open === findings.length ? null
    : open === 0 ? t('review.allFixed') : t('review.stillOpen', { count: findings.length, open })
  // A phone's header also holds Back and the team switcher, so its actions are their marks alone and keep their names.
  const phone = useNavigationLayout() === 'single'
  const actions: PageHeaderAction[] = example ? [] : [
    ...(active ? [] : [{
      compact: phone, icon: 'play' as const, id: 'start-review', label: t(review ? 'review.again' : 'review.start'),
      // Once there are findings, reading them is the page's job; starting another review is not.
      onSelect: onStartReview, primary: !review, priority: 100,
    }]),
    { compact: phone, icon: 'users', id: 'project-members',
      label: projects('boardView.members', { count: memberCount }), onSelect: onOpenMembers, priority: 80 },
  ]
  const title = example ? t('example.title', { name: project.name }) : project.name
  const mark = useHeaderMark(<ProjectAvatar security size={32} token={null} />)
  const noFindings = !review ? (
    <EmptyState title={t('findings.empty.noneYet.title')}>
      {t('findings.empty.noneYet.text', { repository: project.repository.label, branch: project.repository.branch })}
    </EmptyState>
  ) : active ? (
    <EmptyState title={t('findings.empty.running.title')}>{t('findings.empty.running.text')}</EmptyState>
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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {review ? <ReviewStatePill state={review.state} />
              : <Pill height="control" tone="muted" uppercase={false}>{t('reviewState.none')}</Pill>}
            <p className="min-w-0 text-sm text-[color:var(--tx2)]">{left ? `${line} ${left}` : line}</p>
          </div>
          {review?.state === 'stuck' ? (
            <Notice data-testid="deep-test-review-stuck" role="alert" tone="warning">
              <span className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 flex-1">{t('review.stuckAccess', { repository: project.repository.label })}</span>
                {example ? null : <Button onClick={onFixAccess}>{t('review.fixAccess')}</Button>}
              </span>
            </Notice>
          ) : null}
          {review && active ? <ReviewProgress review={review} /> : null}
          <TabBar ariaLabel={t('review.tabs.label')} items={[
            { label: t('review.tabs.findings'), value: 'findings', count: findings.length },
            { label: t('review.tabs.checked'), value: 'checked' },
            { label: t('review.tabs.reviews'), value: 'reviews', count: reviews.length },
          ]} onChange={setTab} value={tab} />
        </div>
        {tab === 'findings' ? (
          <FindingsTable empty={noFindings} findings={findings} onOpen={onOpenFinding} />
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
