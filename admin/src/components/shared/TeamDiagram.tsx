import './team-diagram.css'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { parseTeamDiagram, type TeamDiagramGraph } from '../../lib/team-diagram'
import { renderTeamDiagram } from '../../lib/render-team-diagram'
import { Dialog } from './Dialog'
import { TeamDiagramList } from './TeamDiagramList'

type TeamDiagramProps = {
  graph: TeamDiagramGraph | null
  proposed?: boolean
  pending?: boolean
  onNavigate?: (href: string) => void
  /** A complete, fitted thumbnail; expansion retains the same graph and renderer. */
  compact?: boolean
  labels?: { title: string; legend: string; accessibleList: string; scroll: string }
}

/** One visual and accessible projection for drafts, saved chat and Sub-agents. */
export const TeamDiagram = ({
  graph, proposed = false, pending = false, onNavigate, compact = false, labels,
}: TeamDiagramProps) => {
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
  const thumbnail = compact && !expanded
  const canvas = (
    <div ref={viewport}
      className={`team-diagram-viewport${fit ? ' team-diagram-fit' : ''}${thumbnail ? ' team-diagram-thumbnail' : ''}`}
      tabIndex={thumbnail ? undefined : 0} aria-label={thumbnail ? undefined : labels?.scroll ?? t('scroll')}
      aria-hidden={thumbnail ? true : undefined}>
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
  const relationships = list ? <TeamDiagramList graph={list} title={labels?.accessibleList}
    onNavigate={onNavigate ? (href) => { setExpanded(false); onNavigate(href) } : undefined} /> : null
  // The dashed arrow is explained only where one is drawn.
  const legend = labels?.legend
    ?? (list?.edges.some((edge) => edge.temporary) ? `${t('legend')} ${t('legendTemporary')}` : t('legend'))
  const fitControl = (
    <button className="admin-button admin-button-secondary admin-button-compact" type="button"
      onClick={(event) => { event.stopPropagation(); setFit((value) => !value) }} aria-pressed={fit}>
      {fit ? t('actualSize') : t('fit')}
    </button>
  )
  return (
    <div className="team-diagram" data-testid="team-diagram">
      <div className="team-diagram-card">
        <div className="team-diagram-controls">
          {proposed ? <strong className="text-xs text-[color:var(--tx2)]">{t('proposed')}</strong> : null}
          {!compact ? fitControl : null}
          <button className="admin-button admin-button-secondary admin-button-compact" type="button"
            onClick={(event) => { event.stopPropagation(); setExpanded(true) }}>{t('expand')}</button>
        </div>
        {!graph || failed ? (
          <p className="team-diagram-status" role="status">
            {pending ? t('pending') : t('invalid')}
          </p>
        ) : !visible ? <p role="status" className="team-diagram-status">{t('rendering')}</p> : null}
        {compact ? (
          // Keep the trigger mounted and focusable until Dialog captures focus;
          // hiding or removing it first loses the framework's restore target.
          <button className="team-diagram-thumbnail-button" type="button" aria-label={t('expand')}
            onClick={(event) => { event.stopPropagation(); setExpanded(true) }}>{!expanded ? canvas : null}</button>
        ) : !expanded ? canvas : null}
      </div>
      <p className="team-diagram-legend">{legend}</p>
      {!expanded ? relationships : null}
      <Dialog open={expanded} onClose={() => setExpanded(false)} size="full" title={labels?.title ?? t('title')}
        headerActions={fitControl}>
        <div className="min-h-0 overflow-auto">
          <div className="team-diagram-card">{canvas}</div>
          <p className="team-diagram-legend">{legend}</p>
          {relationships}
        </div>
      </Dialog>
    </div>
  )
}

export const ProposedTeamDiagram = ({ source, pending = false }: { source: string; pending?: boolean }) => {
  const graph = useMemo(() => parseTeamDiagram(source), [source])
  return <TeamDiagram graph={graph} pending={pending} proposed />
}
