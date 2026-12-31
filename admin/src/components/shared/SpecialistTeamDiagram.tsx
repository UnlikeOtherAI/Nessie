import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import type { AgentSpecialistGraph } from '@nessie/schemas'
import { useSpecialistTeam } from '../../facades/specialist-teams/hooks'
import { specialistTeamDiagram } from '../../lib/specialist-team-diagram'
import { TeamDiagram } from './TeamDiagram'
import { QueryState } from './QueryState'

export const SpecialistTeamDiagram = ({ graph, compact = false, interactive = true }: {
  graph: AgentSpecialistGraph; compact?: boolean; interactive?: boolean
}) => {
  const { t } = useTranslation('specialistTeams')
  const navigate = useOpenRoute()
  const { key, pathname, search } = useLocation()
  const projected = useMemo(() => specialistTeamDiagram(graph, {
    temporary: t('temporary'), disabled: t('disabled'),
  }), [graph, t])
  return <TeamDiagram graph={interactive ? projected : {
    ...projected, nodes: projected.nodes.map((node) => {
      const staticNode = { ...node }
      delete staticNode.href
      return staticNode
    }),
  }} compact={compact} onNavigate={(href) => {
    if (href !== pathname + search) void navigate(href, { state: { interfaceChatOriginKey: key } })
  }} />
}

/** A saved message stores opaque ids; labels are always fetched for its reader. */
export const SavedSpecialistTeam = ({ rootAgentId, revision }: { rootAgentId: string; revision: string }) => {
  const { t } = useTranslation('specialistTeams')
  const { key } = useLocation()
  const query = useSpecialistTeam(rootAgentId, { revision })
  return (
    <section className="grid min-w-0 gap-2" data-testid="saved-specialist-team">
      <QueryState query={query} loadingLabel={t('loading')} errorLabel={t('unavailable')}>
        {() => query.data ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--tx2)]">
              <span>{t('savedRevision', { revision: query.data.revision.slice(0, 8) })}</span>
              <Link state={{ interfaceChatOriginKey: key }} className="text-[color:var(--lnk)] hover:underline"
                to={`/admin/agents/${rootAgentId}?tab=sub-agents`}>{t('openTeam')}</Link>
            </div>
            <SpecialistTeamDiagram graph={query.data} key={`${rootAgentId}-${revision}`} />
          </>
        ) : null}
      </QueryState>
    </section>
  )
}
