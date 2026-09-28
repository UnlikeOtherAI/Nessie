import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { parseTeamDiagram, type TeamDiagramGraph } from '../../lib/team-diagram'
import { renderTeamDiagram } from '../../lib/render-team-diagram'
import { Dialog } from './Dialog'

type TeamDiagramProps = {
  graph: TeamDiagramGraph | null
  proposed?: boolean
  pending?: boolean
  onNavigate?: (href: string) => void
}

/** One visual and accessible projection for drafts, saved chat and Sub-agents. */
export const TeamDiagram = ({ graph, proposed = false, pending = false, onNavigate }: TeamDiagramProps) => {
  const { t } = useTranslation('specialistTeams')
  const [expanded, setExpanded] = useState(false)
  const [fit, setFit] = useState(false)
  const [rendered, setRendered] = useState<{ svg: string; graph: TeamDiagramGraph } | null>(null)
  const [failed, setFailed] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    if (!graph) return
    setFailed(false)
    const timer = setTimeout(() => {
      void renderTeamDiagram(graph).then((svg) => {
        if (!cancelled) setRendered({ svg, graph })
      }, () => { if (!cancelled) setFailed(true) })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [graph])
  // Only a partial *draft* may retain the previous valid diagram. Saved reads
  // mount with their revision and never retain another viewer/scope's graph.
  const visible = proposed || rendered?.graph === graph ? rendered : null
  useEffect(() => {
    const element = viewport.current
    if (!element || !visible) return
    // Keep the top coordinator in view when the canvas is wider than a phone.
    const center = () => { element.scrollLeft = Math.max(0, (element.scrollWidth - element.clientWidth) / 2) }
    center()
    const observer = new ResizeObserver(center)
    observer.observe(element)
    return () => observer.disconnect()
  }, [visible, fit, expanded])
  const activate = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return
    if (!(event.target instanceof Element)) return
    const id = event.target.closest('[data-team-node]')?.getAttribute('data-team-node')
    const node = visible?.graph.nodes.find((candidate) => candidate.id === id)
    if (node?.href && onNavigate) {
      event.preventDefault()
      setExpanded(false)
      onNavigate(node.href)
    }
  }
  const canvas = (
    <div ref={viewport} className={`team-diagram-viewport${fit ? ' team-diagram-fit' : ''}`}
      tabIndex={0} aria-label={t('scroll')}>
      {visible ? (
        <div
          className="team-diagram-svg"
          data-testid="team-diagram-svg"
          // All input is rebuilt from the closed graph vocabulary, strict-rendered
          // and sanitized by renderTeamDiagram; Mermaid callbacks are never bound.
          dangerouslySetInnerHTML={{ __html: visible.svg }}
          onClick={activate}
          onKeyDown={activate}
        />
      ) : null}
    </div>
  )
  const list = visible?.graph ?? graph
  return (
    <div className="team-diagram" data-testid="team-diagram">
      <div className="team-diagram-controls">
        {proposed ? <strong className="text-xs text-[color:var(--tx2)]">{t('proposed')}</strong> : null}
        <button className="admin-button admin-button-secondary admin-button-compact" type="button"
          onClick={() => setFit((value) => !value)} aria-pressed={fit}>
          {fit ? t('actualSize') : t('fit')}
        </button>
        <button className="admin-button admin-button-secondary admin-button-compact" type="button"
          onClick={() => setExpanded(true)}>{t('expand')}</button>
      </div>
      {!graph || failed ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {pending ? t('pending') : t('invalid')}
        </p>
      ) : !visible ? <p role="status" className="text-sm text-[color:var(--tx2)]">{t('rendering')}</p> : null}
      {!expanded ? canvas : null}
      <p className="team-diagram-legend">{t('legend')}</p>
      {list ? (
        <details className="team-diagram-list">
          <summary>{t('accessibleList')}</summary>
          <ul>
            {list.nodes.map((node) => (
              <li key={node.id}>
                {node.href && onNavigate ? (
                  <button className="text-[color:var(--lnk)] hover:underline" type="button"
                    onClick={() => onNavigate(node.href!)}>{node.label}</button>
                ) : <span>{node.label}</span>}
                {list.edges.filter((edge) => edge.from === node.id).map((edge, index) => {
                  const target = list.nodes.find((candidate) => candidate.id === edge.to)
                  return target ? (
                    <div className="pl-4 text-[color:var(--tx2)]" key={`${edge.to}-${index}`}>
                      {t(edge.temporary ? 'temporaryRelationship' : 'relationship', { name: target.label })}
                      {edge.label ? ` — ${edge.label}` : ''}
                    </div>
                  ) : null
                })}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <Dialog open={expanded} onClose={() => setExpanded(false)} size="full" title={t('title')}>
        {canvas}
        <p className="team-diagram-legend">{t('legend')}</p>
      </Dialog>
    </div>
  )
}

export const ProposedTeamDiagram = ({ source, pending = false }: { source: string; pending?: boolean }) => {
  const graph = useMemo(() => parseTeamDiagram(source), [source])
  return <TeamDiagram graph={graph} pending={pending} proposed />
}
