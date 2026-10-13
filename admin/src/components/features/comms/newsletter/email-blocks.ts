/**
 * The email a campaign sends, as the builder edits it: a column of blocks, two
 * deep at most (a Two columns block holds blocks, never another Two columns),
 * under one style. Every change is a pure function over the document, so the
 * canvas, the designer agent's tools and the tests all edit through the same
 * door (docs/plans/2026-10-13-newsletter-campaigns-ui.md).
 */

export type Align = 'center' | 'left' | 'right'

export const BLOCK_TYPES = ['logo', 'heading', 'text', 'image', 'button', 'columns', 'divider', 'spacer'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]

export type ColumnSide = 'left' | 'right'

export type EmailBlock =
  /** The team's own picture: nothing to upload, it is already there. */
  | { align: Align; id: string; size: 'lg' | 'md' | 'sm'; type: 'logo' }
  | { align: Align; id: string; level: 1 | 2; text: string; type: 'heading' }
  | { align: Align; id: string; text: string; type: 'text' }
  /** A picture from the team's pictures folder in Documents, by its id. */
  | { align: Align; alt: string; id: string; link: string; pictureId: string | null; type: 'image'; width: 'full' | 'half' }
  | { align: Align; id: string; label: string; type: 'button'; url: string }
  | { id: string; left: EmailBlock[]; right: EmailBlock[]; type: 'columns' }
  | { id: string; type: 'divider' }
  | { height: 'lg' | 'md' | 'sm'; id: string; type: 'spacer' }

export type EmailStyle = {
  /** Buttons and links. */
  accentColor: string
  /** The page behind the email's white card. */
  backgroundColor: string
  /** A Google Fonts family name; `email-fonts.ts` knows its fallback stack. */
  fontFamily: string
  textColor: string
}

export type EmailDocument = { blocks: EmailBlock[]; style: EmailStyle }

export const DEFAULT_STYLE: EmailStyle = {
  accentColor: '#4f46e5',
  backgroundColor: '#f3f4f6',
  fontFamily: 'Inter',
  textColor: '#1f2937',
}

export const emptyDocument = (): EmailDocument => ({ blocks: [], style: { ...DEFAULT_STYLE } })

/** Where a block sits: the email itself, or one side of a Two columns block. */
export type Slot = { container: 'root' } | { container: 'column'; id: string; side: ColumnSide }

/** A place a block can be dropped: a slot and the position in it. */
export type DropTarget = { index: number; slot: Slot }

export const sameSlot = (a: Slot, b: Slot): boolean =>
  a.container === 'root' ? b.container === 'root'
    : b.container === 'column' && a.id === b.id && a.side === b.side

const counter = { next: 1 }

/** Ids only need to be unique inside one document; a short counter keeps fixtures readable. */
export const nextBlockId = (type: BlockType): string => `${type}-${counter.next++}`

/** A fresh block of a kind, with the words a first-time person can replace. */
export type BlockPlaceholders = { button: string; heading: string; text: string }

export const newBlock = (type: BlockType, placeholder: BlockPlaceholders): EmailBlock => {
  const id = nextBlockId(type)
  switch (type) {
    case 'logo': return { align: 'left', id, size: 'md', type }
    case 'heading': return { align: 'left', id, level: 1, text: placeholder.heading, type }
    case 'text': return { align: 'left', id, text: placeholder.text, type }
    case 'image': return { align: 'center', alt: '', id, link: '', pictureId: null, type, width: 'full' }
    case 'button': return { align: 'center', id, label: placeholder.button, type, url: '' }
    case 'columns': return { id, left: [], right: [], type }
    case 'divider': return { id, type }
    case 'spacer': return { height: 'md', id, type }
  }
}

const listAt = (document: EmailDocument, slot: Slot): EmailBlock[] | null => {
  if (slot.container === 'root') return document.blocks
  const columns = document.blocks.find((block) => block.id === slot.id)
  return columns && columns.type === 'columns' ? columns[slot.side] : null
}

const withList = (document: EmailDocument, slot: Slot, next: EmailBlock[]): EmailDocument => {
  if (slot.container === 'root') return { ...document, blocks: next }
  return {
    ...document,
    blocks: document.blocks.map((block) =>
      block.id === slot.id && block.type === 'columns' ? { ...block, [slot.side]: next } : block),
  }
}

