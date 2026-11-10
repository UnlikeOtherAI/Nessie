import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Puck, createUsePuck, useGetPuck } from '@puckeditor/core'
import { NEWSLETTER_EMAIL_METRICS as M, type NewsletterBlockType } from '@nessie/schemas'

import { useViewport } from '../../../../../hooks/useViewport'
import { Sheet } from '../../../../overlays/Sheet'
import { Notice } from '../../../../primitives/Notice'
import { TabBar } from '../../../../primitives/TabBar'
import type { PageHeaderAction } from '../../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../../shared/ScreenHeader'
import { HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, useHelpRail } from '../../../../shared/HelpRail'
import { useSiteAgentRail } from '../../../../../providers/site-agent-context'
import { useLocation } from 'react-router-dom'
import { useTabParam } from '../../../../../navigation/useTabParam'
import { BlockList } from './BlockList'
import { ROOT_ZONE, zoneHolds } from './BuilderActionBar'
import type { BuilderSaveState } from './useBuilderSave'
import { BLOCK_KEYS } from './useBuilderWords'

const usePuck = createUsePuck()

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]
const SIDE_TABS = ['blocks', 'outline'] as const
type SideTab = (typeof SIDE_TABS)[number]

/** The email with its page padding at a desktop's width; a phone's is the phone. */
const FRAME_WIDTH: Record<Width, number> = { desktop: M.width + M.pagePadding * 2, phone: M.widthPhone }

/**
 * The builder's screen, inside Puck: blocks and the outline on the left, the
 * email in the middle in a frame of its own (so a phone's width really is a
 * phone's), the selected block's settings — or the email's style — on the
 * right, and the designer beside that. Below `lg` the two side panels are
 * sheets opened from the bar under the canvas: a phone has room for the email
 * and nothing else. Below `2xl` the same happens while the designer is open:
 * four columns would leave the email a thumbnail, so the designer takes the
 * panels' room and the bar under the canvas brings them back as sheets.
 */
