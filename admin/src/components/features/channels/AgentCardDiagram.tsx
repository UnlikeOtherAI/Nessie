import type { AgentCardDiagram } from '@nessie/schemas'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { agentCardDiagram } from '../../../lib/agent-card-diagram'
import { TeamDiagram } from '../../shared/TeamDiagram'

/** A static block inside the existing card, with the card's existing decision actions. */
export const AgentCardDiagramBlock = ({ diagram }: { diagram: AgentCardDiagram }) => {
  const { t } = useTranslation('specialistTeams')
  const graph = useMemo(() => agentCardDiagram(diagram, {
    node: {
      agent: t('operating.node.agent'), internal: t('operating.node.internal'),
      external: t('operating.node.external'), trigger: t('operating.node.trigger'),
    },
    status: {
      ready: t('operating.status.ready'), needs_setup: t('operating.status.needs_setup'),
      unverified: t('operating.status.unverified'),
    },
    edge: {
      delegation: t('operating.edge.delegation'), read: t('operating.edge.read'),
      write: t('operating.edge.write'), sync: t('operating.edge.sync'), trigger: t('operating.edge.trigger'),
    },
  }), [diagram, t])
  return (
    <section className="min-w-0" data-testid="agent-card-diagram">
      <TeamDiagram graph={graph} compact proposed labels={{
        title: t('operating.title'), legend: t('operating.legend'),
        accessibleList: t('operating.accessibleList'), scroll: t('operating.scroll'),
      }} />
    </section>
  )
}
