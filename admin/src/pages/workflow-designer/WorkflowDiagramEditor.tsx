import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { workflowOrder, type WorkflowEdgeV2, type WorkflowGraphV2, type WorkflowNodeV2 } from '@nessie/schemas'
import { WorkflowCanvas } from '../../components/features/workflow-designer/WorkflowCanvas'
import { WorkflowUnitInspector, type UnitEditor } from '../../components/features/workflow-designer/WorkflowUnitInspector'
import { WorkflowV2Inspector } from '../../components/features/workflow-designer/WorkflowV2Inspector'
import { newNode, nodeKinds, workflowDiagram } from '../../lib/workflow-designer/graph-v2'
import { useWorkflowViewport } from './useWorkflowViewport'

export function WorkflowDiagramEditor({ graph, change, context, disabled, units }: {
  units?: UnitEditor
  graph: WorkflowGraphV2
  change: (graph: WorkflowGraphV2) => void
  context?: Record<string, Record<string, unknown>>
  disabled: boolean
}) {
  const { t } = useTranslation('workflows')
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ nodeId: string; x: number; y: number; dx: number; dy: number } | null>(null)
  const [selected, select] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [origin, setOrigin] = useState<{ id: string; outcome?: string }>()
  const [error, setError] = useState('')
  const { nodes, connections, layouts } = useMemo(() => workflowDiagram(graph), [graph])
  const current = graph.nodes.find(n => n.id === selected)
  const monitor = graph.monitors.find(m => m.id === selected)
  const viewport = useWorkflowViewport({ canvasRef, nodes, onBackgroundClick: () => { select(null); setOrigin(undefined) } })
  const { fit } = viewport
  useEffect(() => {
    if (!canvasRef.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(canvasRef.current)
    return () => observer.disconnect()
  }, [fit])
  const connect = (from: string, to: string, requiredState: WorkflowEdgeV2['requiredState'], outcome?: string) => {
    if (disabled || !from || !to || !graph.nodes.some(n => n.id === to && n.type !== 'trigger')) return
    if (units && graph.edges.some(edge => edge.from === from && edge.to === to)) return
    const edges = [...graph.edges, { id: crypto.randomUUID(), from, to, requiredState, outcome }]
    try { workflowOrder(graph.nodes.map(n => n.id), edges) }
    catch { setError(t('v2.cycle')); return }
    change({ ...graph, edges })
    setError('')
    setOrigin(undefined)
  }
  const choose = (key: string) => {
    if (origin) connect(origin.id, key, 'completed', origin.outcome)
    select(key)
  }
  const start = (e: PointerEvent<HTMLDivElement>, nodeId: string) => {
    if (e.button !== 0) return
    const node = nodes.find(n => n.id === nodeId)!
    drag.current = { nodeId, x: e.clientX, y: e.clientY, dx: node.x, dy: node.y }
    if (viewport.effectiveTool === 'select') {
      e.stopPropagation()
      canvasRef.current?.setPointerCapture(e.pointerId)
    }
  }
  const remove = () => {
    const layout = { ...graph.layout }
    delete layout[selected!]
    change({ ...graph, layout, nodes: graph.nodes.filter(n => n.id !== selected),
      edges: graph.edges.filter(e => e.from !== selected && e.to !== selected),
      monitors: graph.monitors.filter(m => m.id !== selected).map(m =>
        ({ ...m, watches: m.watches.filter(id => id !== selected) })).filter(m => m.watches.length),
      loops: graph.loops.filter(l => ![l.entryNodeId, l.returnFromNodeId, l.exhaustedGateNodeId].includes(selected!)) })
    select(null)
  }
  return <div className="wf-board flex min-h-0 flex-1">
    <WorkflowCanvas canvasRef={canvasRef} canvasProps={{
      ...viewport.canvasProps,
      onPointerMove: e => {
        viewport.canvasProps.onPointerMove(e)
        const d = drag.current
        if (!d || viewport.effectiveTool !== 'select' || disabled) return
        const x = d.dx + (e.clientX - d.x) / viewport.viewport.zoom
        const y = d.dy + (e.clientY - d.y) / viewport.viewport.zoom
        change({ ...graph, layout: { ...graph.layout, [d.nodeId]: { x, y } } })
      },
      onPointerUp: e => {
        viewport.canvasProps.onPointerUp(e)
        const d = drag.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) choose(d.nodeId)
        drag.current = null
      },
      onPointerCancel: e => { viewport.canvasProps.onPointerCancel(e); drag.current = null },
    }} nodes={nodes} connections={connections} connectionLayouts={layouts}
      sourceLabels={new Map(graph.nodes.map(n => [n.id, t(units ? 'v2.workUnit' : 'v2.' + n.type)]))}
      hoveredConnectionId={hover} setHoveredConnectionId={setHover} hoveredHandle={null} invalidDraftTarget={null}
      selectedNodeId={selected} draftConnection={null} dragStateRef={drag} stepRunsByNodeId={new Map()}
      viewport={viewport.viewport} isPanning={viewport.isPanning} handTool={viewport.effectiveTool === 'pan'}
      controls={{ onFit: fit, onResetZoom: viewport.resetZoom, onZoomIn: viewport.zoomIn, onZoomOut: viewport.zoomOut }}
      onNodeActivate={choose} onNodePointerDown={start} onConnectionStart={(e, id, side, outcome) => {
        e.stopPropagation()
        if (side === 'output') setOrigin({ id, outcome })
        else if (origin) connect(origin.id, id, 'completed', origin.outcome)
      }}
      onConnectionDelete={key => {
        if (disabled) return
        change({ ...graph, edges: graph.edges.filter(e => e.id !== key),
          monitors: graph.monitors.map(m => ({ ...m, watches: m.watches.filter(id => m.id + ':' + id !== key) }))
            .filter(m => m.watches.length) })
        setHover(null)
      }}
      toolbar={<div className="wf-bar absolute left-2 right-2 top-2 z-40 rounded-xl shadow-sm">
        <button type="button" aria-pressed={viewport.tool === 'pan'} onClick={() => viewport.setTool(viewport.tool === 'pan' ? 'select' : 'pan')}>
          {t(viewport.tool === 'pan' ? 'panTool' : 'selectTool')}
        </button>
        <select aria-label={t('openStepSettings')} value={selected ?? ''} onChange={e => choose(e.target.value)}>
          <option value="">{t('openStepSettings')}</option>
          {nodes.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}
        </select>
        {units ? <button type="button" disabled={disabled || graph.nodes.length >= 64} onClick={() => {
          const node = { ...newNode('t3_session', t('v2.workUnit')), id: crypto.randomUUID() }
          change({ ...graph, nodes: [...graph.nodes, node], layout: { ...graph.layout, [node.id]: viewport.getInsertionPoint(0) } })
          select(node.id)
        }}>+ {t('v2.workUnit')}</button> : <>
        <select disabled={disabled} aria-label={t('addStep')} value="" onChange={e => {
          const type = e.target.value as WorkflowNodeV2['type']
          const node = newNode(type, t('v2.' + type))
          const point = viewport.getInsertionPoint(0)
          change({ ...graph, nodes: [...graph.nodes, node], layout: { ...graph.layout, [node.id]: point } })
          select(node.id)
        }}>
          <option value="">+ {t('addStep')}</option>
          {nodeKinds.map(kind => <option key={kind} value={kind}>{t('v2.' + kind)}</option>)}
        </select>
        <button type="button" disabled={disabled || !current} onClick={() => {
          if (!current) return
          const id = crypto.randomUUID()
          change({ ...graph, monitors: [...graph.monitors, { type: 'monitor_progress', id, watches: [current.id],
            title: t('v2.monitor_progress'), intervalSeconds: 900, tailMessages: 4, maxCharsPerMessage: 320 }] })
          select(id)
        }}>+ {t('v2.monitor_progress')}</button></>}
        {error && <output>{error}</output>}
        {origin && <button type="button" onClick={() => setOrigin(undefined)}>{t('cancel')}</button>}
      </div>}
    />
    {!disabled && (current || monitor) && <aside className="wf-inspector" aria-label={t('stepSettings')}>
      <header className="flex items-center justify-between">
        <strong>{current?.title ?? monitor?.title}</strong>
        <button type="button" aria-label={t('closeStepSettings')} onClick={() => select(null)}>×</button>
      </header>
      {current && units && <WorkflowUnitInspector editor={units} id={current.id} connect={connect} remove={remove} />}
      {current && !units && <WorkflowV2Inspector key={current.id} node={current} graph={graph} connect={connect} remove={remove}
        context={context} change={next => change({ ...graph, nodes: graph.nodes.map(n => n.id === current.id ? next : n) })} />}
      {monitor && <button type="button" onClick={remove}>{t('v2.remove')}</button>}
      {monitor && <fieldset>
        <legend>{t('v2.monitor_progress')}</legend>
        {(['intervalSeconds', 'tailMessages', 'maxCharsPerMessage', 'afterPosition'] as const).map(key =>
          <label key={key}>{t('v2.' + key)}
            <input type="number" step={1} min={key === 'intervalSeconds' ? 60 : key === 'maxCharsPerMessage' ? 50 : key === 'tailMessages' ? 1 : 0}
              max={key === 'intervalSeconds' ? 86400 : key === 'maxCharsPerMessage' ? 1000 : key === 'tailMessages' ? 5 : Number.MAX_SAFE_INTEGER}
              value={monitor[key] ?? ''} onChange={e => change({ ...graph, monitors: graph.monitors.map(m => m.id === monitor.id
                ? { ...m, [key]: e.target.value === '' ? undefined : Number(e.target.value) } : m) })} />
          </label>)}
      </fieldset>}
      {monitor && <label>{t('v2.watches')}<select multiple value={monitor.watches} onChange={e => change({
        ...graph, monitors: graph.monitors.map(m => m.id === monitor.id
          ? { ...m, watches: Array.from(e.target.selectedOptions, o => o.value) } : m),
      })}>{graph.nodes.map(n => <option value={n.id} key={n.id}>{n.title}</option>)}</select></label>}
    </aside>}
  </div>
}
