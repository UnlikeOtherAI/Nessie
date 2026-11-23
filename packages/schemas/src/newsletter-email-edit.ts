import {
  NEWSLETTER_COLUMN_SIDES,
  newsletterBlocks,
  newsletterColumnsFor,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterColumnSide,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'

/**
 * The pure edits made to a stored email: the newsletter designer's tools and
 * the browser applying them call the same functions. Each answers the
 * document it was given when the change cannot be made (an unknown id, a
 * block where its kind may not go), so a caller compares identities to know.
 */

/** Where a block sits: the email itself, inside a Section or a Card, or in one column of a Columns block. */
export type NewsletterSlot =
  | { container: 'root' }
  | { container: 'section'; id: string }
  | { container: 'card'; id: string }
  | { container: 'column'; id: string; side: NewsletterColumnSide }

/**
 * The kind of place decides what it holds. A Section goes only in the email
 * itself; a column holds single blocks and Cards; a Card holds single blocks.
 */
export const newsletterSlotHolds = (slot: Pick<NewsletterSlot, 'container'>, type: NewsletterBlockType): boolean => {
  if (slot.container === 'root') return true
  if (type === 'Section') return false
  if (slot.container === 'section') return true
  if (type === 'Columns') return false
  return slot.container === 'column' || type !== 'Card'
}

const sameSlot = (one: NewsletterSlot, other: NewsletterSlot): boolean =>
  one.container === other.container
  && (one.container === 'root' || ('id' in other && one.id === other.id))
  && (one.container !== 'column' || ('side' in other && one.side === other.side))

/** The places a block holds others: a Section's or a Card's one, a Columns block's four. */
const slotsOf = (entry: NewsletterBlock): Array<{ list: readonly NewsletterBlock[]; slot: NewsletterSlot }> => {
  if (entry.type === 'Section') return [{ list: entry.props.blocks, slot: { container: 'section', id: entry.props.id } }]
  if (entry.type === 'Card') return [{ list: entry.props.blocks, slot: { container: 'card', id: entry.props.id } }]
  if (entry.type !== 'Columns') return []
  return NEWSLETTER_COLUMN_SIDES.map((side) => ({
    list: entry.props[side],
    slot: { container: 'column', id: entry.props.id, side },
  }))
}

const listAt = (document: NewsletterEmailDocument, slot: NewsletterSlot): readonly NewsletterBlock[] | null => {
  if (slot.container === 'root') return document.content
  const holder = newsletterBlocks(document).find((entry) => entry.props.id === slot.id)
  if (!holder) return null
  return slotsOf(holder).find((held) => sameSlot(held.slot, slot))?.list ?? null
}

/** The email with one slot's blocks replaced, wherever the block holding them is. */
const withList = (
  document: NewsletterEmailDocument,
  slot: NewsletterSlot,
  next: readonly NewsletterBlock[],
): NewsletterEmailDocument => {
  if (slot.container === 'root') return { ...document, content: [...next] }
  // What a place may hold was checked before the change was asked for, so each list keeps its own type.
  const replace = (list: readonly NewsletterBlock[]): NewsletterBlock[] => list.map((entry): NewsletterBlock => {
    const mine = entry.props.id === slot.id
    if (entry.type === 'Section' || entry.type === 'Card') {
      const blocks = mine && slot.container !== 'column' ? next : replace(entry.props.blocks)
      return { ...entry, props: { ...entry.props, blocks } } as NewsletterBlock
    }
    if (entry.type !== 'Columns') return entry
    const sides = Object.fromEntries(NEWSLETTER_COLUMN_SIDES.map((side) => [
      side, mine && slot.container === 'column' && slot.side === side ? next : replace(entry.props[side]),
    ]))
    return { ...entry, props: { ...entry.props, ...sides } } as NewsletterBlock
  })
  return { ...document, content: replace(document.content) }
}

/** The slot a block is in and its place there, or nothing when the id is unknown. */
export const locateNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
): { index: number; slot: NewsletterSlot } | null => {
  type Found = { index: number; slot: NewsletterSlot }
  const search = (list: readonly NewsletterBlock[], slot: NewsletterSlot): Found | null => {
    const index = list.findIndex((entry) => entry.props.id === id)
    if (index >= 0) return { index, slot }
    for (const entry of list) {
      for (const inner of slotsOf(entry)) {
        const found = search(inner.list, inner.slot)
        if (found) return found
      }
    }
    return null
  }
  return search(document.content, { container: 'root' })
}

