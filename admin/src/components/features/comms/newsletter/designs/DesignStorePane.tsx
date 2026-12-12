import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_STOCK_INDUSTRIES,
  UiLanguageSchema,
  type NewsletterBrand,
  type NewsletterDesign,
  type NewsletterDesignCategory,
  type NewsletterDesignEmail,
  type UiLanguage,
} from '@nessie/schemas'
import {
  designEmail,
  firstDesignChoice,
  hasOwnPictures,
  newsletterDesignListing,
  newsletterDesignMatches,
  type DesignChoice,
  type DesignPictures,
} from '@nessie/newsletter-designs'

import { useViewport } from '../../../../../hooks/useViewport'
import { Input, Select } from '../../../../shared/FormControls'
import {
  createDesignStoreSiteAgentCapabilities, DESIGN_PREVIEW_WIDTHS, type DesignPreviewWidth, type DesignStoreAgentView,
} from './design-store-site-agent'
import { DesignPreview } from './DesignPreview'
import { DESIGN_THUMBNAIL, DesignThumbnail } from './DesignThumbnail'
import { IndustryStrip } from './IndustryStrip'
import { useNewsletterDesigns } from './registry'
import { useElementWidth } from './useElementWidth'
import { usePageTools } from './usePageTools'

/** A design as a person leaves the store with it: the email it becomes, and what they chose of it. */
export type ChosenDesign = {
  choice: DesignChoice
  design: NewsletterDesign
  email: NewsletterDesignEmail
  name: string
}

/** A card's own padding and border around its picture, and the room between two cards. */
const CARD_FRAME = 18
const CARD_GAP = 12
/** Narrower than this the store shows two designs across, each as wide as half the room. */
const TWO_ACROSS_BELOW = 560

/** A design's words in the reader's language. */
const copyOf = (design: NewsletterDesign, language: UiLanguage) => design.copy[language]

/**
 * The design store (docs/standards/newsletter.md → "Designs"): every design
 * Nessie has, drawn as itself with the pictures of the industry a person
 * names — or the team's own — so nobody has to imagine their newsletter
 * through somebody else's trade. A card opens the design large, where its
 * colour schemes and font pairs are tried before it is used. It is a step of
 * the dialog that asks what to start from, never a dialog of its own.
 */
