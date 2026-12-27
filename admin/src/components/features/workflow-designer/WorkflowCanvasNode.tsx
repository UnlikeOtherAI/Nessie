import { useTranslation } from 'react-i18next'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  CANVAS_NODE_HANDLE_Y,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  nodeThemes,
} from '../../../lib/workflow-designer/constants'
import { getNodeHeight } from '../../../lib/workflow-designer/geometry'
import { getWorkflowNodeDetail } from '../../../lib/workflow-designer/node-sources'
import type {
  WorkflowCanvasNode as WorkflowCanvasNodeType,
  WorkflowConnection,
  WorkflowHoveredHandle,
} from '../../../lib/workflow-designer/types'
import type { WorkflowStepRunRecord } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { WorkflowClassifierPorts } from './WorkflowClassifierPorts'
import { connectorButton, type ConnectorSelection } from './connector-button'

// Live run-state colours as semantic tokens, so they theme along with the
// rest of the app (see constants.ts for the node-type palette).
const STEP_RUN_COLORS: Record<WorkflowStepRunRecord['status'], string> = {
  blocked: 'var(--warning)',
  completed: 'var(--success)',
  failed: 'var(--danger)',
  pending: 'var(--tx2)',
  running: 'var(--warning)',
  skipped: 'var(--tx2)',
}

/** Where the "+" that adds the next step sits, right of an open output. */
const ADD_AFTER_OFFSET = 30

/**
 * One step on the canvas (docs/standards/workflow-designer.md → "A step"):
 * its kind's icon in its kind's colour, its name, and one line of detail
 * only when it says something the name does not — which agent or tool does
 * the work, a tool that is restricted, or what the step did in the last test
 * run (`getWorkflowNodeDetail`). A trigger has a rounded leading edge and no
 * input, because nothing runs before it. An output nothing leaves carries a
 * "+" that adds the next step after it; hovering or selecting a step shows its
 * one action, Remove. A classifier has no single output: its paths out are
 * listed under its name, one connector each (`WorkflowClassifierPorts`).
 */

