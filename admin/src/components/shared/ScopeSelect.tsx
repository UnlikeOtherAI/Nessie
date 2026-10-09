import { Select } from './FormControls'

export type ScopeSelectOption<T extends string> = {
  /** Offered but not choosable, with `title` saying why. */
  disabled?: boolean
  label: string
  title?: string
  value: T
}

type ScopeSelectProps<T extends string> = {
  /** What assistive tech calls the dropdown when the visible word is not enough: "Whose keys". */
  ariaLabel?: string
  /** The word before the dropdown: "Scope". */
  label: string
  onChange: (value: T) => void
  options: readonly ScopeSelectOption<T>[]
  /** Empty when the address names a scope that is not one of the options. */
  value: T | ''
}

/**
 * Whose version of a page is showing — personal, team, organisation; mine,
 * shared, built-in. One labelled dropdown at the right end of the header's
 * navigation row, so a page's audience is always chosen in the same place and
 * never competes with the page's own tabs.
 */
export const ScopeSelect = <T extends string>({
  ariaLabel, label, onChange, options, value,
}: ScopeSelectProps<T>) => (
  <label className="admin-screen-scope-control">
    <span>{label}</span>
    <Select
      aria-label={ariaLabel ?? label}
      className="admin-screen-scope-select"
      onChange={(event) => onChange(event.target.value as T)}
      size="compact"
      value={value}
    >
      {/* Nothing is chosen: shown as a blank the person replaces, never as
          one of the real scopes. */}
      {value === '' ? <option disabled value="" /> : null}
      {options.map((option) => (
        <option disabled={option.disabled} key={option.value} title={option.title} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  </label>
)
