import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useProjectRecentPages } from '../../../facades/knowledge/recent-pages-hooks'
import { Skeleton } from '../../primitives/Skeleton'
import {
  DashboardSectionCard,
  SectionNotice,
  dashboardRowClass,
} from './DashboardSectionCard'
import { RECENT_PAGE_LIMIT, formatRelativeAge } from './project-dashboard-data'

type ProjectDocumentsSectionProps = {
  className?: string
  projectId: string
}

/**
 * What was last written down, all of it, newest first. The Docs tab is the
 * working surface; this answers "what changed lately", which the Docs tab can
 * only answer by opening every space by hand. Rows deep-link straight into
 * that tab.
 *
 * It is a column of the Overview rather than one card of a five-card wall, so
 * it asks for `RECENT_PAGE_LIMIT` pages rather than the hook's default five —
 * the same limit the Docs tile reads, so the two share one cache entry.
 */
export const ProjectDocumentsSection = ({
  className,
  projectId,
}: ProjectDocumentsSectionProps) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const docsHref = `/projects/${projectId}/docs`
  const { data: pages, isError, isPending } = useProjectRecentPages(projectId, RECENT_PAGE_LIMIT)

  return (
    <DashboardSectionCard
      className={className}
      count={isPending ? undefined : (pages ?? []).length}
      links={[{ label: t('projectDocuments.openDocs'), to: docsHref }]}
      title={t('projectDocuments.title')}
    >
      {isPending ? <Skeleton className="p-2" variant="list" /> : null}
      {isError ? (
        <SectionNotice>{t('projectDocuments.error')}</SectionNotice>
      ) : null}
      {!isPending && !isError && (pages ?? []).length === 0 ? (
        <SectionNotice>
          {t('projectDocuments.emptyBefore')}{' '}
          <Link className="text-[color:var(--tx2)] hover:text-[color:var(--tx)]" to={docsHref}>
            {t('projectDocuments.openDocs')}
          </Link>{' '}
          {t('projectDocuments.emptyAfter')}
        </SectionNotice>
      ) : null}
      {(pages ?? []).map((page) => (
        <button
          className={dashboardRowClass}
          key={page.id}
          onClick={() =>
            navigate(`${docsHref}?spaceId=${encodeURIComponent(page.spaceId)}`
              + `&pageId=${encodeURIComponent(page.id)}`)
          }
          type="button"
        >
          <span aria-hidden="true" className="w-4 text-center">
            {page.kind === 'file' ? '📎' : page.kind === 'spreadsheet' ? '📊' : '📄'}
          </span>
          <span className="truncate text-sm text-[color:var(--tx)]">{page.title}</span>
          <span className="project-doc-row-space truncate text-xs text-[color:var(--tx3)]">
            {page.spaceName}
          </span>
          <span className="ml-auto whitespace-nowrap text-xs text-[color:var(--tx3)]">
            {formatRelativeAge(page.updatedAt, Date.now(), t)}
          </span>
        </button>
      ))}
    </DashboardSectionCard>
  )
}
