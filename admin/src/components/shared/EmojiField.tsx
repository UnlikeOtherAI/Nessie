import { useRef, useState, type ReactNode } from 'react'
import { Popover } from '../overlays/Popover'
import { EmojiPickerPanel } from './EmojiPickerPanel'

type EmojiFieldProps = {
  disabled?: boolean
  fallback: ReactNode
  label: string
  onChange: (emoji: string | null) => void
  removeLabel: string
  value: string | null
}

/** The same emoji picker and clear action for an object's optional mark. */
export const EmojiField = ({ disabled, fallback, label, onChange, removeLabel, value }: EmojiFieldProps) => {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const select = (emoji: string | null) => {
    onChange(emoji)
    setOpen(false)
    anchorRef.current?.focus()
  }
  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        // A square swatch wherever it sits: a `FormField` is a grid, and a grid
        // item stretches across the row unless it says otherwise.
        className="admin-button admin-button-secondary admin-button-compact min-h-11 min-w-11 justify-self-start px-2"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        ref={anchorRef}
        type="button"
      >
        <span aria-hidden="true" className="inline-flex h-5 w-5 items-center justify-center leading-none">
          {value ?? fallback}
        </span>
      </button>
      <Popover
        anchorRef={anchorRef}
        className="w-[min(360px,calc(100vw-2rem))] overflow-y-auto rounded-lg bg-[color:var(--panel)] shadow-xl"
        label={label}
        onClose={() => setOpen(false)}
        open={open}
      >
        {value ? (
          <button
            className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[color:var(--overlay)]"
            onClick={() => select(null)}
            type="button"
          >
            {removeLabel}
          </button>
        ) : null}
        <EmojiPickerPanel onSelect={select} />
      </Popover>
    </>
  )
}