export const DesignStorePane = ({ brand, initial, onPictures, onSettings, onUse, pictureUrl }: {
  brand: NewsletterBrand
  /** The design chosen before, to open on it again. */
  initial?: { choice: DesignChoice; id: string } | null
  /** Somebody named an industry: the team's designs are shown with it from now on. */
  onPictures: (pictures: DesignPictures) => void
  /** Opens where the team's own pictures and pages are kept; absent where the reader cannot go there. */
  onSettings?: () => void
  onUse: (chosen: ChosenDesign) => void
  pictureUrl?: (pictureId: string) => string | null
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const parsed = UiLanguageSchema.safeParse(i18n.language)
  const language: UiLanguage = parsed.success ? parsed.data : 'en-GB'
  const viewport = useViewport()
  const [grid, gridWidth] = useElementWidth<HTMLDivElement>()
  const { designs, failed, retry } = useNewsletterDesigns()
  const [pictures, setPictures] = useState<DesignPictures>(initial?.choice.pictures ?? brand.industry ?? 'each')
  const [category, setCategory] = useState<'all' | NewsletterDesignCategory>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<{ choice: DesignChoice; id: string } | null>(initial ?? null)
  const [width, setWidth] = useState<DesignPreviewWidth>('desktop')
  const root = useRef<HTMLDivElement>(null)

  const choosePictures = (next: DesignPictures) => {
    setPictures(next)
    setOpen((current) => (current ? { ...current, choice: { ...current.choice, pictures: next } } : current))
    onPictures(next)
  }

  const picker = (
    <label className="flex items-center gap-2 text-xs text-[color:var(--tx2)]">
      <span className="shrink-0">{t('designs.pictures')}</span>
      <Select aria-label={t('designs.pictures')} onChange={(event) => choosePictures(event.target.value as DesignPictures)}
        value={pictures}>
        <option value="each">{t('designs.picturesEach')}</option>
        {hasOwnPictures(brand) ? <option value="own">{t('designs.picturesOwn')}</option> : null}
        {NEWSLETTER_STOCK_INDUSTRIES.map((industry) => (
          <option key={industry} value={industry}>{t(`designs.industries.${industry}`)}</option>
        ))}
      </Select>
    </label>
  )

  // Each card's email, made once for the pictures and language on screen.
  const emails = useMemo(() => new Map((designs ?? []).map((design) =>
    [design.id, designEmail(design, firstDesignChoice(design, pictures), brand, language)])),
  [brand, designs, language, pictures])

  // What a search reads of each design: its words in every language, so a person finds it in their own.
  const listings = useMemo(() => new Map((designs ?? []).map((design) => [design.id, newsletterDesignListing(design)])),
    [designs])
  const shown = useMemo(() => (designs ?? []).filter((design) => {
    if (category !== 'all' && design.category !== category) return false
    const listing = listings.get(design.id)
    return !listing || newsletterDesignMatches(listing, query)
  }), [category, designs, listings, query])

  const opened = open && designs ? designs.find((design) => design.id === open.id) ?? null : null
  const openDesign = (design: NewsletterDesign) => {
    setWidth('desktop')
    setOpen({ choice: firstDesignChoice(design, pictures), id: design.id })
  }
  // Use this design: the open design's email for the choice on screen, the same for the button and its page tool.
  const startFromOpened = () => {
    if (!open || !opened) return
    const email = designEmail(opened, open.choice, brand, language)
    onUse({ choice: open.choice, design: opened, email, name: copyOf(opened, language).name })
  }

  // Page tools (docs/standards/newsletter-agent-parity.md → "Current-page Site agent")
  // drive the same state the controls set.
  const view: DesignStoreAgentView = { designs, failed, kind: category, language, open: opened ? open : null,
    ownOffered: hasOwnPictures(brand), pictures, search: query, shown, width,
    widths: viewport.atLeast.md ? DESIGN_PREVIEW_WIDTHS : [] }
  usePageTools(root, { choosePictures, openDesign, startFromOpened, view }, (read, fence) =>
    createDesignStoreSiteAgentCapabilities({
      available: fence.available,
      view: () => read().view,
      filter: ({ kind, search }) => fence.commit(() => {
        if (kind !== undefined) setCategory(kind)
        if (search !== undefined) setQuery(search)
      }),
      pictures: (next) => fence.commit(() => read().choosePictures(next)),
      open: (id) => fence.commit(() => {
        const design = read().view.shown.find((entry) => entry.id === id)
        if (design) read().openDesign(design)
      }),
      choose: (choice) => fence.commit(() => setOpen((current) => (current ? { ...current, choice } : current))),
      width: (next) => fence.commit(() => setWidth(next)),
      back: () => fence.commit(() => setOpen(null)),
      // As the button does, without waiting for a paint: using a design closes the store, and its tools with it.
      use: () => read().startFromOpened(),
    }))
  // One element holds the page tools whichever step is on screen.
  const frame = (content: React.ReactNode) => <div className="flex min-h-0 flex-1 flex-col" ref={root}>{content}</div>

  if (failed) {
    return frame(
      <p className="px-4 py-6 text-sm text-[color:var(--danger-text)]">
        {t('designs.failed')}{' '}
        <button className="underline" onClick={retry} type="button">{t('actions.retry')}</button>
      </p>,
    )
  }
  if (!designs) return frame(<p className="px-4 py-6 text-sm text-[color:var(--tx3)]">{t('designs.loading')}</p>)

  if (open && opened) {
    return frame(
      <DesignPreview
        choice={open.choice}
        design={opened}
        email={designEmail(opened, open.choice, brand, language)}
        onBack={() => setOpen(null)}
        onChoice={(choice) => setOpen({ choice, id: opened.id })}
        onUse={startFromOpened}
        onWidth={setWidth}
        pictureUrl={pictureUrl}
        pictures={picker}
        width={width}
      />,
    )
  }

  const twoAcross = gridWidth > 0 && gridWidth < TWO_ACROSS_BELOW
  const cardWidth = twoAcross ? Math.floor((gridWidth - CARD_GAP) / 2) - CARD_FRAME : DESIGN_THUMBNAIL.width
  return frame(
    <>
      <IndustryStrip brand={brand} onChange={choosePictures} value={pictures} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[color:var(--sep)] px-1 py-3 sm:gap-x-4 sm:px-4">
        <label className="flex items-center gap-2 text-xs text-[color:var(--tx2)]">
          {viewport.atLeast.sm ? <span className="shrink-0">{t('designs.kind')}</span> : null}
          <Select aria-label={t('designs.kind')}
            onChange={(event) => setCategory(event.target.value as 'all' | NewsletterDesignCategory)} value={category}>
            <option value="all">{t('designs.kindAll')}</option>
            {NEWSLETTER_DESIGN_CATEGORIES.map((kind) => (
              <option key={kind} value={kind}>{t(`designs.categories.${kind}`)}</option>
            ))}
          </Select>
        </label>
        <div className="min-w-[8rem] flex-1">
          <Input aria-label={t('designs.search')} onChange={(event) => setQuery(event.target.value)}
            placeholder={t('designs.search')} type="search" value={query} />
        </div>
        {onSettings ? (
          <button className="text-xs text-[color:var(--accent-text)] underline" onClick={onSettings} type="button">
            {t('designs.brandLink')}
          </button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-4 sm:px-4">
        <div ref={grid} />
        {shown.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('designs.none')}</p>
          : gridWidth === 0 ? null : (
          <ul className="grid justify-center" style={{
            gap: twoAcross ? CARD_GAP : 16,
            gridTemplateColumns: `repeat(${twoAcross ? 2 : 'auto-fill'}, ${cardWidth + CARD_FRAME}px)`,
          }}>
            {shown.map((design) => {
              const copy = copyOf(design, language)
              const email = emails.get(design.id)
              return (
                <li key={design.id}>
                  <button
                    className="grid w-full gap-2 rounded-md border border-[color:var(--sep)] p-2 text-left transition-colors hover:border-[color:var(--border-strong)] hover:bg-[color:var(--overlay-weak)]"
                    onClick={() => openDesign(design)}
                    type="button"
                  >
                    {email ? (
                      <DesignThumbnail document={email.document} pictureUrl={pictureUrl} width={cardWidth} />
                    ) : null}
                    <span className="truncate text-sm font-medium text-[color:var(--tx)]">{copy.name}</span>
                    <span className="flex items-center gap-1" aria-hidden="true">
                      {design.palettes.slice(0, 8).map((palette) => (
                        <span className="h-3 w-3 rounded-full" key={palette.id}
                          style={{ background: palette.accent, boxShadow: `inset 0 0 0 1px ${palette.line}` }} />
                      ))}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </>,
  )
}
