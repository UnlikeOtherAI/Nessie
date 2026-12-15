type AlsoSendToChannelProps = {
  checked: boolean
  disabled: boolean
  label: string
  className?: string
  onChange: (checked: boolean) => void
}

/** Optional broadcast for a reply composer. */
export const AlsoSendToChannel = ({ checked, disabled, label, className = '', onChange }: AlsoSendToChannelProps) => (
  <label className={`flex items-center gap-2 px-5 pb-1 text-xs text-[color:var(--tx2)] ${className}`}>
    <input
      checked={checked}
      className="accent-[var(--accent)]"
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      type="checkbox"
    />
    {label}
  </label>
)