export const findNewsletterBlock = (document: NewsletterEmailDocument, id: string): NewsletterBlock | null => {
  const where = locateNewsletterBlock(document, id)
  return where ? listAt(document, where.slot)?.[where.index] ?? null : null
}

export const insertNewsletterBlock = (
  document: NewsletterEmailDocument,
  entry: NewsletterBlock,
  target: { index: number; slot: NewsletterSlot },
): NewsletterEmailDocument => {
  if (!newsletterSlotHolds(target.slot, entry.type)) return document
  // A Card that holds a Card cannot go into a Card or stay valid there; what it holds is checked with it.
  if (target.slot.container === 'card' && entry.type === 'Card') return document
  const list = listAt(document, target.slot)
  if (!list) return document
  const index = Math.max(0, Math.min(target.index, list.length))
  return withList(document, target.slot, [...list.slice(0, index), entry, ...list.slice(index)])
}

export const removeNewsletterBlock = (document: NewsletterEmailDocument, id: string): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  if (!where) return document
  return withList(document, where.slot, (listAt(document, where.slot) ?? []).filter((entry) => entry.props.id !== id))
}

/** Moves a block to a place counted in the document as it is now. */
export const moveNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
  target: { index: number; slot: NewsletterSlot },
): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  const entry = findNewsletterBlock(document, id)
  if (!where || !entry || !newsletterSlotHolds(target.slot, entry.type)) return document
  // A place that is not there is refused before the block leaves its own, or it would be lost.
  if (!listAt(document, target.slot)) return document
  // A block cannot be moved into itself or into something it holds.
  if ('id' in target.slot && (target.slot.id === id || newsletterBlocks({ ...document, content: [entry] })
    .some((held) => 'id' in target.slot && held.props.id === target.slot.id))) return document
  const index = sameSlot(where.slot, target.slot) && where.index < target.index ? target.index - 1 : target.index
  return insertNewsletterBlock(removeNewsletterBlock(document, id), entry, { index, slot: target.slot })
}

/** What a block holds is changed block by block, never through its settings. */
const HELD = new Set(['id', 'blocks', ...NEWSLETTER_COLUMN_SIDES])

/**
 * Changes a block's own settings; its id, its kind and what it holds stay. A
 * setting changed to `null` is one nobody chooses any more, and is left out.
 * Columns going to fewer keep every block: a column no longer shown hands its
 * blocks to the one before it (`newsletterColumnsFor`).
 */
export const updateNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
  patch: Record<string, unknown>,
): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  if (!where) return document
  const named = Object.entries(patch).filter(([key]) => !HELD.has(key))
  // `null` takes an optional setting back to nobody's choice; a picture's `pictureId` is kept as null, which is
  // how a block says it has no picture of the team's (and how it changes to a stock picture).
  const stays = ([key, value]: [string, unknown]): boolean => value !== null || key === 'pictureId'
  const changes = Object.fromEntries(named.filter(stays))
  const cleared = new Set(named.filter((entry) => !stays(entry)).map(([key]) => key))
  const changed = (entry: NewsletterBlock): NewsletterBlock => {
    const kept = Object.fromEntries(Object.entries(entry.props).filter(([key]) => !cleared.has(key)))
    const next = { ...entry, props: { ...kept, ...changes } } as NewsletterBlock
    if (next.type !== 'Columns') return next
    return { ...next, props: { ...next.props, ...newsletterColumnsFor(next.props.layout, next.props) } }
  }
  const list = listAt(document, where.slot) ?? []
  return withList(document, where.slot, list.map((entry) => (entry.props.id === id ? changed(entry) : entry)))
}

/** Changes the email's style; a setting changed to `null` goes back to being nobody's choice. */
export const updateNewsletterStyle = (
  document: NewsletterEmailDocument,
  patch: { [Key in keyof NewsletterEmailStyle]?: NewsletterEmailStyle[Key] | null | undefined },
): NewsletterEmailDocument => {
  const props = Object.fromEntries(Object.entries({ ...document.root.props, ...patch })
    .filter(([, value]) => value !== null && value !== undefined)) as NewsletterEmailStyle
  return { ...document, root: { props } }
}
