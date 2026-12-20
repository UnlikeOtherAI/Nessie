import { DragOverlay } from '@dnd-kit/core'
import { OverlayPortal } from '../../../overlays/OverlayPortal'
import { OVERLAY_LAYER } from '../../../../navigation/overlay'
import type { BoardCardDisplayRecord } from '@nessie/schemas'
import type { KanbanGroupNode } from './kanban-groups'
import { KanbanCardPreview } from './KanbanCard'
import { KanbanEpicPreview } from './KanbanEpicGroup'
import type { ComponentProps } from 'react'

type TicketAppearance = ComponentProps<typeof KanbanCardPreview>

/** Viewport coordinates and the source's dimensions keep its grip under the pointer. */
export const KanbanDragPreview = ({ task, group, filtered = false, visibleAcrossBoard, expanded, appearance }: {
  task?: BoardCardDisplayRecord; group?: KanbanGroupNode; filtered?: boolean; visibleAcrossBoard?: number
  expanded: boolean; appearance: (task: BoardCardDisplayRecord) => TicketAppearance
}) => (
  <OverlayPortal>
    <DragOverlay dropAnimation={null} style={{ pointerEvents: 'none' }} zIndex={OVERLAY_LAYER.card}>
      {group?.epic ? (
        <KanbanEpicPreview
          epic={group.epic} count={group.children.length} filtered={filtered}
          visibleAcrossBoard={visibleAcrossBoard ?? group.children.length}
          open={expanded} headerAsButton={group.row.kind === 'ticket'}
        >
          {group.children.map((child) => child.row.kind === 'ticket'
            ? <KanbanCardPreview key={child.id} {...appearance(child.row.task)} nested floating={false} /> : null)}
        </KanbanEpicPreview>
      ) : task ? <KanbanCardPreview {...appearance(task)} nested={Boolean(task.parentTaskId)} /> : null}
    </DragOverlay>
  </OverlayPortal>
)
