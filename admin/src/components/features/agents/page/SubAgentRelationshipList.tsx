import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import type { AgentSpecialistEdge, AgentSpecialistGraph, AgentSpecialistNode } from '@nessie/schemas'
import { agentStatusSentence } from '../../../../lib/status-sentences'
import { SectionLabel } from '../../../primitives/SectionLabel'

/**
 * The saved relationships around one agent, as words: first the sub-agents
 * this agent hands work to, named alone because the page already says whose
 * they are; then every other relationship of the team, named in full. Each
 * row says what the sub-agent does for its coordinator, what it runs on, and
 * its state only when that is news.
 */
export const SubAgentRelationshipList = ({ agentId, graph, onEdit, onRemove }: {
  agentId: string
  graph: AgentSpecialistGraph
  onEdit: (relation: AgentSpecialistEdge) => void
  onRemove: (relation: AgentSpecialistEdge) => void
}) => {
  const { t } = useTranslation('specialistTeams')
  const { key } = useLocation()
  const { t: tiersT } = useTranslation('modelTiers')
  const saved = graph.edges.filter((relation) => !relation.temporary)
  const own = saved.filter((relation) => relation.coordinatorAgentId === agentId)
  const others = saved.filter((relation) => relation.coordinatorAgentId !== agentId)
  const nodeOf = (id: string) => graph.nodes.find((node) => node.agentId === id)
  const link = (node: AgentSpecialistNode) => (
    <Link state={{ interfaceChatOriginKey: key }} className="text-[color:var(--lnk)] hover:underline"
      to={`/admin/agents/${node.agentId}?tab=sub-agents`}>{node.name}</Link>
  )
  const runsOn = (node: AgentSpecialistNode) => node.modelTier
    ? t('level', { level: tiersT(`tiers.${node.modelTier}.name`) })
    : node.model ?? t('deploymentModel')
  const state = (relation: AgentSpecialistEdge, node: AgentSpecialistNode) => {
    if (!relation.enabled) return t('disabled')
    if (graph.assignments.some((item) => item.agentId === node.agentId)) return t('inSelectedJob')
    // Ready for work is the expected state; only something else is worth a line.
    return node.status === 'idle' ? null : agentStatusSentence(node.status).sentence
  }
  const row = (relation: AgentSpecialistEdge) => {
    const coordinator = nodeOf(relation.coordinatorAgentId)
    const specialist = nodeOf(relation.specialistAgentId)
    if (!coordinator || !specialist) return null
    const current = state(relation, specialist)
    return (
      <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between" key={relation.id}>
        <div className="grid min-w-0 flex-1 gap-1 text-sm">
          <div className="flex flex-wrap items-center gap-1 font-medium">
            {relation.coordinatorAgentId === agentId ? link(specialist) : (
              <>{link(coordinator)}<span>{t('assignsTo')}</span>{link(specialist)}</>
            )}
          </div>
          <p className="break-words text-[color:var(--tx2)]">{relation.purpose}</p>
          <p className="text-xs text-[color:var(--tx2)]">
            {runsOn(specialist)}{current ? ` · ${current}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          {relation.canEdit ? (
            <button className="admin-button admin-button-secondary admin-button-compact"
              type="button" onClick={() => onEdit(relation)}>{t('edit')}</button>
          ) : null}
          {relation.canRemove ? (
            <button className="admin-button admin-button-secondary admin-button-compact"
              type="button" onClick={() => onRemove(relation)}>{t('remove')}</button>
          ) : null}
        </div>
      </li>
    )
  }
  return (
    <div className="grid gap-2" data-testid="specialist-relationships">
      {own.length > 0 ? <ul className="divide-y divide-[color:var(--sep)]">{own.map(row)}</ul> : null}
      {others.length > 0 ? (
        <>
          <SectionLabel className="mt-2" size="sm">{t('otherRelationships')}</SectionLabel>
          <ul className="divide-y divide-[color:var(--sep)]">{others.map(row)}</ul>
        </>
      ) : null}
    </div>
  )
}
