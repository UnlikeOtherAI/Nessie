import { Select } from './FormControls'

type ScopeSelectProps<T extends string> = {
  /** The word before the dropdown, also its accessible name: "Scope". */
  label: string
  onChange: (value: T) => void
  options: readonly { label: string; value: T }[]
  value: T
}

/**
 * Whose version of a page is showing — personal, team, organisation; mine,
 * shared, built-in. One labelled dropdown at the right end of the header's
 * navigation row, so a page's audience is always chosen in the same place and
 * never competes with the page's own tabs.
 */
export const ScopeSelect = <T extends string>({ label, onChange, options, value }: ScopeSelectProps<T>) => (
  <label className="admin-screen-scope-control">
    <span>{label}</span>
    <Select
      aria-label={label}
      className="admin-screen-scope-select"
      onChange={(event) => onChange(event.target.value as T)}
      size="compact"
      value={value}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  </label>
)