type WorkflowCanvasNodeProps = {
  node: WorkflowCanvasNodeType
  connections: WorkflowConnection[]
  hoveredHandle: WorkflowHoveredHandle | null
  invalidDraftTarget: WorkflowHoveredHandle | null
  selectedNodeId: string | null
  stepRun?: WorkflowStepRunRecord
  isDragging: boolean
  onNodeActivate?: (nodeId: string) => void
  connectorSelection?: ConnectorSelection
  onNodePointerDown: (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => void
  onConnectionStart: (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => void
  /** The "+" on an open output: opens the step menu beside it. */
  onAddAfter?: (nodeId: string, element: HTMLElement, port?: string) => void
  onRemove?: (nodeId: string) => void
  readOnly?: boolean
  /** The agent's or tool's own name, for the detail line. */
  sourceLabel?: string
  /** The viewport's zoom, so screen-sized controls can undo it. */
  zoom?: number
}

export const WorkflowCanvasNode = ({
  node,
  connections,
  hoveredHandle,
  invalidDraftTarget,
  selectedNodeId,
  stepRun,
  isDragging,
  onNodeActivate,
  connectorSelection,
  onNodePointerDown,
  onConnectionStart,
  onAddAfter,
  onRemove,
  readOnly = false,
  sourceLabel,
  zoom = 1,
}: WorkflowCanvasNodeProps) => {
  const { t } = useTranslation('workflows')
  const theme = nodeThemes[node.type]
  const isTrigger = node.type === 'trigger'
  const isClassifier = node.type === 'classifier'
  const hasIncomingConnection = connections.some(
    (connection) => connection.toNodeId === node.id,
  )
  const hasOutgoingConnection = connections.some(
    (connection) => connection.fromNodeId === node.id,
  )
  const isHoveredInput =
    hoveredHandle?.nodeId === node.id && hoveredHandle.kind === 'input'
  const isHoveredOutput =
    hoveredHandle?.nodeId === node.id && hoveredHandle.kind === 'output'
  const isInvalidInputTarget =
    invalidDraftTarget?.nodeId === node.id &&
    invalidDraftTarget.kind === 'input'
  const isInvalidOutputTarget =
    invalidDraftTarget?.nodeId === node.id &&
    invalidDraftTarget.kind === 'output'
  const isSelected = selectedNodeId === node.id
  const metaDetail = node.meta === 'v2' ? sourceLabel : getWorkflowNodeDetail(node, sourceLabel)
  // Screen-sized controls undo the world's zoom so they stay the same size.
  const unscaled = `scale(${1 / zoom})`

  const handleClass = (hovered: boolean) =>
    [
      'workflow-node-handle absolute top-1/2 flex -translate-y-1/2 items-center justify-center',
      'transition-transform',
      hovered ? 'scale-125' : 'hover:scale-125',
    ].join(' ')

  return (
    <div
      className={['group absolute', isDragging ? 'z-30' : 'z-20'].join(' ')}
      data-workflow-node-id={node.id}
      data-selected={isSelected ? 'true' : undefined}
      data-workflow-node-kind={node.type}
      style={{
        height: getNodeHeight(node),
        left: node.x,
        top: node.y,
        width: CANVAS_NODE_WIDTH,
      }}
    >
      {!readOnly && onRemove ? (
        <div
          className={[
            'absolute -top-9 right-0 flex items-center rounded-md border border-[var(--line)]',
            'bg-[var(--panel)] p-0.5 shadow-[0_1px_2px_var(--scrim-weak)] transition-opacity',
            isSelected
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 '
                + 'group-focus-within:pointer-events-auto group-focus-within:opacity-100',
          ].join(' ')}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            aria-label={t('removeStep')}
            className="workflow-node-action inline-flex items-center justify-center rounded text-[var(--tx)] hover:bg-[var(--main-hover)] hover:text-[var(--danger)]"
            onClick={() => onRemove(node.id)}
            title={t('removeStep')}
            type="button"
          >
            <Icon name="trash" size="sm" />
          </button>
        </div>
      ) : null}

      <div
        className={[
          'flex h-full select-none items-start border bg-[var(--panel)] pr-3',
          'shadow-[0_1px_2px_var(--scrim-weak)] transition-[border-color,box-shadow]',
          isTrigger ? 'rounded-l-[28px] rounded-r-xl pl-3' : 'rounded-xl pl-2.5',
          readOnly ? '' : 'cursor-grab active:cursor-grabbing',
          isSelected ? 'outline outline-2 outline-offset-2' : 'hover:border-[var(--border-strong)]',
        ].join(' ')}
        data-workflow-node-card
        onPointerDown={readOnly ? undefined : (event) => onNodePointerDown(event, node.id)}
        style={{
          borderColor: isSelected ? theme.border : 'var(--line)',
          outlineColor: theme.border,
          userSelect: 'none',
        }}
      >
        <span
          className="flex min-w-0 flex-1 items-center gap-2.5"
          // The card's border takes a pixel off each edge of the row.
          style={{ height: CANVAS_NODE_HEIGHT - 2 }}
        >
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: theme.badgeBackground, color: theme.border }}
        >
          <Icon name={theme.icon} size="md" title={t(node.type)} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-4 text-[var(--tx)]">
            {onNodeActivate && !readOnly
              ? <button type="button" className="block w-full truncate text-left" data-workflow-step-name
                aria-expanded={isSelected} aria-label={node.label.trim() ? undefined : t(node.type)}
                onClick={event => { if (event.detail === 0) onNodeActivate(node.id) }}>{node.label}</button>
              : node.label}
          </span>
          {stepRun ? (
            <span
              className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium leading-4"
              style={{ color: STEP_RUN_COLORS[stepRun.status] }}
            >
              <span
                className={[
                  'inline-block h-1.5 w-1.5 shrink-0 rounded-full',
                  stepRun.status === 'running' ? 'animate-pulse' : '',
                ].join(' ')}
                style={{ background: STEP_RUN_COLORS[stepRun.status] }}
              />
              <span className="truncate">
                {t(`stepStatus.${stepRun.status}`, { defaultValue: stepRun.status })}
              </span>
            </span>
          ) : metaDetail ? (
            <span className="mt-0.5 block truncate text-[11px] leading-4 text-[var(--tx2)]">
              {metaDetail}
            </span>
          ) : null}
        </span>
        </span>
      </div>

      {isClassifier ? (
        <WorkflowClassifierPorts
          connections={connections}
          hoveredHandle={hoveredHandle}
          invalidDraftTarget={invalidDraftTarget}
          node={node}
          onAddAfter={onAddAfter}
          connectorSelection={connectorSelection}
          onConnectionStart={onConnectionStart}
          readOnly={readOnly}
          stepRun={stepRun}
          zoom={zoom}
        />
      ) : null}

      {!readOnly && !isTrigger ? (
        <button
          aria-label={t('connectInto', { node: node.label })}
          className={`${handleClass(isHoveredInput)} -left-3`}
          {...connectorButton(connectorSelection, { nodeId: node.id, kind: 'input' })}
          onPointerDown={(event) => onConnectionStart(event, node.id, 'input')}
          style={{ top: CANVAS_NODE_HANDLE_Y }}
          title={t('connectInto', { node: node.label })}
          type="button"
        >
          <span
            className="block h-4 w-1.5 rounded-sm"
            style={{
              backgroundColor: isInvalidInputTarget
                ? 'var(--danger-strong)'
                : isHoveredInput || hasIncomingConnection
                  ? theme.border
                  : 'var(--border-strong)',
            }}
          />
        </button>
      ) : null}

      {!readOnly && !isClassifier ? (
        <button
          aria-label={t('connectFrom', { node: node.label })}
          className={`${handleClass(isHoveredOutput)} -right-3`}
          {...connectorButton(connectorSelection, { nodeId: node.id, kind: 'output' })}
          onPointerDown={(event) => onConnectionStart(event, node.id, 'output')}
          title={t('connectFrom', { node: node.label })}
          type="button"
        >
          <span
            className="block h-3 w-3 rounded-full border-2"
            style={{
              backgroundColor: isInvalidOutputTarget
                ? 'var(--danger-strong)'
                : hasOutgoingConnection || isHoveredOutput
                  ? theme.border
                  : 'var(--panel)',
              borderColor: isInvalidOutputTarget ? 'var(--danger-strong)' : theme.border,
            }}
          />
        </button>
      ) : null}

      {!readOnly && !isClassifier && onAddAfter && !hasOutgoingConnection ? (
        <>
          <span
            aria-hidden="true"
            className="absolute top-1/2 border-t border-dashed border-[var(--border-strong)]"
            style={{ left: CANVAS_NODE_WIDTH + 6, width: ADD_AFTER_OFFSET - 6 }}
          />
          <button
            aria-label={t('addStepAfter', { node: node.label })}
            className="workflow-node-action absolute top-1/2 inline-flex items-center justify-center rounded-full border border-dashed border-[var(--border-strong)] bg-[var(--panel)] text-[var(--tx2)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            data-workflow-node-add={node.id}
            onClick={(event) => onAddAfter(node.id, event.currentTarget)}
            onPointerDown={(event) => event.stopPropagation()}
            style={{
              left: CANVAS_NODE_WIDTH + ADD_AFTER_OFFSET,
              transform: `translateY(-50%) ${unscaled}`,
              transformOrigin: 'left center',
            }}
            title={t('addStepAfter', { node: node.label })}
            type="button"
          >
            <Icon name="plus" size="sm" />
          </button>
        </>
      ) : null}
    </div>
  )
}
