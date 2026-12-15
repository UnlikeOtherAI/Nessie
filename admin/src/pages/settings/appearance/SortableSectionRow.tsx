import { cloneElement, createContext, useContext, type ComponentPropsWithRef, type ReactElement } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Menu } from 'lucide-react'

const HandleContext = createContext<ReturnType<typeof useSortable> | null>(null)

export const SortableSectionRow = ({ id, element, disabled }: {
  id: string; element: ReactElement<ComponentPropsWithRef<'tr'>>; disabled: boolean
}) => {
  const sortable = useSortable({ id, disabled })
  return <HandleContext.Provider value={sortable}>{cloneElement(element, {
    ref: sortable.setNodeRef,
    style: { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition,
      opacity: sortable.isDragging ? 0.5 : undefined },
  })}</HandleContext.Provider>
}

export const SectionDragHandle = ({ label, disabled }: { label: string; disabled: boolean }) => {
  const sortable = useContext(HandleContext)
  return <button {...sortable?.attributes} {...sortable?.listeners} aria-label={label}
    className="inline-flex h-11 w-11 shrink-0 touch-none items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)]"
    disabled={disabled} ref={sortable?.setActivatorNodeRef} title={label} type="button">
    <Menu aria-hidden="true" size={20} />
  </button>
}