/** The slot a block is in and its index there, or nothing when the id is unknown. */
export const locateBlock = (document: EmailDocument, id: string): { index: number; slot: Slot } | null => {
  const atRoot = document.blocks.findIndex((block) => block.id === id)
  if (atRoot >= 0) return { index: atRoot, slot: { container: 'root' } }
  for (const block of document.blocks) {
    if (block.type !== 'columns') continue
    for (const side of ['left', 'right'] as const) {
      const index = block[side].findIndex((child) => child.id === id)
      if (index >= 0) return { index, slot: { container: 'column', id: block.id, side } }
    }
  }
  return null
}

export const findBlock = (document: EmailDocument, id: string): EmailBlock | null => {
  const where = locateBlock(document, id)
  return where ? listAt(document, where.slot)?.[where.index] ?? null : null
}

/** A Two columns block may hold anything but another Two columns. */
export const canDrop = (type: BlockType, slot: Slot): boolean => slot.container === 'root' || type !== 'columns'

export const insertBlock = (document: EmailDocument, block: EmailBlock, target: DropTarget): EmailDocument => {
  if (!canDrop(block.type, target.slot)) return document
  const list = listAt(document, target.slot)
  if (!list) return document
  const index = Math.max(0, Math.min(target.index, list.length))
  return withList(document, target.slot, [...list.slice(0, index), block, ...list.slice(index)])
}

export const removeBlock = (document: EmailDocument, id: string): EmailDocument => {
  const where = locateBlock(document, id)
  if (!where) return document
  const list = listAt(document, where.slot) ?? []
  return withList(document, where.slot, list.filter((block) => block.id !== id))
}

/**
 * Moves a block to a target counted in the document as it is now. The target's
 * index is read before the block leaves, so dropping onto the gap just after
 * itself is a no-op rather than a jump.
 */
export const moveBlock = (document: EmailDocument, id: string, target: DropTarget): EmailDocument => {
  const where = locateBlock(document, id)
  const block = findBlock(document, id)
  if (!where || !block || !canDrop(block.type, target.slot)) return document
  if (target.slot.container === 'column' && target.slot.id === id) return document
  let index = target.index
  if (sameSlot(where.slot, target.slot) && where.index < index) index -= 1
  return insertBlock(removeBlock(document, id), block, { index, slot: target.slot })
}

/** One step up or down inside its own slot: the keyboard's way of dragging. */
export const nudgeBlock = (document: EmailDocument, id: string, direction: -1 | 1): EmailDocument => {
  const where = locateBlock(document, id)
  if (!where) return document
  const list = listAt(document, where.slot) ?? []
  const index = where.index + direction
  if (index < 0 || index >= list.length) return document
  return moveBlock(document, id, { index: direction > 0 ? index + 1 : index, slot: where.slot })
}

export const updateBlock = <T extends EmailBlock>(
  document: EmailDocument,
  id: string,
  patch: Partial<Omit<T, 'id' | 'type'>>,
): EmailDocument => {
  const where = locateBlock(document, id)
  if (!where) return document
  const list = listAt(document, where.slot) ?? []
  return withList(document, where.slot,
    list.map((block) => (block.id === id ? { ...block, ...patch } as EmailBlock : block)))
}

const cloneWithNewIds = (block: EmailBlock): EmailBlock => {
  const id = nextBlockId(block.type)
  return block.type === 'columns'
    ? { ...block, id, left: block.left.map(cloneWithNewIds), right: block.right.map(cloneWithNewIds) }
    : { ...block, id }
}

/** A copy placed right after the original, so a repeated section is one press away. */
export const duplicateBlock = (document: EmailDocument, id: string): { document: EmailDocument; id: string | null } => {
  const where = locateBlock(document, id)
  const block = findBlock(document, id)
  if (!where || !block) return { document, id: null }
  const copy = cloneWithNewIds(block)
  return { document: insertBlock(document, copy, { index: where.index + 1, slot: where.slot }), id: copy.id }
}

/** A document copied with fresh ids, so a template can be used twice without blocks sharing an id. */
export const cloneDocument = (document: EmailDocument): EmailDocument => ({
  blocks: document.blocks.map(cloneWithNewIds),
  style: { ...document.style },
})

export const updateStyle = (document: EmailDocument, patch: Partial<EmailStyle>): EmailDocument =>
  ({ ...document, style: { ...document.style, ...patch } })

/** Every block in reading order, for a search or a count. */
export const allBlocks = (document: EmailDocument): EmailBlock[] =>
  document.blocks.flatMap((block) => (block.type === 'columns' ? [block, ...block.left, ...block.right] : [block]))

/** The text a recipient reads, in order — what a preview line and a search see. */
export const documentText = (document: EmailDocument): string =>
  allBlocks(document)
    .flatMap((block) => (block.type === 'heading' || block.type === 'text' ? [block.text] : block.type === 'button' ? [block.label] : []))
    .join(' ')
    .trim()
