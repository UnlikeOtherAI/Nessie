import { useTranslation } from 'react-i18next'
import type { TeamDiagramGraph, TeamDiagramNode } from '../../lib/team-diagram'

/** A node in words: its name and, when the projection says one, what it does. */
const nameOf = (node: TeamDiagramNode): string => node.caption ? `${node.label}: ${node.caption}` : node.label

/** The same accessible relationships and evidence beside the thumbnail and expanded canvas. */
export const TeamDiagramList = ({ graph, title, onNavigate }: {
  graph: TeamDiagramGraph
  title?: string
  onNavigate?: (href: string) => void
}) => {
  const { t } = useTranslation('specialistTeams')
  return (
    <details className="team-diagram-list">
      <summary onClick={(event) => event.stopPropagation()}>{title ?? t('accessibleList')}</summary>
      <ul>
        {graph.nodes.map((node) => (
          <li key={node.id}>
            {node.href && onNavigate ? (
              <button className="text-[color:var(--lnk)] hover:underline" type="button"
                onClick={(event) => { event.stopPropagation(); onNavigate(node.href!) }}>{nameOf(node)}</button>
            ) : <span>{nameOf(node)}</span>}
            {node.detail ? <p className="team-diagram-detail">{node.detail}</p> : null}
            {graph.edges.filter((edge) => edge.from === node.id).map((edge, index) => {
              const target = graph.nodes.find((candidate) => candidate.id === edge.to)
              return target ? (
                <div className="pl-4 text-[color:var(--tx2)]" key={`${edge.to}-${index}`}>
                  {edge.relationship ?? t(edge.temporary ? 'temporaryRelationship' : 'relationship', {
                    name: target.label,
                  })}
                  {edge.label ? ` — ${edge.label}` : ''}
                  {edge.detail ? <p className="team-diagram-detail">{edge.detail}</p> : null}
                </div>
              ) : null
            })}
          </li>
        ))}
      </ul>
    </details>
  )
}
