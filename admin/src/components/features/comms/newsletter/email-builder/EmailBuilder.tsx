import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useViewport } from '../../../../../hooks/useViewport'
import { Sheet } from '../../../../overlays/Sheet'
import { TabBar } from '../../../../primitives/TabBar'
import { Disclosure } from '../../../../shared/Disclosure'
import type { PageHeaderAction } from '../../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../../shared/ScreenHeader'
import { DesignerAssistantDock } from '../../../agents/designer/DesignerAssistantDock'
import { SaveTemplateDialog } from '../CampaignDialogs'
import {
  duplicateBlock, findBlock, insertBlock, locateBlock, moveBlock, newBlock, nudgeBlock, removeBlock, updateBlock,
  updateStyle, type BlockType, type DropTarget, type EmailDocument,
} from '../email-blocks'
import type { Campaign } from '../newsletter-model'
import { newsletterActions, useNewsletterState } from '../newsletter-store'
import { BlockPalette } from './BlockPalette'
import { BlockSettings, EmailStyleSettings } from './BlockSettings'
import { EmailCanvas } from './EmailCanvas'
import { EMAIL_WIDTH, PHONE_WIDTH } from './EmailRender'
import { EmailPreviewDialog } from './EmailPreviewDialog'
import { MockNewsletterDesignerChat } from './MockNewsletterDesignerChat'

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]

/**
 * The email builder (docs/plans/2026-10-13-newsletter-campaigns-ui.md → "The
 * builder"): blocks on the left, the email in the middle as it will arrive,
 * the designer on the right. Dragging a block from the left drops it where
 * the gap opens; pressing it adds it after the selected block. The selected
 * block's settings take the left panel's place until Back. Below the `lg`
 * width the panel is a sheet opened from the bar under the canvas, since a
 * phone has no room for three columns and no drag to speak of.
 */
