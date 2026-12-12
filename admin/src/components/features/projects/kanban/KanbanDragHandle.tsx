import type { useSortable } from '@dnd-kit/sortable'
import { Icon } from '../../../primitives/icons'

type Props = Pick<ReturnType<typeof useSortable>, 'attributes' | 'listeners' | 'setActivatorNodeRef'> & {
  label: string
  title?: string
  centered?: boolean
  epic?: boolean
}

/** Tickets and epic headers share the same right-hand drag control. */
const gripClass = (centered?: boolean) =>
  `absolute right-1 ${centered ? 'top-1/2 -translate-y-1/2' : 'top-1'} flex h-11 w-11 items-center justify-center rounded-md text-[color:var(--tx3)]`

/** The moving copy keeps the grip under the pointer without a second activator. */
export const KanbanDragGrip = ({ centered }: { centered?: boolean }) => (
  <span aria-hidden className={gripClass(centered)} data-kanban-drag-grip>
    <Icon name="grip" size="sm" />
  </span>
)

export const KanbanDragHandle = ({
  attributes, listeners, setActivatorNodeRef, label, title, centered, epic,
}: Props) => (
  <button
    {...attributes} {...listeners}
    aria-label={label}
    className={`${gripClass(centered)} cursor-grab touch-none hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)] active:cursor-grabbing`}
    data-kanban-drag-handle={epic ? undefined : true}
    data-kanban-group-drag-handle={epic ? true : undefined}
    onClick={(event) => event.stopPropagation()}
    ref={setActivatorNodeRef} title={title} type="button"
  ><Icon name="grip" size="sm" /></button>
)
