import { Switch } from '../primitives/Switch'

type InlineSwitchProps = {
  checked: boolean
  disabled?: boolean
  /** Names the switch on screen and for assistive tech: what turning it on shows or does. */
  label: string
  onChange: (checked: boolean) => void
}

/**
 * A short label and its switch on one line, for a list's own "show the rest"
 * choice: the people switched off, the keys revoked. What is rarely looked at
 * is one switch at the end of the row its list's tabs are on, not a tab of
 * its own beside the ones people use every day.
 */
export const InlineSwitch = ({ checked, disabled, label, onChange }: InlineSwitchProps) => (
  <span className="inline-flex shrink-0 items-center gap-2 text-sm text-[color:var(--tx2)]">
    <span aria-hidden="true">{label}</span>
    <Switch checked={checked} disabled={disabled} label={label} onChange={onChange} />
  </span>
)
