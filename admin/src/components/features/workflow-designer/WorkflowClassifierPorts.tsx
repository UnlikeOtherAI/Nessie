import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CANVAS_CLASSIFIER_PORT_ROW_HEIGHT,
  CANVAS_CLASSIFIER_STOPS_HEIGHT,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  nodeThemes,
} from '../../../lib/workflow-designer/constants'
import { classifierOutcomeLabel, readClassifierKind } from '../../../lib/workflow-designer/classifier'
import { getClassifierPortOffsetY } from '../../../lib/workflow-designer/geometry'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowHoveredHandle,
} from '../../../lib/workflow-designer/types'
import type { WorkflowStepRunRecord } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'

type WorkflowClassifierPortsProps = {
  connections: WorkflowConnection[]
  hoveredHandle: WorkflowHoveredHandle | null
  invalidDraftTarget: WorkflowHoveredHandle | null
  node: WorkflowCanvasNode
  /** The "+" on an open outcome: opens the step menu beside it. */
  onAddAfter?: (nodeId: string, element: HTMLElement, port?: string) => void
  onConnectionStart: (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => void
  readOnly: boolean
  stepRun?: WorkflowStepRunRecord
  /** The viewport's zoom, so the screen-sized "+" can undo it. */
  zoom: number
}

/** Where the "+" that adds an outcome's first step sits, right of its connector. */
const ADD_AFTER_OFFSET = 30

/** The outcome a finished test run took, with the value the classifier gave it. */
const readTakenOutcome = (stepRun: WorkflowStepRunRecord | undefined) => {
  const output = stepRun?.status === 'completed' && stepRun.output && typeof stepRun.output === 'object'
    ? (stepRun.output as Record<string, unknown>)
    : null
  return typeof output?.outcome === 'string'
    ? { id: output.outcome, value: typeof output.value === 'number' ? output.value : null }
    : null
}

/**
 * A classifier card's paths out (docs/standards/workflow-classifier.md → "In
 * the designer"): one row per outcome that continues, each with its own
 * connector on the card's edge and, while nothing leaves it, the "+" that
 * adds its first step. The rows sit where `getNodeOutputAnchor` says they do,
 * so a connection always meets its connector. Outcomes that stop have no row;
 * one closing line names them.
 */
export const WorkflowClassifierPorts = ({
  connections,
  hoveredHandle,
  invalidDraftTarget,
  node,
  onAddAfter,
  onConnectionStart,
  readOnly,
  stepRun,
  zoom,
}: WorkflowClassifierPortsProps) => {
  const { t } = useTranslation('workflows')
  const theme = nodeThemes.classifier
  const kind = readClassifierKind(node.config)
  const outcomes = listWorkflowClassifierOutcomes(node.config)
  const ports = outcomes.filter((outcome) => !outcome.stops)
  const stopped = outcomes.filter((outcome) => outcome.stops).map((outcome) => classifierOutcomeLabel(outcome, kind))
  const taken = readTakenOutcome(stepRun)
  const rowTop = (index: number) => getClassifierPortOffsetY(index) - CANVAS_CLASSIFIER_PORT_ROW_HEIGHT / 2

  return (
    <>
      {ports.length === 0 ? (
        <div
          className="absolute inset-x-3 flex items-center text-[11px] text-[var(--muted)]"
          style={{ height: CANVAS_CLASSIFIER_PORT_ROW_HEIGHT, top: rowTop(0) }}
        >
          {t('classify.noPathOut')}
        </div>
      ) : null}

      {ports.map((port, index) => {
        const label = classifierOutcomeLabel(port, kind)
        const isConnected = connections.some(
          (connection) => connection.fromNodeId === node.id && connection.fromPort === port.id,
        )
        const isHovered =
          hoveredHandle?.nodeId === node.id && hoveredHandle.kind === 'output' && hoveredHandle.port === port.id
        const isInvalid =
          invalidDraftTarget?.nodeId === node.id
          && invalidDraftTarget.kind === 'output'
          && invalidDraftTarget.port === port.id
        const isTaken = taken?.id === port.id
        const connectLabel = t('classify.connectFromOutcome', { node: node.label, outcome: label })
        const addLabel = t('classify.addStepAfterOutcome', { node: node.label, outcome: label })
        return (
          <div
            className="pointer-events-none absolute inset-x-0"
            data-workflow-outcome={port.id}
            key={port.id}
            style={{ height: CANVAS_CLASSIFIER_PORT_ROW_HEIGHT, top: rowTop(index) }}
          >
            <div className="flex h-full items-center justify-end gap-1.5 pl-3 pr-3">
              {isTaken && taken.value !== null ? (
                <span className="text-[10px] font-medium text-[var(--muted)]">
                  {t('classify.takenValue', { value: Math.round(taken.value) })}
                </span>
              ) : null}
              <span
                className="max-w-[150px] truncate rounded-md px-2 py-0.5 text-[11px] font-medium leading-4"
                style={{
                  backgroundColor: isTaken ? theme.border : theme.badgeBackground,
                  color: isTaken ? 'var(--surface-inverse)' : 'var(--ink)',
                }}
                title={label}
              >
                {label}
              </span>
            </div>

            {readOnly ? null : (
              <button
                aria-label={connectLabel}
                className={[
                  'workflow-node-handle pointer-events-auto absolute -right-3 top-1/2 flex -translate-y-1/2',
                  'items-center justify-center transition-transform',
                  isHovered ? 'scale-125' : 'hover:scale-125',
                ].join(' ')}
                data-workflow-handle-kind="output"
                data-workflow-node-id={node.id}
                data-workflow-port={port.id}
                onPointerDown={(event) => onConnectionStart(event, node.id, 'output', port.id)}
                title={connectLabel}
                type="button"
              >
                <span
                  className="block h-3 w-3 rounded-full border-2"
                  style={{
                    backgroundColor: isInvalid
                      ? 'var(--danger-strong)'
                      : isConnected || isHovered ? theme.border : 'var(--surface-inverse)',
                    borderColor: isInvalid ? 'var(--danger-strong)' : theme.border,
                  }}
                />
              </button>
            )}

            {!readOnly && onAddAfter && !isConnected ? (
              <>
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 border-t border-dashed border-[var(--border-strong)]"
                  style={{ left: CANVAS_NODE_WIDTH + 6, width: ADD_AFTER_OFFSET - 6 }}
                />
                <button
                  aria-label={addLabel}
                  className="workflow-node-action pointer-events-auto absolute top-1/2 inline-flex items-center justify-center rounded-full border border-dashed border-[var(--border-strong)] bg-[var(--surface-inverse)] text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  data-workflow-node-add={node.id}
                  data-workflow-port={port.id}
                  onClick={(event) => onAddAfter(node.id, event.currentTarget, port.id)}
                  onPointerDown={(event) => event.stopPropagation()}
                  style={{
                    left: CANVAS_NODE_WIDTH + ADD_AFTER_OFFSET,
                    transform: `translateY(-50%) scale(${1 / zoom})`,
                    transformOrigin: 'left center',
                  }}
                  title={addLabel}
                  type="button"
                >
                  <Icon name="plus" size="sm" />
                </button>
              </>
            ) : null}
          </div>
        )
      })}

      {stopped.length > 0 ? (
        <div
          className="pointer-events-none absolute inset-x-3 flex items-center text-[11px] text-[var(--muted)]"
          data-workflow-stops
          style={{
            height: CANVAS_CLASSIFIER_STOPS_HEIGHT,
            top: CANVAS_NODE_HEIGHT + Math.max(1, ports.length) * CANVAS_CLASSIFIER_PORT_ROW_HEIGHT,
          }}
        >
          <span className="truncate">{t('classify.stopsOn', { outcomes: stopped.join(', ') })}</span>
        </div>
      ) : null}
    </>
  )
}
