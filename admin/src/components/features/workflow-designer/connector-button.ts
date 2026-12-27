import type { MouseEvent } from 'react'
import type { WorkflowHoveredHandle } from '../../../lib/workflow-designer/types'

export type ConnectorSelection = {
  active: WorkflowHoveredHandle | null
  activate: (handle: WorkflowHoveredHandle) => void
}

/** Pointer gestures already land in the canvas. Keyboard and assistive clicks have no pointer pair. */
export const connectorButton = (selection: ConnectorSelection | undefined, handle: WorkflowHoveredHandle) => ({
  'data-workflow-node-id': handle.nodeId,
  'data-workflow-handle-kind': handle.kind,
  'data-workflow-port': handle.port,
  'aria-pressed': selection?.active?.nodeId === handle.nodeId
    && selection.active.kind === handle.kind && selection.active.port === handle.port,
  onClick: (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) selection?.activate(handle)
  },
})
