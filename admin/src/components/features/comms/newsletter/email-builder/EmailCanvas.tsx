import { useState, type DragEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../../primitives/icons'
import { canDrop, type BlockType, type DropTarget, type EmailBlock, type EmailDocument, type Slot } from '../email-blocks'
import { peekPayload, readPayload, writePayload } from './drag-payload'
import { BlockContent, EmailFooter, EmailFrame, type SlotRenderer } from './EmailRender'

type CanvasProps = {
  document: EmailDocument
  listName: string
  /** No palette beside the canvas: the empty email points at the Add block button instead. */
  narrow?: boolean
  onDropNew: (type: BlockType, target: DropTarget) => void
  onDuplicate: (id: string) => void
  onMove: (id: string, target: DropTarget) => void
  onNudge: (id: string, direction: -1 | 1) => void
  onRemove: (id: string) => void
  onSelect: (id: string | null) => void
  selectedId: string | null
  width: number
}

/** A gap a block can land in. It opens while something that may land there is over it. */
const DropZone = ({ dragging, onDrop, target }: {
  dragging: BlockType | null
  onDrop: (event: DragEvent<HTMLDivElement>, target: DropTarget) => void
  target: DropTarget
}) => {
  const [over, setOver] = useState(false)
  const allowed = (event: DragEvent<HTMLDivElement>) => {
    const payload = peekPayload(event.dataTransfer)
    return payload !== null && canDrop(payload.type, target.slot)
  }
  const open = dragging !== null && canDrop(dragging, target.slot)
  return (
    <div
      aria-hidden="true"
      className={[
        'rounded transition-[height,background-color] duration-150',
        over ? 'h-10 border-2 border-dashed border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
          : open ? 'h-4 border border-dashed border-[color:var(--border-strong)]' : 'h-1',
      ].join(' ')}
      onDragLeave={() => setOver(false)}
      onDragOver={(event) => {
        if (!allowed(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = peekPayload(event.dataTransfer)?.kind === 'move' ? 'move' : 'copy'
        setOver(true)
      }}
      onDrop={(event) => { setOver(false); onDrop(event, target) }}
    />
  )
}

/**
 * The email on the canvas: every block in its place, each with the handles
 * to move, copy or remove it, and a gap between every two where a dragged
 * block can land — inside a Two columns block as well. A press selects; the
 * settings panel edits the selected block.
 */
export const EmailCanvas = ({
  document, listName, narrow = false, onDropNew, onDuplicate, onMove, onNudge, onRemove, onSelect, selectedId, width,
}: CanvasProps) => {
  const { t } = useTranslation('commsNewsletter')
  const [dragging, setDragging] = useState<BlockType | null>(null)
  const drop = (event: DragEvent<HTMLDivElement>, target: DropTarget) => {
    event.preventDefault()
    const payload = readPayload(event.dataTransfer)
    setDragging(null)
    if (!payload) return
    if (payload.kind === 'new') onDropNew(payload.type, target)
    else onMove(payload.id, target)
  }

  const wrap = (block: EmailBlock, inner: ReactNode) => {
    const selected = block.id === selectedId
    const name = t(`builder.blocks.${block.type}.name`)
    return (
      <div
        aria-label={name}
        aria-pressed={selected}
        className={[
          'group relative rounded outline-offset-4 transition-shadow',
          selected ? 'ring-2 ring-[color:var(--accent)]' : 'hover:ring-1 hover:ring-[color:var(--border-strong)]',
        ].join(' ')}
        draggable
        key={block.id}
        onClick={(event) => { event.stopPropagation(); onSelect(block.id) }}
        onDragEnd={() => setDragging(null)}
        onDragStart={(event) => { event.stopPropagation(); writePayload(event.dataTransfer, { id: block.id, kind: 'move', type: block.type }); setDragging(block.type) }}
        onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect(block.id) } }}
        role="button"
        tabIndex={0}
      >
        {inner}
        <div
          className={[
            'absolute -right-1 -top-3 flex items-center gap-0.5 rounded border border-[color:var(--sep)] bg-[color:var(--panel)] p-0.5 shadow',
            selected ? '' : 'invisible group-hover:visible',
          ].join(' ')}
          onClick={(event) => event.stopPropagation()}
        >
          <span className="cursor-grab px-1 text-[color:var(--tx3)]" title={t('builder.drag')}><Icon name="grip" size="sm" /></span>
          {([['chevronUp', -1, 'moveUp'], ['chevronDown', 1, 'moveDown']] as const).map(([icon, direction, key]) => (
            <button aria-label={t(`builder.${key}`, { block: name })} className="rounded p-1 text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]"
              key={key} onClick={() => onNudge(block.id, direction)} type="button"><Icon name={icon} size="sm" /></button>
          ))}
          <button aria-label={t('builder.duplicateBlock', { block: name })} className="rounded p-1 text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]"
            onClick={() => onDuplicate(block.id)} type="button"><Icon name="copy" size="sm" /></button>
          <button aria-label={t('builder.removeBlock', { block: name })} className="rounded p-1 text-[color:var(--danger-text)] hover:bg-[color:var(--danger-soft)]"
            onClick={() => onRemove(block.id)} type="button"><Icon name="trash" size="sm" /></button>
        </div>
      </div>
    )
  }

  const renderSlot: SlotRenderer = (slot: Slot, blocks: EmailBlock[]) => (
    <div className="grid gap-2">
      <DropZone dragging={dragging} onDrop={drop} target={{ index: 0, slot }} />
      {blocks.length === 0 && slot.container === 'column' ? (
        <div className="rounded border border-dashed border-[color:var(--border-strong)] px-2 py-6 text-center text-xs text-[color:var(--tx3)]">
          {t('builder.emptyColumn')}
        </div>
      ) : null}
      {blocks.map((block, index) => (
        <div className="grid gap-2" key={block.id}>
          {wrap(block, <BlockContent block={block} renderSlot={renderSlot} style={document.style} />)}
          <DropZone dragging={dragging} onDrop={drop} target={{ index: index + 1, slot }} />
        </div>
      ))}
    </div>
  )

  return (
    <div
      className="mx-auto"
      onClick={() => onSelect(null)}
      onDragEnter={(event) => {
        const payload = peekPayload(event.dataTransfer)
        if (payload) setDragging(payload.type)
      }}
      onDragOver={(event) => { if (peekPayload(event.dataTransfer)) event.preventDefault() }}
      onDrop={(event) => {
        // A drop beside every zone lands at the end, so a dragged block is never lost.
        if (event.defaultPrevented) return
        drop(event, { index: document.blocks.length, slot: { container: 'root' } })
      }}
      style={{ width }}
    >
      <EmailFrame style={document.style} width={width}>
        {document.blocks.length === 0 ? (
          <div className="grid gap-2">
            <DropZone dragging={dragging} onDrop={drop} target={{ index: 0, slot: { container: 'root' } }} />
            <div className="rounded border-2 border-dashed border-[color:var(--border-strong)] px-4 py-12 text-center text-sm text-[color:var(--tx3)]">
              {t(narrow ? 'builder.emptyCanvasNarrow' : 'builder.emptyCanvas')}
            </div>
          </div>
        ) : renderSlot({ container: 'root' }, document.blocks)}
        <EmailFooter listName={listName} style={document.style} />
      </EmailFrame>
    </div>
  )
}
