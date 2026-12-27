import { useTranslation } from 'react-i18next'
import { useId, useState } from 'react'
import type {
  CSSProperties,
  Dispatch,
  HTMLAttributes,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  SetStateAction,
} from 'react'
import { CANVAS_GRID_SIZE } from '../../../lib/workflow-designer/constants'
import { getConnectionGeometry } from '../../../lib/workflow-designer/geometry'
import type {
  WorkflowCanvasNode as WorkflowCanvasNodeType,
  WorkflowConnection,
  WorkflowConnectionLayout,
  WorkflowDraftConnection,
  WorkflowHoveredHandle,
} from '../../../lib/workflow-designer/types'
import { IDENTITY_VIEWPORT, type WorkflowViewport } from '../../../lib/workflow-designer/viewport'
import type { WorkflowStepRunRecord } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { WorkflowCanvasControls } from './WorkflowCanvasControls'
import { WorkflowCanvasNode } from './WorkflowCanvasNode'
import type { ConnectorSelection } from './connector-button'

/**
 * The canvas: a dot-grid floor with a world layer on it that the viewport
 * translates and scales (docs/standards/workflow-designer.md). Connections
 * and steps are drawn in world coordinates inside that layer; the zoom
 * cluster and the empty state sit on the floor, outside it, so they never
 * scale. The same component renders read-only previews with no controls.
 */

