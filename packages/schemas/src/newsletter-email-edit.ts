import {
  NEWSLETTER_COLUMN_SIDES,
  newsletterBlocks,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterColumnSide,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
  type NewsletterLeafBlock,
  type NewsletterSectionChild,
} from './newsletter-email.js'

/**
 * The pure edits made to a stored email: the newsletter designer's tools and
 * the browser applying them call the same functions. Each answers the
 * document it was given when the change cannot be made (an unknown id, a
 * block where its kind may not go), so a caller compares identities to know.
 */

/** Where a block sits: the email itself, inside a Section, or in one column of a Columns block. */
export type NewsletterSlot =
  | { container: 'root' }
  | { container: 'section'; id: string }
  | { container: 'column'; id: string; side: NewsletterColumnSide }

/** A Section goes only in the email itself, and a column holds only single blocks: the kind of place decides. */
export const newsletterSlotHolds = (slot: Pick<NewsletterSlot, 'container'>, type: NewsletterBlockType): boolean =>
  slot.container === 'root' || (type !== 'Section' && (slot.container === 'section' || type !== 'Columns'))

const sameSlot = (one: NewsletterSlot, other: NewsletterSlot): boolean =>
  one.container === other.container
  && (one.container === 'root' || ('id' in other && one.id === other.id))
  && (one.container !== 'column' || ('side' in other && one.side === other.side))

/** The places a block holds others: a Section's one, a Columns block's three. */
const slotsOf = (entry: NewsletterBlock): Array<{ list: readonly NewsletterBlock[]; slot: NewsletterSlot }> => {
  if (entry.type === 'Section') {
    return [{ list: entry.props.blocks, slot: { container: 'section', id: entry.props.id } }]
  }
  if (entry.type !== 'Columns') return []
  return NEWSLETTER_COLUMN_SIDES.map((side) => ({
    list: entry.props[side],
    slot: { container: 'column', id: entry.props.id, side },
  }))
}

const listAt = (document: NewsletterEmailDocument, slot: NewsletterSlot): NewsletterBlock[] | null => {
  if (slot.container === 'root') return document.content
  const holder = newsletterBlocks(document).find((entry) => entry.props.id === slot.id)
  if (slot.container === 'section') return holder?.type === 'Section' ? holder.props.blocks : null
  return holder?.type === 'Columns' ? holder.props[slot.side] : null
}

/** The email with one slot's blocks replaced, wherever the block holding them is. */
const withList = (
  document: NewsletterEmailDocument,
  slot: NewsletterSlot,
  next: NewsletterBlock[],
): NewsletterEmailDocument => {
  if (slot.container === 'root') return { ...document, content: next }
  const replace = (entry: NewsletterBlock): NewsletterBlock => {
    if (entry.props.id === slot.id && slot.container === 'section' && entry.type === 'Section') {
      return { ...entry, props: { ...entry.props, blocks: next as NewsletterSectionChild[] } }
    }
    if (entry.props.id === slot.id && slot.container === 'column' && entry.type === 'Columns') {
      return { ...entry, props: { ...entry.props, [slot.side]: next as NewsletterLeafBlock[] } }
    }
    if (entry.type === 'Section' && entry.props.blocks.some((child) => child.props.id === slot.id)) {
      const blocks = entry.props.blocks.map(replace) as NewsletterSectionChild[]
      return { ...entry, props: { ...entry.props, blocks } }
    }
    return entry
  }
  return { ...document, content: document.content.map(replace) }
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
  const index = sameSlot(where.slot, target.slot) && where.index < target.index ? target.index - 1 : target.index
  return insertNewsletterBlock(removeNewsletterBlock(document, id), entry, { index, slot: target.slot })
}

/** What a block holds is changed block by block, never through its settings. */
const HELD = new Set(['id', 'blocks', 'left', 'middle', 'right'])

/**
 * Changes a block's own settings; its id, its kind and what it holds stay.
 * Columns leaving three for two keep the middle's blocks, at the end of the
 * left column.
 */
export const updateNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
  patch: Record<string, unknown>,
): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  if (!where) return document
  const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => !HELD.has(key)))
  const changed = (entry: NewsletterBlock): NewsletterBlock => {
    const next = { ...entry, props: { ...entry.props, ...changes } } as NewsletterBlock
    if (next.type !== 'Columns' || next.props.layout === 'thirds' || next.props.middle.length === 0) return next
    return { ...next, props: { ...next.props, left: [...next.props.left, ...next.props.middle], middle: [] } }
  }
  const list = listAt(document, where.slot) ?? []
  return withList(document, where.slot, list.map((entry) => (entry.props.id === id ? changed(entry) : entry)))
}

export const updateNewsletterStyle = (
  document: NewsletterEmailDocument,
  patch: Partial<NewsletterEmailStyle>,
): NewsletterEmailDocument => ({ ...document, root: { props: { ...document.root.props, ...patch } } })
