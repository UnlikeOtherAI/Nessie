import { Switch } from '../primitives/Switch'

type SwitchRowProps = {
  checked: boolean
  /** What turning it on does, said before anybody does it. */
  description?: string
  disabled?: boolean
  label: string
  onChange: (checked: boolean) => void
  /**
   * The switch's own name, when the row's label leans on what is around it —
   * "Fin can use this" in a list of skills names the skill here.
   */
  switchLabel?: string
}

/**
 * One on/off setting outside a `SettingsRow` list — in a dialog, a form, a
 * conversation's Details: its name and what it does, then its `Switch` at the
 * row's end (the admin's rule: a switch turns one thing on or off, a checkbox
 * picks several from a set).
 */
export const SwitchRow = ({
  checked,
  description,
  disabled = false,
  label,
  onChange,
  switchLabel,
}: SwitchRowProps) => (
  <div className="flex items-start justify-between gap-3">
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium text-[color:var(--tx)]">{label}</span>
      {description ? (
        <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{description}</span>
      ) : null}
    </span>
    {/* The switch keeps its own width: a long description must wrap, never
        squeeze the track until its knob sits outside it. */}
    <span className="flex shrink-0">
      <Switch checked={checked} disabled={disabled} label={switchLabel ?? label} onChange={onChange} />
    </span>
  </div>
)
