import type { DeepWaterBriefOriginRequest, DeepWaterResearchRunView } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useResearchRunList } from '../../../facades/deep-water/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Pill } from '../../primitives/Pill'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import {
  STATUS_TONE,
  formatResearchDate,
  researchStatusLabel,
  researchListPage,
  researchName,
} from '../deep-water/research-presentation'
import { ResearchBriefHost, useResearchBriefDoorway } from '../deep-water/ResearchBriefHost'
import { ResearchRunBody } from '../deep-water/ResearchRunBody'
import { KnowledgePane } from './KnowledgePane'

/**
 * Knowledge › Research (`/knowledge-base/views/deep-water-research`): every
 * DeepWater research this person may see, newest first — the ones they asked
 * for, the ones an agent started for them, and the launched research of the
 * conversations they are in. The list is the viewer's own read; the server
 * leaves out what they may not see, and nothing here filters it again.
 *
 * Each row is the research card's own body, so its status, its artifacts and
 * the way into its brief read the same here as in the thread. A brief opens
 * over this view (`?research=<runId>`); "New research" starts one whose result
 * comes back to the person's Personal Assistant conversation. The list stays
 * current through the shell's `integration.run.updated` handler.
 *
 * The server reads a bounded number of rows per request, so a page can be
 * short — even empty — while there is more further back: the empty state is
 * only the first page with nothing further, and an empty page with more keeps
 * its pager and says so (`researchListPage`).
 */

const PERSONAL_ORIGIN: DeepWaterBriefOriginRequest = { kind: 'personal' }

export const DeepWaterResearchView = () => (
  <ResearchBriefHost origin={PERSONAL_ORIGIN}>
    <ResearchList />
  </ResearchBriefHost>
)

const rowSubtitle = (
  run: DeepWaterResearchRunView,
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
): string =>
  [
    formatResearchDate(run.createdAt, locale),
    run.origin.kind === 'agent' ? t('list.startedByAgent') : null,
  ].filter(Boolean).join(' · ')

const ResearchList = () => {
  const { t, i18n } = useTranslation('deepWater')
  const { me } = useAuthSession()
  const doorway = useResearchBriefDoorway()
  const list = useResearchRunList()
  const openNew = doorway.openNew

  const actions: PageHeaderAction[] = openNew
    ? [{ id: 'new-research', label: t('common.newResearch'), onSelect: () => openNew(), primary: true, priority: 100 }]
    : []

  return (
    <KnowledgePane actions={actions} title={t('common.research')}>
      <QueryState
        className="py-16"
        errorLabel={t('common.loadFailed')}
        loadingLabel={t('common.loading')}
        query={list.query}
      >
        {() => {
          const shown = researchListPage({ count: list.items.length, hasMore: list.canNext, index: list.page })
          return shown.kind === 'no_research' ? (
            <div className="mx-auto max-w-md px-6 py-16">
              <EmptyState title={t('common.noResearch')}>
                {t('common.noResearchBody')}
              </EmptyState>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl px-[var(--page-gutter)] pb-8 pt-4" data-testid="research-list">
              {shown.kind === 'nothing_here' ? (
                <p className="py-6 text-sm text-[color:var(--tx2)]" data-testid="research-list-nothing-here">
                  {shown.note}
                </p>
              ) : (
                <RowList label={t('common.research')}>
                  {list.items.map((run) => (
                    <Row
                      data={{ 'data-research-run': run.id }}
                      key={run.id}
                      subtitle={rowSubtitle(run, t, i18n.language)}
                      title={researchName(run)}
                      trailing={(
                        <Pill size="sm" tone={STATUS_TONE[run.status]} uppercase={false}>
                          {researchStatusLabel(run.status)}
                        </Pill>
                      )}
                    >
                      <div className="mt-2">
                        <ResearchRunBody meUserId={me?.user.id ?? null} run={run} shownIn="elsewhere" />
                      </div>
                    </Row>
                  ))}
                </RowList>
              )}
              <PaginationFooter
                canNext={list.canNext}
                canPrevious={list.canPrevious}
                className="mt-3"
                hideWhenSinglePage
                label={list.label}
                onPageChange={list.onPageChange}
                onPageSizeChange={list.onPageSizeChange}
                page={list.page}
                pageCount={list.pageCount}
                pageSize={list.pageSize}
              />
            </div>
          )
        }}
      </QueryState>
    </KnowledgePane>
  )
}
