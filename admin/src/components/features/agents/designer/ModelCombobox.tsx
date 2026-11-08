import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Popover } from '../../../overlays/Popover'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { ModelTier } from '../../../../facades/inference-models/model-tiers'
import type { OfferedModelProfile } from '../../../../facades/inference-profiles/hooks'
import { CostMeter } from '../../model-tiers/CostMeter'
import { modelOptionKey, readTypedQuery } from './model-options'
import {
  filterPickerRows,
  pickerRowDetail,
  pickerRowTitle,
  pickerRows,
  pickerValueLabel,
  type PickerRow,
} from './model-picker-rows'
import { STREAMING_HIGHLIGHT_CLASS } from './streaming-highlight'

type ModelComboboxProps = {
  disabled?: boolean
  ariaDescribedBy?: string
  ariaInvalid?: boolean
  emptyLabel: string
  highlighted?: boolean
  id: string
  onSelect: (option: AgentModelOption) => void
  /** Opens the place a person links their own plan. Omit to hide the row. */
  onLinkSubscription?: () => void
  options: AgentModelOption[]
  placeholder: string
  /**
   * The organisation's offered purpose profiles. Each is listed by name in its
   * own section when its model is among `options`; null or omitted lists none.
   */
  profiles?: readonly OfferedModelProfile[] | null
  /**
   * The organisation's simple choices, when they are on: the list then offers
   * these by name instead of the model catalogue. Null or omitted lists every
   * model.
   */
  tiers?: readonly ModelTier[] | null
  value: AgentModelOption | null
}

/**
 * The heading a row starts, if any. A section is one spending lane; the
 * Ledger heading only earns its place under another section — on its own the
 * catalogue is the whole list — and the choices, first by construction, need
 * none.
 */
const sectionLabelFor = (
  row: PickerRow,
  previous: PickerRow | undefined,
  t: (key: string) => string,
  tiersT: (key: string) => string,
): string | null => {
  if (previous?.lane === row.lane) return null
  // Profiles are named for kinds of work, so they always say what they are.
  if (row.lane === 'profile') return t('designer.modelSources.profiles')
  if (row.lane === 'local') return t('designer.modelSources.computers')
  if (row.lane === 'subscription') return t('designer.modelSources.subscriptions')
  if (row.lane === 'current') return tiersT('picker.currentModel')
  if (row.lane === 'tier' && previous !== undefined) return t('designer.modelSources.ledger')
  if (row.lane === 'ledger' && previous !== undefined) return t('designer.modelSources.ledger')
  return null
}

/**
 * A type-to-filter model picker. The person's own subscriptions lead the list
 * ({@link pickerRows}); inside each source the catalogue arrives already
 * ordered (provider, then newest version first), so grouping only has to walk
 * it and start a new section whenever the provider changes. With simple
 * choices on, those lead instead, each named for what it is to a person and
 * carrying the model it runs on in small type underneath.
 */
