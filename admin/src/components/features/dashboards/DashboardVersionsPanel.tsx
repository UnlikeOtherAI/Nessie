import { PaginationFooter } from '../../shared/PaginationFooter'
/**
 * Version history.
 *
 * Rows are identical for people and agents; only the glyph and the run link
 * differ. An agent row deep-links the run that made the change, so "why did
 * this move?" is answered by the conversation that caused it.
 */

import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import { SidePanel } from '../../shared/SidePanel'
import { QueryState } from '../../shared/QueryState'
import { useDashboardVersions } from '../../../facades/dashboards/hooks'

export const DashboardVersionsPanel = ({
  dashboardId,
  onClose,
}: {
  dashboardId: string
  onClose: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const history = useDashboardVersions(dashboardId)
  const versionsQuery = history.query
  const versions = history.items

  return (
    <SidePanel className="shrink-0" footer={<PaginationFooter compact {...history} />}
      onClose={onClose} title={t('versions')}>
      <div data-testid="dashboard-versions">
        <QueryState
          className="py-2"
          emptyLabel={t('noVersions')}
          errorLabel={t('versionError')}
          isEmpty={versions.length === 0}
          loadingLabel={t('loading')}
          query={versionsQuery}
        >
          {() => (
            <ol className="flex flex-col gap-3">
              {versions.map((version) => (
                <li key={version.id} className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--tx3)]">
                    <span>{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(version.createdAt))}</span>
                    {version.authorType === 'agent' ? (
                      <span className="text-[color:var(--thinking)]">{i18n.t('agent', { ns: 'dashboards' })}</span>
                    ) : null}
                  </div>
                  {/* Composed deterministically from the op log — structural
                      fact, never a reading of content. */}
                  <p className="text-xs text-[color:var(--tx2)]">
                    {version.summary}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </QueryState>
      </div>
    </SidePanel>
  )
}
