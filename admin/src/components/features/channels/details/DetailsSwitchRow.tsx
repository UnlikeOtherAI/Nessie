import { Switch } from '../../../primitives/Switch'

type DetailsSwitchRowProps = {
  checked: boolean
  /** What turning it on does, said before anybody does it. */
  description: string
  disabled?: boolean
  label: string
  onChange: (checked: boolean) => void
}

/**
 * One on/off setting in a conversation's Details: its name and what it does,
 * then its `Switch` (the admin's rule: a switch turns one thing on or off, a
 * checkbox picks several from a set).
 */
export const DetailsSwitchRow = ({
  checked,
  description,
  disabled = false,
  label,
  onChange,
}: DetailsSwitchRowProps) => (
  <div className="flex items-start justify-between gap-3">
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium text-[color:var(--tx)]">{label}</span>
      <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{description}</span>
    </span>
    {/* The switch keeps its own width: a long description must wrap, never
        squeeze the track until its knob sits outside it. */}
    <span className="flex shrink-0">
      <Switch checked={checked} disabled={disabled} label={label} onChange={onChange} />
    </span>
  </div>
)