type WorkflowCanvasProps = {
  className?: string
  canvasRef: MutableRefObject<HTMLDivElement | null>
  /** The viewport's and the context menu's handlers, merged by the page, plus the focus tabIndex. */
  canvasProps?: HTMLAttributes<HTMLDivElement>
  connections: WorkflowConnection[]
  connectionLayouts: WorkflowConnectionLayout[]
  /** Fit, reset and the two zoom steps; absent on a read-only preview. */
  controls?: {
    onFit: () => void
    onResetZoom: () => void
    onZoomIn: () => void
    onZoomOut: () => void
  }
  draftConnection: WorkflowDraftConnection | null
  /** Drawn over the floor when there are no steps. */
  emptyState?: ReactNode
  hoveredHandle: WorkflowHoveredHandle | null
  hoveredConnectionId: string | null
  setHoveredConnectionId: Dispatch<SetStateAction<string | null>>
  invalidDraftTarget: WorkflowHoveredHandle | null
  isPanning?: boolean
  /** The hand shows a grab cursor; the arrow the ordinary one. */
  handTool?: boolean
  nodes: WorkflowCanvasNodeType[]
  /** Each step's agent's or tool's own name, for its detail line. */
  sourceLabels?: Map<string, string>
  selectedNodeId: string | null
  stepRunsByNodeId: Map<string, WorkflowStepRunRecord>
  dragStateRef: MutableRefObject<{ nodeId: string } | null>
  onNodeActivate?: (nodeId: string) => void
  connectorSelection?: ConnectorSelection
  onNodePointerDown: (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => void
  onNodeAddAfter?: (nodeId: string, element: HTMLElement, port?: string) => void
  onNodeRemove?: (nodeId: string) => void
  onConnectionStart: (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => void
  onConnectionDelete: (connectionId: string) => void
  /** Uses the exact graph renderer without any editing affordances. */
  readOnly?: boolean
  style?: CSSProperties
  /** The step palette, standing on the floor; absent on a read-only preview. */
  toolbar?: ReactNode
  viewport?: WorkflowViewport
}

export const WorkflowCanvas = ({
  canvasRef,
  canvasProps,
  className,
  connections,
  connectionLayouts,
  controls,
  draftConnection,
  emptyState,
  hoveredHandle,
  hoveredConnectionId,
  setHoveredConnectionId,
  invalidDraftTarget,
  isPanning = false,
  handTool = false,
  nodes,
  selectedNodeId,
  stepRunsByNodeId,
  dragStateRef,
  onNodeActivate,
  connectorSelection,
  onNodePointerDown,
  onNodeAddAfter,
  onNodeRemove,
  onConnectionStart,
  onConnectionDelete,
  readOnly = false,
  sourceLabels,
  style,
  toolbar,
  viewport = IDENTITY_VIEWPORT,
}: WorkflowCanvasProps) => {
  const { t } = useTranslation('workflows')
  const arrowId = useId().replaceAll(':', '') + '-return'
  const [tapped, setTapped] = useState<string | null>(null)
  const gridPitch = CANVAS_GRID_SIZE * viewport.zoom
  return (
    <div
      ref={canvasRef}
      aria-label={readOnly ? undefined : t('canvasAria')}
      {...canvasProps}
      onPointerDownCapture={(event) => {
        canvasProps?.onPointerDownCapture?.(event)
        if (event.target instanceof Element && !event.target.closest('[data-workflow-connection],[data-connection-delete-id]')) setTapped(null)
      }}
      className={[
        'relative flex-1 touch-none select-none overflow-hidden bg-[var(--main)] outline-none',
        'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]',
        readOnly ? '' : isPanning ? 'cursor-grabbing' : handTool ? 'cursor-grab' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid={readOnly ? undefined : 'workflow-canvas'}
      style={{
        ...style,
        backgroundImage:
          'radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--tx3) 34%, transparent) 1px, transparent 0)',
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        backgroundSize: `${gridPitch}px ${gridPitch}px`,
      }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        data-testid={readOnly ? undefined : 'workflow-canvas-world'}
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
      >
        <svg
          className="pointer-events-none absolute left-0 top-0 z-10 overflow-visible"
          height="1"
          width="1"
        >
          <defs>
            <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 Z" fill="var(--lnk)" />
            </marker>
          </defs>
          {connectionLayouts.map((connectionLayout) => {
            const hovered = (tapped ?? hoveredConnectionId) === connectionLayout.id
            return (
              <g
                key={connectionLayout.id}
                className={readOnly ? 'pointer-events-none' : 'pointer-events-auto'}
                data-workflow-connection={connectionLayout.id}
              >
                <path
                  d={connectionLayout.path}
                  fill="none"
                  stroke={hovered || connectionLayout.loop ? 'var(--lnk)' : 'var(--tx3)'}
                  markerEnd={connectionLayout.loop ? `url(#${arrowId})` : undefined}
                  strokeDasharray={connectionLayout.loop ? '9 5' : connectionLayout.watches ? '3 6' : undefined}
                  strokeLinecap="round"
                  strokeWidth={hovered ? 2.5 : 2}
                />
                <path
                  className="cursor-pointer"
                  onPointerDown={event => {
                    if (readOnly) return
                    event.stopPropagation()
                    setTapped(connectionLayout.id)
                  }}
                  d={connectionLayout.path}
                  fill="none"
                  onMouseEnter={() => setHoveredConnectionId(connectionLayout.id)}
                  onMouseLeave={(event) => {
                    const relatedTarget = event.relatedTarget
                    if (
                      relatedTarget instanceof Element &&
                      relatedTarget.closest(
                        `[data-connection-delete-id="${connectionLayout.id}"]`,
                      )
                    ) {
                      return
                    }

                    setHoveredConnectionId((currentHoveredConnectionId) =>
                      currentHoveredConnectionId === connectionLayout.id
                        ? null
                        : currentHoveredConnectionId,
                    )
                  }}
                  stroke="transparent"
                  strokeWidth={Math.max(18, 22 / viewport.zoom)}
                />
              </g>
            )
          })}

          {draftConnection ? (
            <path
              d={getConnectionGeometry(
                { x: draftConnection.startX, y: draftConnection.startY },
                { x: draftConnection.x, y: draftConnection.y },
              ).path}
              fill="none"
              stroke={draftConnection.color}
              strokeDasharray="6 6"
              strokeLinecap="round"
              strokeWidth="2"
            />
          ) : null}
        </svg>

        {connectionLayouts.map((connectionLayout) =>
          !readOnly && (tapped ?? hoveredConnectionId) === connectionLayout.id ? (
            <button
              aria-label={t('removeConnection')}
              key={connectionLayout.id}
              className="absolute z-40 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--panel)] text-[var(--tx)] shadow-[0_1px_2px_var(--scrim-weak)] hover:text-[var(--danger)]"
              data-connection-delete-id={connectionLayout.id}
              onClick={() => {
                setTapped(null)
                onConnectionDelete(connectionLayout.id)
              }}
              onMouseEnter={() => setHoveredConnectionId(connectionLayout.id)}
              onMouseLeave={() =>
                setHoveredConnectionId((currentHoveredConnectionId) =>
                  currentHoveredConnectionId === connectionLayout.id
                    ? null
                    : currentHoveredConnectionId,
                )
              }
              onPointerDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
              style={{
                left: connectionLayout.midpoint.x,
                top: connectionLayout.midpoint.y,
                // Stays 28 px on screen whatever the zoom.
                transform: `translate(-50%, -50%) scale(${1 / viewport.zoom})`,
              }}
              title={t('removeConnection')}
              type="button"
            >
              <Icon name="trash" size="sm" />
            </button>
          ) : null,
        )}

        {nodes.map((node) => (
          <WorkflowCanvasNode
            key={node.id}
            node={node}
            connections={connections}
            hoveredHandle={hoveredHandle}
            invalidDraftTarget={invalidDraftTarget}
            selectedNodeId={selectedNodeId}
            stepRun={stepRunsByNodeId.get(node.id)}
            isDragging={dragStateRef.current?.nodeId === node.id}
            readOnly={readOnly}
            onNodeActivate={onNodeActivate}
            connectorSelection={connectorSelection}
            onNodePointerDown={onNodePointerDown}
            onConnectionStart={onConnectionStart}
            onAddAfter={onNodeAddAfter}
            onRemove={onNodeRemove}
            sourceLabel={sourceLabels?.get(node.id)}
            zoom={viewport.zoom}
          />
        ))}
      </div>

      {!readOnly && nodes.length === 0 ? emptyState : null}

      {!readOnly ? toolbar : null}

      {controls ? (
        <WorkflowCanvasControls
          onFit={controls.onFit}
          onResetZoom={controls.onResetZoom}
          onZoomIn={controls.onZoomIn}
          onZoomOut={controls.onZoomOut}
          zoom={viewport.zoom}
        />
      ) : null}
    </div>
  )
}
