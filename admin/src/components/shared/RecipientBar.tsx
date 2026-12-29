import { ChannelPanelHost } from '../primitives/ChannelPanelHost'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n/i18n'
import type { AgentRecord } from '../../lib/api-client'
import {
  buildRecipientOptions,
  recipientKey,
  type Recipient,
  type RecipientOption,
  type RecipientUser,
} from '../../lib/channel-compose-recipients'
import { AgentVisibilityPill } from './AgentVisibilityPill'
import { UserAvatar } from './UserAvatar'
import { AgentAvatar } from './AgentAvatar'

type RecipientBarProps = {
  /** Agents offered by the autocomplete. Already filtered to what may be addressed. */
  agents: AgentRecord[]
  users: RecipientUser[]
  recipients: Recipient[]
  onChange: (recipients: Recipient[]) => void
  token: string | null
  /** The word before the chips — "To" when composing, "Tell" on a board. */
  label: string
  placeholder: string
  /** Focused on mount. The compose screen wants it; a settings section does not. */
  autoFocus?: boolean
  /** Only a complete directory can distinguish an empty search from a missing response. */
  searchReady?: boolean
  /** A settings form needs its Save action reachable after choosing a recipient. */
  closeAfterSelection?: boolean
  /** A settings field with one recipient, its label above and no empty input after selection. */
  single?: boolean
  disabled?: boolean
  /** How many options the list offers at once. People are listed before agents. */
  limit?: number
  /**
   * The reader, when `users` offers them too: their option is shown under this
   * label (their name, marked as themselves), and their avatar keeps the name.
   */
  self?: { label: string; userId: string } | null
  /**
   * The caller's handle on the text field. Passed rather than owned because the
   * compose screen focuses it on events this component knows nothing about —
   * a send attempted with no recipient chosen.
   */
  inputRef?: RefObject<HTMLInputElement | null>
}

const nameOf = (
  recipient: Recipient,
  usersById: Map<string, RecipientUser>,
  agentsById: Map<string, AgentRecord>,
): string =>
  recipient.kind === 'user'
    ? usersById.get(recipient.id)?.displayName ?? i18n.t('unknownUser', { ns: 'common' })
    : agentsById.get(recipient.id)?.name ?? i18n.t('unknownAgent', { ns: 'common' })

/**
 * Choosing people and agents, as chips with an autocomplete beneath.
 *
 * Extracted verbatim out of the New-message screen when a board needed the same
 * control: two of these would be the fork Rule zero §4 names, and the choosing
 * is identical even though what happens next is not — one starts a
 * conversation, the other decides who hears that a ticket moved. The model it
 * renders (`channel-compose-recipients.ts`) was already shared; only the
 * drawing of it was trapped inside a page.
 */
