import { useEffect, useMemo, useRef, useState } from 'react'
import { faChevronDown, faRobot, faUser } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { AgentVisibility } from '@nessie/schemas'
import { Popover } from '../overlays/Popover'
import { AgentVisibilityPill } from './AgentVisibilityPill'

export type AssigneeKind = 'user' | 'agent'
export type AssigneeOption = {
  agentVisibility?: AgentVisibility
  id: string
  name: string
  kind: AssigneeKind
}
export type AssigneeValue = { id: string; kind: AssigneeKind } | null

type AssigneePickerProps = {
  options: AssigneeOption[]
  value: AssigneeValue
  onChange: (value: AssigneeValue) => void
  onOpen?: () => void
  id?: string
  placeholder?: string
  /** Resting attribution only; never changes an option's identity or selection. */
  selectedLabel?: string
}

const sameValue = (a: AssigneeValue, b: AssigneeOption) => a?.id === b.id && a?.kind === b.kind
const optionKey = (option: Pick<AssigneeOption, 'kind' | 'id'>) => `${option.kind}:${option.id || 'none'}`

// A searchable assignee combobox: type to filter people and agents, arrow keys
// to move, Enter to pick, Escape to close. Selecting "Unassigned" clears it.
export const AssigneePicker = ({
  options,
  value,
  onChange,
  onOpen,
  id,
  placeholder,
  selectedLabel,
}: AssigneePickerProps) => {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightKey, setHighlightKey] = useState<string>('user:none')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const selected = value ? options.find((option) => sameValue(value, option)) ?? null : null

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    const matches = term ? options.filter((o) => o.name.toLowerCase().includes(term)) : options
    // The clear option (id '') always leads the list.
    return [{ id: '', name: t('assignee.unassigned'), kind: 'user' as AssigneeKind }, ...matches]
  }, [options, query, t])

  const highlightIndex = useMemo(() => {
    const found = filtered.findIndex((option) => optionKey(option) === highlightKey)
    return found >= 0 ? found : 0
  }, [filtered, highlightKey])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setHighlightKey('user:none')
    const focus = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(focus)
  }, [open])

  const pick = (option: AssigneeOption) => {
    onChange(option.id ? { id: option.id, kind: option.kind } : null)
    setOpen(false)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = filtered[Math.min(highlightIndex + 1, filtered.length - 1)]
      if (next) setHighlightKey(optionKey(next))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const next = filtered[Math.max(highlightIndex - 1, 0)]
      if (next) setHighlightKey(optionKey(next))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const option = filtered[highlightIndex]
      if (option) pick(option)
    }
  }

  return (
    <div className="relative min-w-0 flex-1">
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className="admin-input flex items-center justify-between gap-2 text-left"
        id={id}
        onClick={() => {
          const next = !open
          if (next) onOpen?.()
          setOpen(next)
        }}
        ref={triggerRef}
        type="button"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className={selected || selectedLabel ? 'truncate text-[color:var(--tx)]' : 'truncate text-[color:var(--tx3)]'}>
            {selectedLabel ?? (selected ? selected.name : placeholder ?? t('assignee.unassigned'))}
          </span>
          {selected?.kind === 'agent' && selected.agentVisibility ? (
            <AgentVisibilityPill visibility={selected.agentVisibility} />
          ) : null}
        </span>
        <FontAwesomeIcon className="shrink-0 text-[10px] text-[color:var(--tx3)]" icon={faChevronDown} />
      </button>

      <Popover
        anchorRef={triggerRef}
        className="overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={placeholder ?? t('assignee.label')}
        matchAnchorWidth
        onClose={() => setOpen(false)}
        open={open}
        placement="bottom-start"
        role="listbox"
      >
        <div className="border-b border-[color:var(--sep)] p-2">
          <input
            aria-label={t('assignee.search')}
            ref={inputRef}
            className="admin-input"
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlightKey('user:none')
            }}
            onKeyDown={onKeyDown}
            placeholder={t('assignee.search')}
            value={query}
          />
        </div>
        <ul className="max-h-56 overflow-y-auto py-1">
          {filtered.map((option, index) => {
            const isSelected = option.id
              ? sameValue(value, option)
              : value === null
            return (
              <li key={optionKey(option)}>
                <button
                  className={[
                    'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
                    index === highlightIndex ? 'bg-[color:var(--overlay)]' : '',
                    isSelected ? 'text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                  ].join(' ')}
                  onClick={() => pick(option)}
                  onMouseEnter={() => setHighlightKey(optionKey(option))}
                  type="button"
                >
                  {option.id ? (
                    <FontAwesomeIcon
                      className="w-3 shrink-0 text-[10px] text-[color:var(--tx3)]"
                      icon={option.kind === 'agent' ? faRobot : faUser}
                    />
                  ) : (
                    <span className="w-3 shrink-0" />
                  )}
                  <span className="truncate">{option.name}</span>
                  {option.kind === 'agent' && option.agentVisibility ? (
                    <span className="ml-auto flex-shrink-0">
                      <AgentVisibilityPill visibility={option.agentVisibility} />
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
          {filtered.length === 1 ? (
            <li className="px-3 py-1.5 text-xs text-[color:var(--tx3)]">{t('noMatches')}</li>
          ) : null}
        </ul>
      </Popover>
    </div>
  )
}
