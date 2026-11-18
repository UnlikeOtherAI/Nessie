import type { ReactNode } from 'react'
import { Icon } from '../../../primitives/icons'

// The two small controls every query editor repeats: a quiet "Add …" and the
// cross that removes one row. 44 px on a touch screen, compact with a mouse.

export const AddButton = ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
  <button className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-sm font-medium
    text-[color:var(--lnk)] hover:bg-[color:var(--overlay-weak)] sm:min-h-8" onClick={onPress} type="button">
    <Icon name="plus" size="sm" />
    {children}
  </button>
)

export const RemoveButton = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <button aria-label={label} className="inline-flex h-11 w-11 shrink-0 items-center justify-center
    rounded-[var(--radius-sm)] text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] sm:h-9 sm:w-9"
    onClick={onPress} type="button">
    <Icon name="x" size="sm" />
  </button>
)

/** A part of the builder or a popover: a small heading, then its editor. */
export const EditorSection = ({ children, title }: { children: ReactNode; title: string }) => (
  <section className="grid gap-2">
    <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">{title}</h3>
    {children}
  </section>
)
