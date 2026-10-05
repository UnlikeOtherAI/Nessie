import { faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

type CatalogueSearchInputProps = {
  ariaLabel: string
  clearLabel: string
  onChange: (value: string) => void
  placeholder: string
  /** `apps` gives `apps-search-input` and `apps-search-clear`. */
  testIdPrefix: string
  value: string
}

// A store's one search field. Not `.admin-input`: that class claims padding,
// so the leading magnifier would sit on top of the caret and no `pl-*` utility
// could move it (see the unlayered-control note in styles.css). The wrapper
// carries the type scale instead of the input, because the
// `button, input, select, textarea { font: inherit }` reset is unlayered too
// and makes `text-sm` on a control inert.
export const CatalogueSearchInput = ({
  ariaLabel,
  clearLabel,
  onChange,
  placeholder,
  testIdPrefix,
  value,
}: CatalogueSearchInputProps) => (
  <div className="relative flex-1 text-sm">
    <FontAwesomeIcon
      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--tx3)]"
      icon={faMagnifyingGlass}
    />
    <input
      aria-label={ariaLabel}
      className={[
        'h-9 w-full rounded-[var(--radius-md)] border border-[color:var(--sep)]',
        'bg-[color:var(--panel)] pl-9 pr-9 text-[color:var(--tx)]',
        'placeholder:text-[color:var(--tx3)] focus:border-[color:var(--accent)]',
        'focus:outline-none focus:ring-2 focus:ring-[color:var(--accent-soft)]',
      ].join(' ')}
      data-testid={`${testIdPrefix}-search-input`}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      type="text"
      value={value}
    />
    {value ? (
      <button
        aria-label={clearLabel}
        className={[
          'absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2',
          'items-center justify-center rounded-full text-[color:var(--tx3)]',
          'hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]',
        ].join(' ')}
        data-testid={`${testIdPrefix}-search-clear`}
        onClick={() => onChange('')}
        type="button"
      >
        <FontAwesomeIcon className="h-3 w-3" icon={faXmark} />
      </button>
    ) : null}
  </div>
)
