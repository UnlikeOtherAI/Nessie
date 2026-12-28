import { useEffect, useRef } from 'react'

/**
 * The tick at the start of a row, or over a column of them: named for assistive technology by what it
 * ticks, since the row beside it already says it. Pressing it never opens the row.
 */
export const TickBox = ({ checked, label, onChange, some = false }: {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
  /** Some of what it stands for is ticked, and not all. */
  some?: boolean
}) => {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (box.current) box.current.indeterminate = some && !checked
  }, [checked, some])
  return (
    <label className="grid h-8 w-8 cursor-pointer place-items-center" onClick={(event) => event.stopPropagation()}>
      <input aria-label={label} checked={checked} className="h-4 w-4 accent-[var(--accent)]"
        onChange={(event) => onChange(event.target.checked)} ref={box} type="checkbox" />
    </label>
  )
}
