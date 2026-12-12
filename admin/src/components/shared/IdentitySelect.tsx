import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentVisibility } from '@nessie/schemas'

import { Popover } from '../overlays/Popover'
import { Icon } from '../primitives/icons'
import { AgentAvatar } from './AgentAvatar'
import { AgentVisibilityPill } from './AgentVisibilityPill'
import { UserAvatar } from './UserAvatar'

export type IdentitySelectKind = 'user' | 'agent'
export type IdentityOption = {
  id: string
  kind: IdentitySelectKind
  name: string
  /** Muted line beside the name — a role, an address. */
  subtitle?: string
  agentVisibility?: AgentVisibility
}
export type IdentitySelectValue = { id: string; kind: IdentitySelectKind } | null

type IdentitySelectProps = {
  disabled?: boolean
  id?: string
  /** `modal` when the control sits inside a `Dialog`; a popover's layer is below the modal's. */
  layer?: 'popover' | 'modal'
  /** The accessible name of the list — "Whose contact details". */
  label?: string
  onChange: (value: IdentitySelectValue) => void
  options: IdentityOption[]
  placeholder?: string
  /** The caller supplies the auth token the avatars load with. */
  token: string | null
  value: IdentitySelectValue
}

const matches = (value: IdentitySelectValue, option: IdentityOption) =>
  value?.id === option.id && value?.kind === option.kind

const OptionFace = ({ option, size, token }: { option: IdentityOption; size: number; token: string | null }) =>
  option.kind === 'agent'
    ? <AgentAvatar agentId={option.id} size={size} token={token} />
    : <UserAvatar displayName={option.name} size={size} token={token} userId={option.id} />

/**
 * The avatar dropdown: one bound choice among people (and, where the caller
 * offers them, agents), each row a real avatar. `AssigneePicker`'s list and
 * keyboard with `UserAvatar`/`AgentAvatar` faces instead of glyph icons — the
 * single-select sibling of `RecipientBar`, extracted so surfaces stop drawing
 * their own (the comms assignee control was the only avatar dropdown and was
 * welded to its conversation).
 */
export const IdentitySelect = ({
  disabled = false,
  id,
  label,
  layer = 'popover',
  onChange,
  options,
  placeholder,
  token,
  value,
}: IdentitySelectProps) => {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const selected = value ? options.find((option) => matches(value, option)) ?? null : null

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return options
    return options.filter((option) =>
      option.name.toLowerCase().includes(term) || option.subtitle?.toLowerCase().includes(term))
  }, [options, query])

  useEffect(() => {
    if (!open) return undefined
    setQuery('')
    setHighlight(0)
    const focus = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(focus)
  }, [open])

  const pick = (option: IdentityOption) => {
    setOpen(false)
    onChange({ id: option.id, kind: option.kind })
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlight((index) => Math.min(index + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const option = filtered[highlight]
      if (option) pick(option)
    }
  }

  return (
    <div className="relative min-w-0">
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className="admin-input flex w-full items-center justify-between gap-2 text-left"
        disabled={disabled}
        id={id}
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        type="button"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selected ? (
            <OptionFace option={selected} size={20} token={token} />
          ) : (
            <span aria-hidden="true" className="shrink-0 text-[color:var(--tx3)]">
              <Icon name="person" size="sm" />
            </span>
          )}
          <span className={selected ? 'truncate text-[color:var(--tx)]' : 'truncate text-[color:var(--tx3)]'}>
            {selected ? selected.name : placeholder ?? t('identitySelect.choose')}
          </span>
          {selected?.kind === 'agent' && selected.agentVisibility ? (
            <AgentVisibilityPill visibility={selected.agentVisibility} />
          ) : null}
        </span>
        <span aria-hidden="true" className="shrink-0 text-[color:var(--tx3)]">
          <Icon name="chevronDown" size="sm" />
        </span>
      </button>

      <Popover
        anchorRef={triggerRef}
        className="overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={label ?? t('identitySelect.label')}
        layer={layer}
        matchAnchorWidth
        onClose={() => setOpen(false)}
        open={open}
        placement="bottom-start"
        role="listbox"
      >
        <div className="border-b border-[color:var(--sep)] p-2">
          <input
            className="admin-input"
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlight(0)
            }}
            onKeyDown={onKeyDown}
            placeholder={t('identitySelect.search')}
            ref={inputRef}
            value={query}
          />
        </div>
        <ul className="max-h-56 overflow-y-auto py-1">
          {filtered.map((option, index) => {
            const isSelected = matches(value, option)
            return (
              <li key={`${option.kind}:${option.id}`}>
                <button
                  aria-selected={isSelected}
                  className={[
                    'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
                    index === highlight ? 'bg-[color:var(--overlay)]' : '',
                    isSelected ? 'text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                  ].join(' ')}
                  onClick={() => pick(option)}
                  onMouseEnter={() => setHighlight(index)}
                  role="option"
                  type="button"
                >
                  <OptionFace option={option} size={24} token={token} />
                  <span className="min-w-0 flex-1 truncate">{option.name}</span>
                  {option.subtitle ? (
                    <span className="shrink-0 text-xs text-[color:var(--tx3)]">{option.subtitle}</span>
                  ) : null}
                  {option.kind === 'agent' && option.agentVisibility ? (
                    <span className="shrink-0">
                      <AgentVisibilityPill visibility={option.agentVisibility} />
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
          {filtered.length === 0 ? (
            <li className="px-3 py-1.5 text-xs text-[color:var(--tx3)]">{t('noMatches')}</li>
          ) : null}
        </ul>
      </Popover>
    </div>
  )
}
