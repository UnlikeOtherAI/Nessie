import { KINDS, type EntityCard } from '@nessie/schemas'

import { Icon } from './icons'
import { Pill } from './Pill'

/**
 * The one way a reference to another thing is drawn: a card the caller was
 * given, as an icon by kind, its title, one line of context and its state.
 *
 * It fetches nothing and decides nothing. The card is what its owner let this
 * viewer receive, so a thing the viewer may not read is simply not in the data
 * it is given (docs/plans/2026-12-09-nessie-ontology/surfaces.md → "Two
 * components"). Opening is the caller's: the pill only says which card was
 * pressed, and a card with no destination is drawn as plain text.
 */
export const EntityPill = ({ card, onOpen, stateLabel, 'data-testid': testId }: {
  card: EntityCard
  onOpen: (card: EntityCard) => void
  /** The card's state, already in the viewer's language; the owner's token is never shown raw. */
  stateLabel?: string | null
  'data-testid'?: string
}) => {
  const body = (
    <>
      <Icon className="mt-0.5 text-[color:var(--tx3)]" name={KINDS[card.ref.kind].icon} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm text-[color:var(--tx)]">{card.title}</span>
        {card.context ? <span className="block truncate text-xs text-[color:var(--tx3)]">{card.context}</span> : null}
      </span>
      {stateLabel ? <Pill size="sm" tone="muted">{stateLabel}</Pill> : null}
    </>
  )
  const frame = 'flex w-full items-start gap-2 rounded-md px-2 py-1.5'
  return card.destination ? (
    <button
      className={`${frame} hover:bg-[var(--overlay-weak)]`}
      data-entity-kind={card.ref.kind}
      data-testid={testId}
      onClick={() => onOpen(card)}
      type="button"
    >
      {body}
    </button>
  ) : (
    <div className={frame} data-entity-kind={card.ref.kind} data-testid={testId}>{body}</div>
  )
}
