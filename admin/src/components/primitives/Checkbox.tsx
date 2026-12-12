import { useId } from 'react'

/**
 * A themed checkbox, for choosing several things from a set.
 *
 * The admin's rule, which nothing stated before: **`Switch` turns one thing on
 * or off; `Checkbox` picks several out of many.** The old agent designer form used both
 * for the same kind of boolean nineteen lines apart, four settings used a raw
 * checkbox where a `Switch` sat one file over, and `ProjectSettingsPage`
 * expressed a binary choice as a pair of buttons.
 *
 * `accent-[var(--accent)]` is not optional: the raw checkboxes that skipped it
 * (`ExecutorCreatePanel`, `ExecutorDesktopCompanionPanel`) render their checked
 * state in the browser's own blue, which belongs to no theme.
 */

type CheckboxProps = {
  checked: boolean
  disabled?: boolean
  id?: string
  invalid?: boolean
  describedBy?: string
  /** Secondary line under the label, for what the option means. */
  description?: string
  label: string
  onChange: (checked: boolean) => void
  /** `row`: a framed list choice. `touch`: the same 44 px target without a frame. */
  target?: 'default' | 'row' | 'touch'
}

export const Checkbox = ({
  checked,
  description,
  disabled = false,
  id: pinnedId,
  invalid,
  describedBy,
  label,
  onChange,
  target = 'default',
}: CheckboxProps) => {
  const generatedId = useId()
  const id = pinnedId ?? generatedId
  const row = target === 'row'
  const touch = target === 'touch'

  const box = (
    <input
      aria-describedby={[description ? `${id}-description` : '', describedBy].filter(Boolean).join(' ') || undefined}
      aria-invalid={invalid || undefined}
      checked={checked}
      // Keep the input above its stretched label for pointer/WebMCP hit testing, within the isolated row's stack.
      // order-first keeps the input on the left without relying on DOM paint order.
      className={`${row || touch ? 'relative z-[var(--layer-stack)] order-first ' : 'mt-0.5 '}h-4 w-4 shrink-0 accent-[var(--accent)]`}
      disabled={disabled}
      id={id}
      onChange={(event) => onChange(event.target.checked)}
      type="checkbox"
    />
  )

  return (
    <div className={row ? 'relative isolate flex min-h-11 items-center gap-3 rounded-md border border-[color:var(--sep)] px-3'
      : touch ? 'relative isolate flex min-h-11 items-start gap-3 py-3' : 'flex items-start gap-2'}>
      {row || touch ? null : box}
      <div className="min-w-0">
        <label
          className={[
            'text-sm text-[color:var(--tx)]',
            disabled ? 'opacity-50' : 'cursor-pointer',
            // The label's own box stretched over the row, so a press anywhere on it toggles the box.
            row || touch ? 'after:absolute after:inset-0 after:content-[""]' : '',
          ].join(' ')}
          htmlFor={id}
        >
          {label}
        </label>
        {description ? (
          <div className="text-xs text-[color:var(--tx3)]" id={`${id}-description`}>
            {description}
          </div>
        ) : null}
      </div>
      {row || touch ? box : null}
    </div>
  )
}