export const RecipientBar = ({
  agents,
  users,
  recipients,
  onChange,
  token,
  label,
  placeholder,
  autoFocus = false,
  searchReady = false,
  closeAfterSelection = false,
  single = false,
  disabled = false,
  limit = 8,
  inputRef: callerRef,
  self = null,
}: RecipientBarProps) => {
  const { t } = useTranslation('common')
  const categoryLabels: Record<RecipientOption['category'], string> = {
    person: t('recipientCategory.person'),
    'private agent': t('recipientCategory.privateAgent'),
    'shared agent': t('recipientCategory.sharedAgent'),
  }
  const ownRef = useRef<HTMLInputElement>(null)
  const inputRef = callerRef ?? ownRef
  const barRef = useRef<HTMLDivElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const usersById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  )
  const agentsById = useMemo(
    () => new Map<string, AgentRecord>(agents.map((agent) => [agent.id, agent])),
    [agents],
  )
  const selectedKeys = useMemo(
    () => new Set(recipients.map(recipientKey)),
    [recipients],
  )
  const options = useMemo<RecipientOption[]>(
    () => buildRecipientOptions({ agents, limit, query, selectedKeys, self, users }),
    [agents, limit, query, selectedKeys, self, users],
  )

  const add = useCallback(
    (option: RecipientOption) => {
      onChange([...(single ? [] : recipients), { id: option.id, kind: option.kind }])
      setQuery('')
      setHighlightedIndex(0)
      if (closeAfterSelection) {
        setFocused(false)
      } else {
        inputRef.current?.focus()
      }
    },
    [closeAfterSelection, inputRef, onChange, recipients, single],
  )

  const remove = useCallback(
    (recipient: Recipient) => {
      onChange(recipients.filter((item) => recipientKey(item) !== recipientKey(recipient)))
    },
    [onChange, recipients],
  )

  const canSearch = focused && !disabled && !(single && recipients.length > 0)
  const showOptions = canSearch && options.length > 0
  const showNoMatches = canSearch && searchReady && query.trim() !== '' && options.length === 0

  // A background web view can deliver an activation or edit without firing
  // focus events. The next control still owns that click or keystroke.
  useEffect(() => {
    const bar = barRef.current
    if (!canSearch || !bar) return
    const doc = bar.ownerDocument
    const leave = (event: Event) => {
      if (!event.composedPath().includes(bar)) setFocused(false)
    }
    doc.addEventListener('click', leave, true)
    doc.addEventListener('input', leave, true)
    return () => {
      doc.removeEventListener('click', leave, true)
      doc.removeEventListener('input', leave, true)
    }
  }, [canSearch])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The input method owns candidate navigation, confirmation and deletion.
    if (!canSearch || event.nativeEvent.isComposing || event.keyCode === 229) return
    // The last chip can still be removed when every option is selected.
    if (event.key === 'Backspace' && query === '' && recipients.length > 0) {
      event.preventDefault()
      const last = recipients[recipients.length - 1]
      if (last) remove(last)
      return
    }
    if (!showOptions) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlightedIndex((index) => Math.min(index + 1, options.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightedIndex((index) => Math.max(index - 1, 0))
      return
    }
    if (event.key === 'Enter' && options.length > 0) {
      event.preventDefault()
      const option = options[highlightedIndex] ?? options[0]
      if (option) add(option)
      return
    }
  }

  return (
    <div
      ref={barRef}
      className={single ? 'relative' : 'relative rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3'}
      onBlur={(event) => {
        // Tabbing into a suggestion keeps it available until the reader picks or leaves it.
        const next = event.relatedTarget
        if (next !== inputRef.current && !suggestionsRef.current?.contains(next)) setFocused(false)
      }}
    >
      {single ? <div className="mb-2 text-sm font-semibold text-[color:var(--tx2)]">{label}</div> : null}
      <div className={single
        ? 'flex min-h-11 items-center gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-3'
        : 'flex min-h-[38px] items-baseline gap-2'}>
        {!single ? <span className="flex-shrink-0 text-sm font-semibold text-[color:var(--tx2)]">
          {label}
        </span> : null}
        <div
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
          onClick={() => {
            if (disabled) return
            inputRef.current?.focus()
            setFocused(true)
          }}
          role="presentation"
        >
          {recipients.map((recipient) => {
            const agent = recipient.kind === 'agent'
              ? agentsById.get(recipient.id)
              : undefined
            const name = nameOf(recipient, usersById, agentsById)
            return (
              <span
                key={recipientKey(recipient)}
                className={[
                  'flex max-w-full items-center gap-1 rounded-md',
                  'bg-[color:var(--overlay)] px-2 py-1 text-sm',
                  single && disabled ? 'text-[color:var(--tx3)]' : 'text-[color:var(--tx)]',
                ].join(' ')}
              >
                <span className="truncate">{name}</span>
                {agent ? <AgentVisibilityPill visibility={agent.visibility} /> : null}
                {!(single && disabled) ? <button
                  aria-label={t('removeNamed', { name })}
                  className="flex h-4 w-4 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay-strong)] hover:text-[color:var(--tx)]"
                  disabled={disabled}
                  onClick={() => remove(recipient)}
                  type="button"
                >
                  ×
                </button> : null}
              </span>
            )
          })}
          <input
            hidden={single && recipients.length > 0}
            aria-label={label}
            ref={inputRef}
            autoFocus={autoFocus}
            autoComplete="off"
            className="min-h-11 min-w-[160px] flex-1 bg-transparent text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
            disabled={disabled}
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlightedIndex(0)
              setFocused(true)
            }}
            onFocus={() => setFocused(true)}
            onKeyDown={onKeyDown}
            placeholder={recipients.length === 0 ? placeholder : ''}
            value={query}
          />
        </div>
      </div>

      {showOptions || showNoMatches ? (
        <div
          ref={suggestionsRef}
          className="absolute left-0 right-0 top-[calc(100%+6px)] max-h-72 overflow-y-auto rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] py-1 shadow-xl"
          style={{ zIndex: 'var(--layer-popover)' }}
        >
          {showNoMatches ? (
            <div className="px-3 py-1.5 text-xs text-[color:var(--tx3)]" role="status">{t('noMatches')}</div>
          ) : <ChannelPanelHost id="recipients" label={label} actions={options.map(option => ({
            id: recipientKey(option), role: 'link', label: option.label,
            detail: [option.detail, categoryLabels[option.category]].filter(Boolean).join(' · '),
            activate: () => add(option),
          }))}>
          {options.map((option, index) => (
            <button
              key={recipientKey(option)}
              className={[
                'flex w-full items-center gap-2 px-3 py-2 text-left text-sm',
                index === highlightedIndex
                  ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
                  : 'text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]',
              ].join(' ')}
              onClick={() => add(option)}
              onFocus={() => setHighlightedIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlightedIndex(index)}
              type="button"
            >
              {option.kind === 'user' && option.user ? (
                <UserAvatar
                  avatarAttachmentId={option.user.avatarAttachmentId ?? undefined}
                  avatarUrl={option.user.avatarUrl ?? undefined}
                  displayName={option.user.displayName}
                  size={24}
                  token={token}
                  userId={option.user.uoaSub ? undefined : option.user.id}
                  uoaSub={option.user.uoaSub}
                />
              ) : (
                <AgentAvatar agentId={option.id} size={24} token={token} />
              )}
              <span className="min-w-0 flex flex-col">
                <span className="truncate">{option.label}</span>
                <span className="truncate text-xs opacity-60">{option.detail}</span>
              </span>
              <span className="ml-auto flex-shrink-0">
                {option.kind === 'agent' && option.agentVisibility ? (
                  <AgentVisibilityPill visibility={option.agentVisibility} />
                ) : (
                  <span className="text-xs opacity-60">{categoryLabels[option.category]}</span>
                )}
              </span>
            </button>
          ))}
          </ChannelPanelHost>}
        </div>
      ) : null}
    </div>
  )
}
