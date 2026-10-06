import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CANVAS_CLASSIFIER_HEADER_HEIGHT,
  CANVAS_CLASSIFIER_PORT_ROW_HEIGHT,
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

type WorkflowClassifierPortsProps = {
  connections: WorkflowConnection[]
  hoveredHandle: WorkflowHoveredHandle | null
  invalidDraftTarget: WorkflowHoveredHandle | null
  node: WorkflowCanvasNode
  onConnectionStart: (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => void
  readOnly: boolean
  stepRun?: WorkflowStepRunRecord
}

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
 * A classifier card's paths out: one row per outcome that continues, each
 * with its own connector on the card's edge. The rows sit where
 * `getNodeOutputAnchor` says they do, so a connection always meets its
 * connector.
 */
export const WorkflowClassifierPorts = ({
  connections,
  hoveredHandle,
  invalidDraftTarget,
  node,
  onConnectionStart,
  readOnly,
  stepRun,
}: WorkflowClassifierPortsProps) => {
  const { t } = useTranslation('workflows')
  const theme = nodeThemes.classifier
  const kind = readClassifierKind(node.config)
  const ports = listWorkflowClassifierOutcomes(node.config).filter((outcome) => !outcome.stops)
  const taken = readTakenOutcome(stepRun)

  if (ports.length === 0) {
    return (
      <div
        className="absolute inset-x-4 flex items-center text-[11px] text-[var(--muted)]"
        style={{ height: CANVAS_CLASSIFIER_PORT_ROW_HEIGHT, top: CANVAS_CLASSIFIER_HEADER_HEIGHT }}
      >
        {t('classify.noPathOut')}
      </div>
    )
  }

  return (
    <>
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
        return (
          <div
            className="absolute inset-x-0"
            data-workflow-outcome={port.id}
            key={port.id}
            style={{
              height: CANVAS_CLASSIFIER_PORT_ROW_HEIGHT,
              top: getClassifierPortOffsetY(index) - CANVAS_CLASSIFIER_PORT_ROW_HEIGHT / 2,
            }}
          >
            <div className="flex h-full items-center justify-end gap-1.5 pl-4 pr-4">
              {isTaken && taken.value !== null ? (
                <span className="text-[10px] font-medium text-[var(--muted)]">
                  {t('classify.takenValue', { value: Math.round(taken.value) })}
                </span>
              ) : null}
              <span
                className="max-w-[176px] truncate rounded-md px-2 py-0.5 text-[11px] font-medium"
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
                aria-label={t('classify.connectFromOutcome', { node: node.label, outcome: label })}
                className="absolute -right-2 h-4 w-4 rounded-full border-2 transition-all hover:bg-current"
                data-workflow-handle-kind="output"
                data-workflow-node-id={node.id}
                data-workflow-port={port.id}
                onPointerDown={(event) => onConnectionStart(event, node.id, 'output', port.id)}
                style={{
                  backgroundColor: isHovered
                    ? isInvalid ? 'var(--danger-strong)' : theme.border
                    : isConnected ? 'transparent' : 'var(--surface-inverse)',
                  borderColor: isInvalid ? 'var(--danger-strong)' : theme.border,
                  color: isInvalid ? 'var(--danger-strong)' : theme.border,
                  top: CANVAS_CLASSIFIER_PORT_ROW_HEIGHT / 2,
                  transform: isHovered ? 'translateY(-50%) scale(1.1)' : 'translateY(-50%)',
                }}
                type="button"
              />
            )}
          </div>
        )
      })}
    </>
  )
}

/** The outcomes that end the workflow, for the card's footer. */
export const classifierStoppedOutcomeLabels = (node: WorkflowCanvasNode): string[] => {
  const kind = readClassifierKind(node.config)
  return listWorkflowClassifierOutcomes(node.config)
    .filter((outcome) => outcome.stops)
    .map((outcome) => classifierOutcomeLabel(outcome, kind))
}
