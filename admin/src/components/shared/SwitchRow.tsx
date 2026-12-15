import { ChannelPanelHost } from '../primitives/ChannelPanelHost'
import { Switch } from '../primitives/Switch'
import { useId } from 'react'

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
  clickableRow?: boolean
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
  clickableRow = false,
}: SwitchRowProps) => {
  const descriptionId = useId()
  const text = <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium text-[color:var(--tx)]">{label}</span>
      {description ? (
        <span className="mt-0.5 block text-xs text-[color:var(--tx3)]" id={descriptionId}>{description}</span>
      ) : null}
    </span>
  const control = <Switch checked={checked} describedBy={description ? descriptionId : undefined} disabled={disabled}
    label={switchLabel ?? label} onChange={onChange} rowContent={clickableRow ? text : undefined} />
  const row = clickableRow ? control : <div className="flex items-start justify-between gap-3">
    {text}
    {/* The switch keeps its own width: a long description must wrap, never
        squeeze the track until its knob sits outside it. */}
    <span className="flex shrink-0">
      {control}
    </span>
  </div>
  return <ChannelPanelHost id="switch" label={label} actions={[{
    id: 'toggle', role: 'toggle', label: switchLabel ?? label, detail: description, selected: checked, disabled,
    activate: () => onChange(!checked),
  }]}>{row}</ChannelPanelHost>
}
