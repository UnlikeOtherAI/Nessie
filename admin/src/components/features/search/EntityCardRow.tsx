import type { EntitySearchHit } from '@nessie/schemas'

import { HighlightedText } from './HighlightedText'
import { EntityCardTile } from './EntityCardTile'
import { shouldShowSearchPassage } from './search-passage'

type EntityCardRowProps = {
  hit: EntitySearchHit
  query: string
  size?: number
  onOpen?: () => void
  option?: { id: string; selected: boolean }
}

/** One admitted search card, drawn the same way in the top bar and on the results page. */
export const EntityCardRow = ({
  hit,
  onOpen,
  option,
  query,
  size = 32,
}: EntityCardRowProps) => {
  const { card, passage } = hit
  const showPassage = passage !== null && shouldShowSearchPassage(card.title, passage.text)
  const body = (
    <>
      <EntityCardTile id={card.ref.id} kind={card.ref.kind} size={size} title={card.title} visual={card.visual} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[color:var(--tx)]">
          <HighlightedText query={query} text={card.title} />
        </span>
        {showPassage ? (
          <span className="block truncate text-xs text-[color:var(--tx2)]">
            <HighlightedText query={query} text={passage.text} />
          </span>
        ) : null}
        {card.context ? (
          <span className="block truncate text-xs text-[color:var(--tx3)]">
            {card.context}
          </span>
        ) : null}
      </span>
    </>
  )
  const className = [
    'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left',
    'transition-colors hover:bg-[color:var(--overlay-weak)]',
  ].join(' ')

  if (!onOpen) return <div className={className}>{body}</div>
  return (
    <button
      aria-selected={option?.selected}
      className={className}
      id={option?.id}
      onClick={onOpen}
      role={option ? 'option' : undefined}
      type="button"
    >
      {body}
    </button>
  )
}
