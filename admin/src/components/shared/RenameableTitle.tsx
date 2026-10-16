import { useRef, useState } from 'react'
import { Icon } from '../primitives/icons'

/** What a screen's title needs to be renamed where it stands. */
export type TitleRename = {
  /** The field's accessible name, and the hint on the name: "Rename list". */
  label: string
  maxLength?: number
  /** The trimmed new name; called only when it is not empty and differs. */
  onRename: (name: string) => void
}

/**
 * A name that is renamed in place (docs/standards/design-system.md →
 * "Settings save as they change"): press it, type, then Enter or leave the
 * field. Escape puts the name back, and an empty name is never sent. The
 * screen's `SaveStatus` line says how the write went.
 */
export const RenameableTitle = ({ as: Heading = 'h1', className, id, inputClassName, name, rename }: {
  as?: 'div' | 'h1' | 'h2'
  className?: string
  id?: string
  inputClassName?: string
  name: string
  rename: TitleRename
}) => {
  const [draft, setDraft] = useState<string | null>(null)
  // Enter commits and unmounts the field; a blur that follows must not commit twice.
  const open = useRef(false)
  const start = () => {
    open.current = true
    setDraft(name)
  }
  const finish = (text: string | null) => {
    if (!open.current) return
    open.current = false
    setDraft(null)
    const next = text?.trim() ?? ''
    if (next && next !== name) rename.onRename(next)
  }

  if (draft !== null) {
    return (
      <input
        aria-label={rename.label}
        autoFocus
        className={[
          'w-full min-w-0 max-w-xl rounded border border-[color:var(--sep)] bg-[color:var(--panel)] px-1.5',
          'text-[color:var(--tx)] outline-none focus:border-[color:var(--accent)]',
          inputClassName ?? '',
        ].join(' ')}
        maxLength={rename.maxLength}
        onBlur={() => finish(draft)}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(draft)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finish(null)
          }
        }}
        value={draft}
      />
    )
  }
  return (
    <Heading className={className} id={id}>
      <button
        className="group inline-flex max-w-full items-center gap-1.5 rounded text-left hover:text-[color:var(--tx)]"
        onClick={start}
        title={rename.label}
        type="button"
      >
        <span className="min-w-0 truncate">{name}</span>
        <Icon className="shrink-0 text-[color:var(--tx3)] group-hover:text-[color:var(--tx2)]" name="pencil" size="sm" />
      </button>
    </Heading>
  )
}