export const EmailBuilder = ({ campaign, initialDesignerOpen, onDone }: {
  campaign: Campaign
  /** Pins the designer dock open or closed; absent, open on a wide screen. */
  initialDesignerOpen?: boolean
  onDone: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const state = useNewsletterState()
  const viewport = useViewport()
  const wide = viewport.atLeast.lg
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  // Open from the start only where three columns have room; narrower screens get the Open button.
  const [designerOpen, setDesignerOpen] = useState(initialDesignerOpen ?? viewport.atLeast['2xl'])
  // A phone opens on the phone's width: that is what its owner's readers see too.
  const [width, setWidth] = useState<Width>(viewport.atLeast.md ? 'desktop' : 'phone')
  const [dialog, setDialog] = useState<'preview' | 'template' | null>(null)
  const document = campaign.content
  const listName = state.lists.find((list) => list.id === campaign.listId)?.name ?? t('builder.footer.genericList')
  const placeholders = { button: t('builder.placeholders.button'), heading: t('builder.placeholders.heading'), text: t('builder.placeholders.text') }
  const selected = selectedId ? findBlock(document, selectedId) : null
  const canvasArea = useRef<HTMLDivElement | null>(null)
  const [areaWidth, setAreaWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = canvasArea.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => { if (entry) setAreaWidth(entry.contentRect.width) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const emailWidth = width === 'phone' ? PHONE_WIDTH : EMAIL_WIDTH
  const scale = areaWidth === null ? 1 : Math.min(1, areaWidth / (emailWidth + 8))
  const setDocument = (next: EmailDocument) => {
    if (next !== document) newsletterActions.updateCampaign(campaign.id, { content: next })
  }

  /** After the selected block in its own slot, or at the end of the email. */
  const add = (type: BlockType) => {
    const where = selectedId ? locateBlock(document, selectedId) : null
    const target: DropTarget = where ? { index: where.index + 1, slot: where.slot } : { index: document.blocks.length, slot: { container: 'root' } }
    const block = newBlock(type, placeholders)
    const next = insertBlock(document, block, target)
    if (next === document) return
    setDocument(next)
    setSelectedId(block.id)
    setSheetOpen(false)
  }
  const select = (id: string | null) => {
    setSelectedId(id)
    if (!wide && id) setSheetOpen(true)
  }
  const remove = (id: string) => { setDocument(removeBlock(document, id)); if (selectedId === id) setSelectedId(null) }

  const actions: PageHeaderAction[] = [
    { id: 'done', label: t('builder.done'), onSelect: onDone, primary: true, priority: 100 },
    { icon: 'eye', id: 'preview', label: t('actions.preview'), onSelect: () => setDialog('preview'), priority: 50 },
    { id: 'more', items: [{ id: 'template', label: t('builder.saveTemplate'), onSelect: () => setDialog('template') }], kind: 'menu',
      label: t('actions.more'), priority: 10 },
  ]

  const panel = selected ? (
    <BlockSettings
      block={selected}
      folder={state.settings.picturesFolder}
      onBack={() => { setSelectedId(null); setSheetOpen(false) }}
      onChange={(patch) => setDocument(updateBlock(document, selected.id, patch))}
      onUpload={(name) => newsletterActions.uploadPicture(name).id}
      pictures={state.pictures}
    />
  ) : (
    <div className="grid gap-5">
      <BlockPalette onAdd={add} />
      <Disclosure label={t('builder.style.title')} open summary={document.style.fontFamily}>
        <EmailStyleSettings onChange={(patch) => setDocument(updateStyle(document, patch))} style={document.style} />
      </Disclosure>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} backLabel={t('builder.back')} flowOwnsBack onBack={onDone} title={campaign.name} />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {wide ? (
          <aside aria-label={t('builder.panelLabel')} className="w-80 shrink-0 overflow-y-auto border-r border-[color:var(--sep)] p-4">
            {panel}
          </aside>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--sep)] px-4 py-2 text-sm">
            <div className="min-w-0 truncate text-[color:var(--tx2)]">
              {campaign.subject ? t('builder.subjectLine', { subject: campaign.subject }) : t('builder.noSubjectYet')}
            </div>
            <TabBar ariaLabel={t('preview.widthLabel')} items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
              onChange={setWidth} role="radiogroup" size="sm" value={width} />
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-[color:var(--bg)] p-4 sm:p-6" ref={canvasArea}>
            {/* Beside the panel and the designer the area can be narrower than the email; it is then
                shown smaller rather than cut off, since a cropped email cannot be laid out. */}
            <div style={{ zoom: scale }}>
            <EmailCanvas
              document={document}
              listName={listName}
              narrow={!wide}
              onDropNew={(type, target) => {
                const block = newBlock(type, placeholders)
                setDocument(insertBlock(document, block, target))
                setSelectedId(block.id)
              }}
              onDuplicate={(id) => {
                const result = duplicateBlock(document, id)
                setDocument(result.document)
                if (result.id) setSelectedId(result.id)
              }}
              onMove={(id, target) => setDocument(moveBlock(document, id, target))}
              onNudge={(id, direction) => setDocument(nudgeBlock(document, id, direction))}
              onRemove={remove}
              onSelect={select}
              selectedId={selectedId}
              width={width === 'phone' ? PHONE_WIDTH : EMAIL_WIDTH}
            />
            </div>
          </div>
          {wide ? null : (
            <div className="flex items-center gap-2 border-t border-[color:var(--sep)] p-3">
              <button className="admin-button admin-button-primary" onClick={() => { setSelectedId(null); setSheetOpen(true) }} type="button">
                {t('builder.addBlock')}
              </button>
              {selected ? (
                <button className="admin-button admin-button-secondary" onClick={() => setSheetOpen(true)} type="button">
                  {t('builder.editBlock', { block: t(`builder.blocks.${selected.type}.name`) })}
                </button>
              ) : null}
            </div>
          )}
        </div>
        <DesignerAssistantDock onOpen={() => setDesignerOpen(true)} open={designerOpen} openLabel={t('builder.designer.open')}>
          <MockNewsletterDesignerChat campaignName={campaign.name} onClose={() => setDesignerOpen(false)} />
        </DesignerAssistantDock>
      </div>
      {wide ? null : (
        <Sheet onClose={() => setSheetOpen(false)} open={sheetOpen} side="bottom" size="md" title={t('builder.panelLabel')}>
          <div className="max-h-[70dvh] overflow-y-auto rounded-t-xl bg-[color:var(--panel)] p-4">{panel}</div>
        </Sheet>
      )}
      <EmailPreviewDialog campaign={campaign} onClose={() => setDialog(null)} open={dialog === 'preview'} />
      <SaveTemplateDialog
        existingNames={state.templates.map((template) => template.name)}
        onClose={() => setDialog(null)}
        onSave={(name) => { newsletterActions.saveTemplate(name, document); setDialog(null) }}
        open={dialog === 'template'}
      />
    </div>
  )
}
