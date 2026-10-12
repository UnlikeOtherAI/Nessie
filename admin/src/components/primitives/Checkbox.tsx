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
  /** Secondary line under the label, for what the option means. */
  description?: string
  label: string
  onChange: (checked: boolean) => void
  /** `row`: one choice in a list, a 44 px row whose whole width toggles it. */
  target?: 'default' | 'row'
}

export const Checkbox = ({
  checked,
  description,
  disabled = false,
  label,
  onChange,
  target = 'default',
}: CheckboxProps) => {
  const id = useId()
  const row = target === 'row'

  return (
    <div className={row ? 'relative flex min-h-11 items-center gap-3 rounded-md border border-[color:var(--sep)] px-3'
      : 'flex items-start gap-2'}>
      <input
        aria-describedby={description ? `${id}-description` : undefined}
        checked={checked}
        // In a row the box stays above the label's stretched box, so it is pressed directly as well.
        className={`${row ? 'relative z-10 ' : 'mt-0.5 '}h-4 w-4 shrink-0 accent-[var(--accent)]`}
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <div className="min-w-0">
        <label
          className={[
            'text-sm text-[color:var(--tx)]',
            disabled ? 'opacity-50' : 'cursor-pointer',
            // The label's own box stretched over the row, so a press anywhere on it toggles the box.
            row ? 'after:absolute after:inset-0 after:content-[""]' : '',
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
    </div>
  )
}