export const ModelCombobox = ({
  disabled,
  ariaDescribedBy,
  ariaInvalid,
  emptyLabel,
  highlighted,
  id,
  onLinkSubscription,
  onSelect,
  options,
  placeholder,
  profiles = null,
  tiers = null,
  value,
}: ModelComboboxProps) => {
  const { t } = useTranslation('agents')
  const { t: connectionT } = useTranslation('settingsConnections')
  const { t: tiersT } = useTranslation('modelTiers')
  const [open, setOpen] = useState(false)
  // `null` means "not typing": the field then shows the selected model rather
  // than an empty box wearing the placeholder, so opening the list never reads
  // as having thrown the person's own choice away.
  const [query, setQuery] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const ordered = useMemo(() => pickerRows(options, tiers, value, profiles), [options, profiles, tiers, value])
  const filtered = useMemo(
    () => filterPickerRows(ordered, query ?? '', tiersT),
    [ordered, query, tiersT],
  )
  const valueLabel = value ? pickerValueLabel(value, tiers, tiersT, profiles) : ''
  const noChoices = tiers !== null && !ordered.some((row) => row.lane === 'tier')

  useEffect(() => {
    if (!open) return
    listRef.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open])

  // A search typed over the model name in the field arrives as the whole name
  // plus the keystroke; `readTypedQuery` is what pulls the person's own text
  // back out of it.
  const typedQuery = (next: string): string =>
    query === null ? readTypedQuery(valueLabel, next) : next

  const openList = () => {
    if (disabled) return
    setQuery(null)
    // Against the unfiltered list, which is exactly what an untyped open
    // renders: the current model is the row the list opens on, and the effect
    // above scrolls to it.
    setActiveIndex(Math.max(0, ordered.findIndex((row) => row.option === value)))
    setOpen(true)
  }

  // Every close goes back to showing the selection, so a half-typed search is
  // never left sitting in the field as though it were the chosen model.
  const closeList = () => {
    setQuery(null)
    setOpen(false)
  }

  const pick = (option: AgentModelOption) => {
    if (option.selectionDisabled) return
    onSelect(option)
    closeList()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (!open) return
      event.stopPropagation()
      closeList()
      return
    }
    if (event.key === 'Tab') {
      closeList()
      return
    }
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter')) {
      event.preventDefault()
      openList()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = filtered[activeIndex]
      if (row) pick(row.option)
    }
  }

  return (
    <div className="relative">
      <input
        aria-activedescendant={open && filtered[activeIndex]
          ? `${id}-option-${activeIndex}`
          : undefined}
        aria-autocomplete="list"
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid || undefined}
        aria-controls={`${id}-listbox`}
        aria-expanded={open}
        autoComplete="off"
        className={[
          'admin-input pr-8',
          highlighted ? STREAMING_HIGHLIGHT_CLASS : '',
        ].join(' ')}
        disabled={disabled}
        id={id}
        onChange={(event) => {
          setQuery(typedQuery(event.target.value))
          setActiveIndex(0)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
        onClick={() => {
          if (!open) openList()
        }}
        placeholder={placeholder}
        ref={inputRef}
        role="combobox"
        type="text"
        value={query ?? valueLabel}
      />
      <FontAwesomeIcon
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-[color:var(--tx3)]"
        icon={faChevronDown}
      />

      <Popover
        anchorRef={inputRef}
        className={[
          'max-h-72 overflow-y-auto overflow-x-hidden py-1',
          'rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg',
        ].join(' ')}
        id={`${id}-listbox`}
        label={placeholder}
        matchAnchorWidth
        onClose={closeList}
        open={open}
        placement="bottom-start"
        role="listbox"
      >
        {/* The panel's own max-height is an inline style Popover computes from
            the space available, and an inline style beats `max-h-72` on the
            panel — which is how this list grew to the height of the window and
            covered the field it hangs off. Capping the scroller INSIDE the
            panel keeps both: a list that stops at 18rem, and Popover's clamp
            for the times there is less room than that. */}
        <div className="max-h-72 overflow-y-auto overflow-x-hidden" ref={listRef}>
          {/* Choices that are on but offer nothing — every one switched off
              or withdrawn — are said, never silently swapped for the whole
              catalogue the organisation chose to hide. */}
          {noChoices ? (
            <div className="px-3 py-2 text-xs text-[color:var(--tx3)]">{tiersT('picker.noneAvailable')}</div>
          ) : null}
          {filtered.length === 0 && !(noChoices && ordered.length === 0) ? (
            <div className="px-3 py-2 text-xs text-[color:var(--tx3)]">{emptyLabel}</div>
          ) : null}
          {onLinkSubscription
            && !ordered.some((row) => row.lane === 'subscription')
            ? (
              // The doorway: the question "can this agent run on my own plan?"
              // arises here, so the way to link one lives here too. Read off the
              // whole catalogue rather than the filtered rows — a search that
              // happens to exclude a person's own models is not a person with
              // no plan linked.
              <button
                className={[
                  'mt-1 w-full cursor-pointer border-t border-[color:var(--sep)] text-left',
                  'px-3 py-2 text-xs text-[color:var(--tx2)]',
                ].join(' ')}
                onClick={() => {
                  closeList()
                  onLinkSubscription()
                }}
                onMouseDown={(event) => event.preventDefault()}
                role="option"
                type="button"
                aria-selected={false}
              >
                {t('designer.linkSubscription')}
              </button>
            )
            : null}
          {filtered.map((row, index) => {
            const { option } = row
            const isActive = index === activeIndex
            const previous = filtered[index - 1]
            const sectionLabel = sectionLabelFor(row, previous, t, tiersT)
            // A section's heading also restarts the provider grouping, so two
            // providers that share a display name across the boundary still
            // get one heading each. A choice names its provider in its own
            // small line instead: five choices under five provider headings
            // would bring back the catalogue simple mode exists to hide.
            const startsProvider = row.lane !== 'tier' && row.lane !== 'current' && row.lane !== 'profile' && (
              previous === undefined
              || previous.lane !== row.lane
              || previous.option.providerDisplayName !== option.providerDisplayName
            )
            return (
              <div key={`${row.lane} ${row.profile?.id ?? modelOptionKey(option)}`}>
                {sectionLabel ? (
                  <div
                    className={[
                      'mt-1 border-t border-[color:var(--sep)] px-3 pb-1 pt-2',
                      'text-[10px] font-semibold uppercase tracking-[0.16em]',
                      'text-[color:var(--tx2)]',
                    ].join(' ')}
                  >
                    {sectionLabel}
                  </div>
                ) : null}
                {startsProvider ? (
                  <div
                    className={[
                      'px-3 pb-1 pt-2 text-[10px] font-semibold uppercase',
                      'tracking-[0.16em] text-[color:var(--tx3)]',
                    ].join(' ')}
                  >
                    {option.providerDisplayName}
                  </div>
                ) : null}
                <div
                  aria-disabled={option.selectionDisabled || undefined}
                  aria-selected={option === value}
                  className={[
                    'px-3 py-1.5',
                    option.selectionDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                    isActive ? 'bg-[color:var(--overlay)]' : '',
                  ].join(' ')}
                  data-active={isActive}
                  id={`${id}-option-${index}`}
                  onClick={() => pick(option)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  role="option"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      className={[
                        'min-w-0 flex-1 truncate text-sm',
                        option === value ? 'text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                        row.tier || row.profile ? 'font-medium' : '',
                      ].join(' ')}
                    >
                      {pickerRowTitle(row, tiersT)}
                    </div>
                    {row.tier ? <CostMeter level={row.tier.level} /> : null}
                  </div>
                  <div className="truncate text-[8px] leading-[12px] text-[color:var(--tx3)]">
                    {pickerRowDetail(row, tiersT)}
                    {option.modelAvailability === 'unverified' ? ` · ${connectionT('subscription.modelUnverified')}` : ''}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </Popover>
    </div>
  )
}
