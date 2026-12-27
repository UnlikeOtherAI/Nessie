import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useViewport } from '../../../hooks/useViewport'
import { Popover } from '../../overlays/Popover'
import type { MessageReaction } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'

// Resolves the human-readable name of one reaction's author (user or agent).
// Built once per feed (channel members + message authors + agent map + "You").
export type ResolveReactorName = (reaction: MessageReaction) => string

const LONG_PRESS_MS = 450
const MAX_NAMED_REACTORS = 4

type ReactionSummary = {
  count: number
  emoji: string
  names: string[]
  reactedByMe: boolean
}

const summarizeReactions = (
  reactions: MessageReaction[],
  currentUserId: string,
  resolveReactorName: ResolveReactorName,
): ReactionSummary[] => {
  const byEmoji = new Map<string, ReactionSummary>()
  for (const reaction of reactions) {
    const summary = byEmoji.get(reaction.emoji) ?? {
      count: 0,
      emoji: reaction.emoji,
      names: [],
      reactedByMe: false,
    }
    summary.count += 1
    summary.names.push(resolveReactorName(reaction))
    summary.reactedByMe ||= reaction.userId === currentUserId
    byEmoji.set(reaction.emoji, summary)
  }
  return Array.from(byEmoji.values())
}

// "Alice", "Alice and Bob", "Alice, Bob and Cara", "Alice, ... and 3 others".
const formatReactorNames = (
  names: string[],
  formatList: Intl.ListFormat,
  t: (key: string, options?: Record<string, unknown>) => string,
): string => {
  const shown = names.slice(0, MAX_NAMED_REACTORS)
  const hidden = names.length - shown.length
  if (hidden > 0) {
    return t('reactions.withOthers', { names: formatList.format(shown), countLabel: hidden })
  }
  if (shown.length <= 1) {
    return shown[0] ?? t('reactions.someone')
  }
  return formatList.format(shown)
}

type ReactionPillProps = {
  summary: ReactionSummary
  onToggle: (emoji: string) => void
}

// One emoji pill with its "who reacted" popover: shown on hover (fine
// pointers), keyboard focus, and long-press (touch); dismissed on leave,
// blur, Escape, or an outside press. Placement — above the pill, flipped
// below when the pill sits near the top of the window, clamped horizontally
// — belongs to the Popover primitive.
const ReactionPill = ({ summary, onToggle }: ReactionPillProps) => {
  const { t, i18n } = useTranslation('channels')
  const { count, emoji, names, reactedByMe } = summary
  const popoverId = useId()
  const pillRef = useRef<HTMLButtonElement>(null)
  const pressTimer = useRef<number | null>(null)
  const suppressClick = useRef(false)
  const [open, setOpen] = useState(false)
  // Hover is a pointer capability, not a width: the viewport store owns it.
  const canHover = useViewport().capabilities.hover

  const toggleLabel = t(reactedByMe ? 'reactions.removeEmoji' : 'reactions.addEmoji', { emoji })
  const formatList = new Intl.ListFormat(i18n.resolvedLanguage ?? 'en-GB', { style: 'long', type: 'conjunction' })
  const reactorNames = formatReactorNames(names, formatList, t)

  const clearPressTimer = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  useEffect(() => clearPressTimer, [])

  const openFromHover = () => {
    if (canHover) setOpen(true)
  }

  const startLongPress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'touch') {
      return
    }
    clearPressTimer()
    // A previous long-press that never produced a click must not swallow the
    // next tap's toggle.
    suppressClick.current = false
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null
      suppressClick.current = true
      setOpen(true)
    }, LONG_PRESS_MS)
  }

  const handleClick = () => {
    // A completed long-press shows who reacted; it must not also toggle.
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    onToggle(emoji)
  }

  const handleFocus = (event: FocusEvent<HTMLButtonElement>) => {
    if (event.target.matches(':focus-visible')) {
      setOpen(true)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      event.stopPropagation()
      clearPressTimer()
      setOpen(true)
      return
    }
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      setOpen(false)
    }
  }

  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    // Context activation reveals names without running the pill's primary
    // reaction toggle. A completed touch long-press still suppresses its click.
    event.preventDefault()
    event.stopPropagation()
    clearPressTimer()
    setOpen(true)
  }

  return (
    <span
      className="reaction-pill-wrap"
      onMouseEnter={openFromHover}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        aria-describedby={open ? popoverId : undefined}
        aria-label={toggleLabel}
        aria-pressed={reactedByMe}
        className={reactedByMe ? 'reaction-pill reaction-pill-active' : 'reaction-pill'}
        data-nessie-site-agent-gestures="context"
        type="button"
        onBlur={() => setOpen(false)}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        onPointerCancel={clearPressTimer}
        onPointerDown={startLongPress}
        onPointerLeave={clearPressTimer}
        onPointerUp={clearPressTimer}
        ref={pillRef}
      >
        {emoji}
        {count > 1 ? ` ${count}` : ''}
      </button>
      <Popover
        anchorRef={pillRef}
        className="reaction-pill-popover"
        id={popoverId}
        label={t('reactions.popoverLabel', { names: reactorNames, emoji })}
        onClose={() => setOpen(false)}
        open={open}
        placement="top-start"
        role="tooltip"
      >
        <span className="reaction-pill-popover-emoji">{emoji}</span>
        <span>
          <span className="font-semibold text-[color:var(--tx)]">
            {reactorNames}
          </span>
          <span className="text-[color:var(--tx3)]">
            {` ${t('reactions.reactedWith', { emoji })}`}
          </span>
        </span>
      </Popover>
    </span>
  )
}

type ReactionPillsProps = {
  currentUserId: string
  reactions: MessageReaction[]
  resolveReactorName: ResolveReactorName
  onToggle?: (emoji: string) => void
}

// The row of per-emoji reaction pills under a message. Clicking a pill toggles
// the viewer's own reaction; hover / focus / long-press reveals who reacted.
export const ReactionPills = ({
  currentUserId,
  reactions,
  resolveReactorName,
  onToggle,
}: ReactionPillsProps) => {
  const summaries = useMemo(
    () => summarizeReactions(reactions, currentUserId, resolveReactorName),
    [currentUserId, reactions, resolveReactorName],
  )

  if (summaries.length === 0) {
    return null
  }

  return (
    <div
      className="mt-1 flex flex-wrap gap-1"
      onClick={(event: MouseEvent<HTMLDivElement>) => event.stopPropagation()}
    >
      {summaries.map((summary) => onToggle ? (
        <ReactionPill key={summary.emoji} summary={summary} onToggle={onToggle} />
      ) : (
        <span className="reaction-pill" key={summary.emoji}>{summary.emoji} {summary.count}</span>
      ))}
    </div>
  )
}
