import { useTranslation } from 'react-i18next'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  nodeThemes,
} from '../../../lib/workflow-designer/constants'
import type {
  WorkflowCanvasNode as WorkflowCanvasNodeType,
  WorkflowConnection,
  WorkflowHoveredHandle,
} from '../../../lib/workflow-designer/types'
import type { WorkflowStepRunRecord } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'

// Live run-state colours as semantic tokens, so they theme along with the
// rest of the app (see constants.ts for the node-type palette).
const STEP_RUN_COLORS: Record<WorkflowStepRunRecord['status'], string> = {
  blocked: 'var(--warning)',
  completed: 'var(--success)',
  failed: 'var(--danger)',
  pending: 'var(--muted)',
  running: 'var(--warning)',
  skipped: 'var(--muted)',
}

/**
 * One step on the canvas (docs/standards/workflow-designer.md → "A step"):
 * its kind's icon in its kind's colour, its name, and one line of detail
 * only when it says something the name does not — an agent's role, a tool
 * that needs approval, or what the step did in the last test run. A trigger
 * has a rounded leading edge and no input, because nothing runs before it.
 * Hovering or selecting a step shows its one action, Remove.
 */

type WorkflowCanvasNodeProps = {
  node: WorkflowCanvasNodeType
  connections: WorkflowConnection[]
  hoveredHandle: WorkflowHoveredHandle | null
  invalidDraftTarget: WorkflowHoveredHandle | null
  selectedNodeId: string | null
  stepRun?: WorkflowStepRunRecord
  isDragging: boolean
  onNodePointerDown: (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => void
  onConnectionStart: (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
  ) => void
  onRemove?: (nodeId: string) => void
  readOnly?: boolean
}

export const WorkflowCanvasNode = ({
  node,
  connections,
  hoveredHandle,
  invalidDraftTarget,
  selectedNodeId,
  stepRun,
  isDragging,
  onNodePointerDown,
  onConnectionStart,
  onRemove,
  readOnly = false,
}: WorkflowCanvasNodeProps) => {
  const { t } = useTranslation('workflows')
  const theme = nodeThemes[node.type]
  const isTrigger = node.type === 'trigger'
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

  // The detail line, only when it adds to the name.
  const metaDetail = (() => {
    if (!node.meta) return undefined
    if (node.type === 'tool') return node.meta === 'restricted' ? t('restricted') : undefined
    if (node.type === 'transform') return undefined
    const text = isTrigger ? t(`triggerType.${node.meta}`, { defaultValue: node.meta }) : node.meta
    return text === node.label ? undefined : text
  })()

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
      style={{
        height: CANVAS_NODE_HEIGHT,
        left: node.x,
        top: node.y,
        width: CANVAS_NODE_WIDTH,
      }}
    >
      {!readOnly && onRemove ? (
        <div
          className={[
            'absolute -top-9 right-0 flex items-center rounded-md border border-[var(--line)]',
            'bg-[var(--surface-inverse)] p-0.5 shadow-[0_1px_2px_var(--scrim-weak)] transition-opacity',
            isSelected
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 '
                + 'group-focus-within:pointer-events-auto group-focus-within:opacity-100',
          ].join(' ')}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            aria-label={t('removeStep')}
            className="workflow-node-action inline-flex items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-inverse-2)] hover:text-[var(--danger-text)]"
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
          'flex h-full select-none items-center gap-2.5 border bg-[var(--surface-inverse)] pr-3',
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
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: theme.badgeBackground, color: theme.border }}
        >
          <Icon name={theme.icon} size="md" title={t(node.type)} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-4 text-[var(--ink)]">
            {node.label}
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
            <span className="mt-0.5 block truncate text-[11px] leading-4 text-[var(--muted)]">
              {metaDetail}
            </span>
          ) : null}
        </span>
      </div>

      {!readOnly && !isTrigger ? (
        <button
          aria-label={t('connectInto', { node: node.label })}
          className={`${handleClass(isHoveredInput)} -left-3`}
          data-workflow-handle-kind="input"
          data-workflow-node-id={node.id}
          onPointerDown={(event) => onConnectionStart(event, node.id, 'input')}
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

      {!readOnly ? (
        <button
          aria-label={t('connectFrom', { node: node.label })}
          className={`${handleClass(isHoveredOutput)} -right-3`}
          data-workflow-handle-kind="output"
          data-workflow-node-id={node.id}
          onPointerDown={(event) => onConnectionStart(event, node.id, 'output')}
          type="button"
        >
          <span
            className="block h-3 w-3 rounded-full border-2"
            style={{
              backgroundColor: isInvalidOutputTarget
                ? 'var(--danger-strong)'
                : hasOutgoingConnection || isHoveredOutput
                  ? theme.border
                  : 'var(--surface-inverse)',
              borderColor: isInvalidOutputTarget ? 'var(--danger-strong)' : theme.border,
            }}
          />
        </button>
      ) : null}
    </div>
  )
}