export const BuilderLayout = ({
  campaignName, designer, initialDesignerOpen, onDone, onPreview, onReload, onRetry, onSaveTemplate, saveState, subject,
}: {
  campaignName: string
  /** The designer's conversation; the layout only gives it its dock. */
  designer: (close: () => void) => ReactNode
  initialDesignerOpen?: boolean
  onDone: () => void
  onPreview: () => void
  onReload: () => void
  onRetry: () => void
  onSaveTemplate: () => void
  saveState: BuilderSaveState
  subject: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const viewport = useViewport()
  const wide = viewport.atLeast.lg
  const getPuck = useGetPuck()
  const dispatch = usePuck((puck) => puck.dispatch)
  const selected = usePuck((puck) => puck.selectedItem)
  const hasPast = usePuck((puck) => puck.history.hasPast)
  const hasFuture = usePuck((puck) => puck.history.hasFuture)
  const [sideTab, setSideTab] = useState<SideTab>('blocks')
  const [sheet, setSheet] = useState<'blocks' | 'settings' | null>(null)
  // A phone opens on the phone's width: that is what its owner's readers see too.
  const [chosenWidth, setWidth] = useState<Width>('desktop')
  const width: Width = viewport.atLeast.md ? chosenWidth : 'phone'
  const help = useHelpRail('newsletter-builder', initialDesignerOpen, false)
  const sharedRail = useSiteAgentRail(useLocation().pathname)
  const [, selectAssistant] = useTabParam('assistant', ['help', 'chat', 'page'] as const, 'page')
  const panels = wide && (!(help.open || sharedRail.open) || viewport.atLeast['2xl'])

  // Beside the panels the area can be narrower than the email; it is then shown smaller
  // rather than cut off, since a cropped email cannot be laid out.
  const area = useRef<HTMLDivElement | null>(null)
  const [areaWidth, setAreaWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = area.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => { if (entry) setAreaWidth(entry.contentRect.width) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const frameWidth = FRAME_WIDTH[width]
  const scale = areaWidth === null ? 1 : Math.min(1, areaWidth / frameWidth)

  /** After the selected block, in its own column when it is in one; else at the end of the email. */
  const add = (type: NewsletterBlockType) => {
    const { appState } = getPuck()
    const at = appState.ui.itemSelector
    const zone = at?.zone && zoneHolds(at.zone, type) ? at.zone : ROOT_ZONE
    const index = at && zone === at.zone ? at.index + 1 : appState.data.content.length
    dispatch({ componentType: type, destinationIndex: index, destinationZone: zone, type: 'insert' })
    dispatch({ type: 'setUi', ui: { itemSelector: { index, zone } } })
    setSheet(null)
  }
  const deselect = () => dispatch({ type: 'setUi', ui: { itemSelector: null } })
  const selectedName = selected
    ? t(`builder.blocks.${BLOCK_KEYS[selected.type as NewsletterBlockType]}.name`) : null

  const actions: PageHeaderAction[] = [
    { id: 'done', label: t('builder.done'), onSelect: onDone, primary: true, priority: 100 },
    { icon: 'eye', id: 'preview', label: t('actions.preview'), onSelect: onPreview, priority: 50 },
    { id: 'more', items: [{ id: 'template', label: t('builder.saveTemplate'), onSelect: onSaveTemplate }], kind: 'menu',
      label: t('actions.more'), priority: 10 },
  ]

  const settings = (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-2 px-4 pt-4">
        <h2 className="text-sm font-semibold text-[color:var(--tx)]">{selectedName ?? t('builder.style.title')}</h2>
        {selected ? (
          <button className="text-xs text-[color:var(--lnk)] hover:underline" onClick={deselect} type="button">
            {t('builder.style.title')}
          </button>
        ) : null}
      </div>
      <div className="nl-builder-fields"><Puck.Fields /></div>
    </div>
  )

  return (
    <HelpRailLayout open={help.open} wide={help.wide}
      onOpen={() => { selectAssistant('page'); help.setOpen(true) }} onClose={() => help.setOpen(false)}
      rail={<HelpRail id="newsletter-builder-help" onClose={() => help.setOpen(false)}
        assistant={{ label: t('builder.designer.name'), content: designer(() => { sharedRail.close(); help.setOpen(false) }) }}>
        <HelpRailSection title={t('builder.help.title')}>{t('builder.help.body')}</HelpRailSection>
        <HelpRailGuideLink href="https://nessie.works/docs/newsletters" />
      </HelpRail>}>
      <ScreenHeader actions={actions} backLabel={t('builder.back')} flowOwnsBack onBack={onDone} title={campaignName} />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {panels ? (
          <aside aria-label={t('builder.panelLabel')}
            className="flex w-72 shrink-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)]">
            <div className="border-b border-[color:var(--sep)] px-4 py-2">
              <TabBar ariaLabel={t('builder.panelLabel')}
                items={SIDE_TABS.map((value) => ({ label: t(`builder.side.${value}`), value }))}
                onChange={setSideTab} size="sm" value={sideTab} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {sideTab === 'blocks' ? <BlockList onAdd={add} /> : <Puck.Outline />}
            </div>
          </aside>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[color:var(--sep)] px-4 py-2 text-sm">
            {/* On a phone the subject takes a line of its own, so the controls under it are never squeezed. */}
            <div className="min-w-0 flex-1 basis-full truncate text-[color:var(--tx2)] md:basis-0">
              {subject ? t('builder.subjectLine', { subject }) : t('builder.noSubjectYet')}
            </div>
            {/* Between the two side panels the row can be narrower than its controls: they wrap, never spill. */}
            <div className="flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-2 md:flex-none">
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={!hasPast}
                onClick={() => getPuck().history.back()} type="button">{t('builder.undo')}</button>
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={!hasFuture}
                onClick={() => getPuck().history.forward()} type="button">{t('builder.redo')}</button>
              <span aria-live="polite" className="text-xs text-[color:var(--tx3)]">{t(`builder.save.${saveState}`)}</span>
              <span className="flex-1" />
              {/* A phone shows the phone's width and has no other to offer. */}
              {viewport.atLeast.md ? (
                <TabBar ariaLabel={t('preview.widthLabel')}
                  items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
                  onChange={setWidth} role="radiogroup" size="sm" value={width} />
              ) : null}
            </div>
          </div>
          {saveState === 'conflict' ? (
            <div className="px-4 pt-3">
              <Notice tone="warning">
                {t('builder.conflict')}{' '}
                <button className="underline" onClick={onReload} type="button">{t('builder.reload')}</button>
              </Notice>
            </div>
          ) : null}
          {saveState === 'failed' ? (
            <div className="px-4 pt-3">
              <Notice tone="danger">
                {t('builder.saveFailed')}{' '}
                <button className="underline" onClick={onRetry} type="button">{t('builder.retry')}</button>
              </Notice>
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-hidden bg-[color:var(--overlay-weak)]" ref={area}>
            <div className="mx-auto h-full" style={{ height: `${100 / scale}%`, width: frameWidth, zoom: scale }}>
              <Puck.Preview />
            </div>
          </div>
          {panels ? null : (
            <div className="flex items-center gap-2 border-t border-[color:var(--sep)] p-3">
              <button className="admin-button admin-button-primary" onClick={() => setSheet('blocks')} type="button">
                {t('builder.addBlock')}
              </button>
              <button className="admin-button admin-button-secondary" onClick={() => setSheet('settings')} type="button">
                {selectedName ? t('builder.editBlock', { block: selectedName }) : t('builder.style.title')}
              </button>
            </div>
          )}
        </div>
        {panels ? (
          <aside aria-label={selectedName ?? t('builder.style.title')}
            className="w-72 shrink-0 overflow-y-auto border-l border-[color:var(--sep)] bg-[color:var(--panel)]">
            {settings}
          </aside>
        ) : null}
      </div>
      {panels ? null : (
        <Sheet onClose={() => setSheet(null)} open={sheet !== null} side="bottom" size="md"
          title={sheet === 'blocks' ? t('builder.addBlock') : selectedName ?? t('builder.style.title')}>
          <div className="max-h-[70dvh] overflow-y-auto rounded-t-xl bg-[color:var(--panel)]">
            {sheet === 'blocks' ? <div className="p-4"><BlockList narrow onAdd={add} /></div> : null}
            {sheet === 'settings' ? settings : null}
          </div>
        </Sheet>
      )}
    </HelpRailLayout>
  )
}
