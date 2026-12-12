import type { ReactNode } from 'react'

type SwitchProps = {
  /**
   * `'mixed'` is a switch that stands for several things, some on and some
   * off (a DeepCRM tool group). It is drawn half way and announced as
   * `aria-checked="mixed"`; pressing it turns everything on, the rule an
   * indeterminate checkbox follows.
   */
  checked: boolean | 'mixed'
  /** The id of a line that says why the switch is in its state, read before it is pressed. */
  describedBy?: string
  disabled?: boolean
  label: string
  onChange: (checked: boolean) => void
  rowContent?: ReactNode
}

export const Switch = ({ checked, describedBy, disabled = false, label, onChange, rowContent }: SwitchProps) => {
  const track = [
    'inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors',
    checked === true ? 'border-[color:var(--accent)] bg-[color:var(--accent)]'
      : checked === 'mixed' ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
        : 'border-[color:var(--border-strong)] bg-[color:var(--overlay-weak)]',
  ].join(' ')
  const thumb = <span className={[
    'h-4 w-4 rounded-full transition-transform',
    checked === 'mixed' ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--on-accent)]',
    checked === true ? 'translate-x-5' : checked === 'mixed' ? 'translate-x-3' : 'translate-x-1',
  ].join(' ')} />
  return <button
    aria-checked={checked}
    aria-describedby={describedBy}
    aria-label={label}
    className={[
      rowContent ? 'flex min-h-11 w-full items-start justify-between gap-3 rounded-md py-2 text-left' : track,
      disabled ? 'cursor-not-allowed opacity-50' : '',
    ].join(' ')}
    disabled={disabled}
    onClick={() => onChange(checked !== true)}
    role="switch"
    type="button"
  >
    {rowContent ? <>{rowContent}<span aria-hidden="true" className={track}>{thumb}</span></> : thumb}
  </button>
}
