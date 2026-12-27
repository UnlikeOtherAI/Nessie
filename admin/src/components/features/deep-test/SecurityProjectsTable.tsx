import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Pill } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import {
  openFindingCount, reviewProgress, SEVERITIES, type SecurityProject,
} from '../../../lib/deep-test-model'
import { ReviewStatePill, useDeepTestWords } from './deep-test-words'

type SecurityProjectsTableProps = {
  empty: ReactNode
  onOpen: (projectId: string) => void
  projects: SecurityProject[]
}

/** How many findings wait at each severity, worst first; nothing where nothing waits. */
export const OpenFindings = ({ project }: { project: SecurityProject }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  if (!project.review) return <span className="text-sm text-[color:var(--tx3)]">—</span>
  if (openFindingCount(project) === 0) {
    return <span className="text-sm text-[color:var(--tx2)]">{t('projects.nothingOpen')}</span>
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {SEVERITIES.filter((severity) => project.open[severity] > 0).map((severity) => {
        const word = words.severity(severity)
        return (
          <Pill height="control" key={severity} tone={word.tone} uppercase={false}>
            {t('projects.openCount', { count: project.open[severity], severity: word.label })}
          </Pill>
        )
      })}
    </span>
  )
}

/**
 * The security projects the reader may open. A row answers "what is waiting
 * on us there?" — how the latest review stands and how many findings are
 * still open — and opens the project's Security section.
 */
export const SecurityProjectsTable = ({ empty, onOpen, projects }: SecurityProjectsTableProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const reviewLine = (project: SecurityProject): string => {
    const review = project.review
    if (!review) return t('projects.notReviewed')
    // Nothing is counted yet while the repository is being fetched; the state says so by itself.
    if (review.state === 'preparing') return ''
    if (review.state === 'running') {
      return t('projects.checked', { percent: Math.round(reviewProgress(review) * 100) })
    }
    return words.date(review.finishedAt ?? review.startedAt)
  }
  return (
    <DataTable
      columns={[
        { key: 'project', header: t('projects.project'), render: (project) => (
          <div className="flex min-w-0 items-center gap-3">
            <ProjectAvatar security size={36} token={null} />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate font-medium text-[color:var(--tx)]">{project.name}</span>
              <span className="truncate text-xs text-[color:var(--tx3)]">
                {words.host(project.repository.host)} · {project.repository.label} · {project.repository.branch}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-2 @3xl:hidden">
                {project.review ? <ReviewStatePill paused={project.review.paused} state={project.review.state} />
                  : <Pill height="control" tone="muted" uppercase={false}>{t('reviewState.none')}</Pill>}
                {project.review ? <OpenFindings project={project} /> : null}
              </span>
            </div>
          </div>
        ) },
        { key: 'review', header: t('projects.review'), hideWhenNarrow: true, width: '13rem', render: (project) => (
          <div className="grid justify-items-start gap-1">
            {project.review ? <ReviewStatePill paused={project.review.paused} state={project.review.state} /> : null}
            <span className="text-xs text-[color:var(--tx3)]">{reviewLine(project)}</span>
          </div>
        ) },
        { key: 'open', header: t('projects.open'), hideWhenNarrow: true, width: '19rem',
          render: (project) => <OpenFindings project={project} /> },
      ]}
      empty={empty}
      expandable={false}
      label={t('projects.label')}
      layout="fixed"
      onRowClick={(project) => onOpen(project.id)}
      rowActionLabel={(project) => t('projects.openProject', { name: project.name })}
      rowKey={(project) => project.id}
      rows={projects}
    />
  )
}
