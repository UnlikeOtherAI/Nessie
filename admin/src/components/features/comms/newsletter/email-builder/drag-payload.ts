import { BLOCK_TYPES, type BlockType } from '../email-blocks'

/**
 * What a drag carries, spelled into the data-transfer *type* so a drop zone
 * can read it during dragover — the one moment the payload itself is sealed.
 * A new block from the palette carries its kind; a move carries the kind and
 * the block's id.
 */

const NEW_PREFIX = 'application/x-nessie-block/'
const MOVE_PREFIX = 'application/x-nessie-move/'

export type DragPayload = { kind: 'new'; type: BlockType } | { id: string; kind: 'move'; type: BlockType }

export const writePayload = (transfer: DataTransfer, payload: DragPayload): void => {
  transfer.effectAllowed = payload.kind === 'move' ? 'move' : 'copy'
  transfer.setData(`${payload.kind === 'move' ? MOVE_PREFIX : NEW_PREFIX}${payload.type}`, payload.kind === 'move' ? payload.id : payload.type)
  // Firefox refuses to start a drag without a text item.
  transfer.setData('text/plain', payload.kind === 'move' ? payload.id : payload.type)
}

const isBlockType = (value: string): value is BlockType => (BLOCK_TYPES as readonly string[]).includes(value)

/** The payload's kind and block type, readable at dragover; the id only arrives on drop. */
export const peekPayload = (transfer: DataTransfer): { kind: 'move' | 'new'; type: BlockType } | null => {
  for (const type of transfer.types) {
    if (type.startsWith(NEW_PREFIX) && isBlockType(type.slice(NEW_PREFIX.length))) return { kind: 'new', type: type.slice(NEW_PREFIX.length) as BlockType }
    if (type.startsWith(MOVE_PREFIX) && isBlockType(type.slice(MOVE_PREFIX.length))) return { kind: 'move', type: type.slice(MOVE_PREFIX.length) as BlockType }
  }
  return null
}

export const readPayload = (transfer: DataTransfer): DragPayload | null => {
  const peeked = peekPayload(transfer)
  if (!peeked) return null
  if (peeked.kind === 'new') return { kind: 'new', type: peeked.type }
  const id = transfer.getData(`${MOVE_PREFIX}${peeked.type}`) || transfer.getData('text/plain')
  return id ? { id, kind: 'move', type: peeked.type } : null
}
