import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_STOCK_INDUSTRIES,
  newsletterDesignSlots,
  type NewsletterDesign,
  type NewsletterDesignCategory,
  type UiLanguage,
} from '@nessie/schemas'
import type { DesignChoice, DesignPictures } from '@nessie/newsletter-designs'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import { objectSchema, observationLease, pageTool, refSchema, refuse } from './page-tool-kit'

/** The widths an open design can be previewed at; a phone screen offers none to choose between. */
export const DESIGN_PREVIEW_WIDTHS = ['desktop', 'phone'] as const
export type DesignPreviewWidth = (typeof DESIGN_PREVIEW_WIDTHS)[number]

/** The most designs one inspection lists: a search or a kind narrows the rest. */
const LISTED = 24
const PICTURES = ['each', 'own', ...NEWSLETTER_STOCK_INDUSTRIES] as const

/** What the store shows now, read from the same state its controls set. */
export type DesignStoreAgentView = {
  /** Null while the designs load. */
  designs: readonly NewsletterDesign[] | null
  failed: boolean
  kind: 'all' | NewsletterDesignCategory
  language: UiLanguage
  open: { choice: DesignChoice; id: string } | null
  ownOffered: boolean
  pictures: DesignPictures
  search: string
  /** The designs the grid draws for the kind and search, in its order. */
  shown: readonly NewsletterDesign[]
  width: DesignPreviewWidth
  widths: readonly DesignPreviewWidth[]
}

export type DesignStoreAgentOwner = {
  available: () => boolean
  view: () => DesignStoreAgentView
  filter: (change: { kind?: 'all' | NewsletterDesignCategory; search?: string }) => void | Promise<void>
  pictures: (next: DesignPictures) => void | Promise<void>
  open: (id: string) => void | Promise<void>
  choose: (choice: DesignChoice) => void | Promise<void>
  width: (next: DesignPreviewWidth) => void | Promise<void>
  back: () => void | Promise<void>
  use: () => void | Promise<void>
}

const schemas = {
  inspect: objectSchema({}),
  filter: { ...objectSchema({ observation: refSchema, kind: { enum: ['all', ...NEWSLETTER_DESIGN_CATEGORIES] },
    search: { type: 'string', maxLength: 120 } }, ['observation']), minProperties: 2 },
  pictures: objectSchema({ observation: refSchema, pictures: { enum: [...PICTURES] } }, ['observation', 'pictures']),
  open: objectSchema({ observation: refSchema, design: refSchema }, ['observation', 'design']),
  choose: { ...objectSchema({ observation: refSchema, palette: refSchema,
    fonts: { type: 'integer', minimum: 0, maximum: 63 } }, ['observation']), minProperties: 2 },
  width: objectSchema({ observation: refSchema, width: { enum: [...DESIGN_PREVIEW_WIDTHS] } }, ['observation', 'width']),
  back: objectSchema({ observation: refSchema }, ['observation']),
  use: objectSchema({ observation: refSchema }, ['observation']),
}

const words = (design: NewsletterDesign, language: UiLanguage) => design.copy[language] ?? design.copy['en-GB']

/**
 * The design store's page tools (docs/standards/newsletter.md → "Designs"),
 * over the same state its kind filter, search box, pictures picker, cards,
 * colour dots, font pairs, width tabs and Use this design set. Designs are
 * Nessie's own catalogue; references are opaque and last one observation.
 */
export const createDesignStoreSiteAgentCapabilities = (
  owner: DesignStoreAgentOwner,
): SiteAgentCapabilityDefinition[] => {
  const version = () => {
    const view = owner.view()
    return JSON.stringify([view.designs?.length ?? null, view.failed, view.shown.map((design) => design.id), view.kind,
      view.search, view.pictures, view.ownOffered, view.open, view.width, view.widths, view.language])
  }
  const lease = observationLease<Map<string, string>>('newsletter_designs', version)
  const ready = () => {
    if (!owner.available()) refuse('newsletter_designs_unavailable')
  }
  const loaded = () => {
    const view = owner.view()
    if (!view.designs) refuse(view.failed ? 'newsletter_designs_failed' : 'newsletter_designs_loading')
    return view
  }
  const opened = () => {
    const view = loaded()
    const design = view.open ? view.designs!.find((entry) => entry.id === view.open!.id) : null
    if (!view.open || !design) refuse('newsletter_designs_open_a_design_first')
    return { design: design!, open: view.open!, view }
  }
  const grid = () => {
    const view = loaded()
    if (view.open) refuse('newsletter_designs_back_to_all_first')
    return view
  }
  const done = async (change: () => void | Promise<void>, status: string) => {
    lease.clear()
    await change()
    return { status }
  }
  const tool = (name: keyof typeof schemas, description: string, write: boolean,
    execute: (input: Record<string, unknown>) => unknown) => pageTool({
    description, execute, inspect: name === 'inspect', lease, name, prefix: 'newsletter_designs', ready,
    schema: schemas[name], write,
  })
  return [
    tool('inspect', 'Inspect the newsletter design store: the open step, kind, search, whose pictures, and the '
      + 'designs it shows, each with its kind and one-line summary (bounded; narrow with a kind or search), or the '
      + 'open design\'s colour schemes, font pairs, the places its pictures fill and preview widths. References '
      + 'expire when the store changes.', false, () => {
      const view = owner.view()
      const offered = PICTURES.filter((value) => value !== 'own' || view.ownOffered)
      const common = { kind: view.kind, kinds: ['all', ...NEWSLETTER_DESIGN_CATEGORIES], search: view.search,
        pictures: view.pictures, picturesOffered: offered }
      if (!view.designs) {
        return { observation: lease.issue(new Map()), step: view.failed ? 'failed' : 'loading', ...common }
      }
      const refs = new Map<string, string>()
      const card = (design: NewsletterDesign) => {
        const ref = crypto.randomUUID()
        refs.set(ref, design.id)
        const copy = words(design, view.language)
        return { ref, id: design.id, name: copy.name.slice(0, 120), summary: copy.summary.slice(0, 300),
          kind: design.category }
      }
      const open = view.open ? view.designs.find((design) => design.id === view.open!.id) : null
      if (view.open && open) {
        const { choice } = view.open
        return { ...common, step: 'design', design: { ...card(open),
          colourSchemes: open.palettes.map((palette) => ({ id: palette.id, selected: palette.id === choice.palette })),
          fontPairs: open.fonts.map((pair, index) => ({ index, heading: pair.heading, body: pair.body,
            selected: index === choice.fonts })),
          // The places its pictures fill, in reading order: what "whose pictures" and the team's own pictures fill.
          picturePlaces: newsletterDesignSlots(open),
          width: view.widths.length ? view.width : 'phone', widths: view.widths }, observation: lease.issue(refs) }
      }
      const designs = view.shown.slice(0, LISTED).map((design) => ({ ...card(design),
        colourSchemes: design.palettes.map((palette) => palette.id) }))
      return { ...common, step: 'designs', designs, total: view.shown.length,
        truncated: view.shown.length > designs.length, observation: lease.issue(refs) }
    }),
    tool('filter', 'Show only one kind of design and/or the designs a search finds, as the kind filter and search '
      + 'box do. The search reads every language and allows typing slips; an empty search shows all.', false, (input) => {
      grid()
      return done(() => owner.filter({
        ...(input.kind !== undefined ? { kind: input.kind as 'all' | NewsletterDesignCategory } : {}),
        ...(typeof input.search === 'string' ? { search: input.search } : {}),
      }), 'filtered')
    }),
    tool('pictures', 'Choose whose pictures fill the designs: each design\'s own, the team\'s own (when offered) or a '
      + 'trade. Naming a trade keeps it as the team\'s trade, as the store\'s own picker does.', true, (input) => {
      const view = loaded()
      if (input.pictures === 'own' && !view.ownOffered) refuse('newsletter_designs_own_pictures_unavailable')
      return done(() => owner.pictures(input.pictures as DesignPictures), 'pictures_chosen')
    }),
    tool('open', 'Open one observed design large, as pressing its card does.', false, (input) => {
      grid()
      const id = lease.check(input).get(String(input.design))
      if (!id || !owner.view().shown.some((design) => design.id === id)) refuse('newsletter_designs_design_not_observed')
      return done(() => owner.open(id!), 'opened')
    }),
    tool('choose', 'Choose the open design\'s colour scheme (by id) and/or font pair (by index), as its colour dots '
      + 'and font pairs do.', false, (input) => {
      const { design, open } = opened()
      const palette = typeof input.palette === 'string' ? input.palette : open.choice.palette
      const fonts = typeof input.fonts === 'number' ? input.fonts : open.choice.fonts
      if (!design.palettes.some((entry) => entry.id === palette)) refuse('newsletter_designs_unknown_colour_scheme')
      if (fonts >= design.fonts.length) refuse('newsletter_designs_unknown_font_pair')
      return done(() => owner.choose({ ...open.choice, fonts, palette }), 'chosen')
    }),
    tool('width', 'Preview the open design at desktop or phone width, where the screen offers both.', false, (input) => {
      const { view } = opened()
      if (!view.widths.includes(input.width as DesignPreviewWidth)) refuse('newsletter_designs_width_unavailable')
      return done(() => owner.width(input.width as DesignPreviewWidth), 'width_changed')
    }),
    tool('back', 'Go back from the open design to all designs.', false, () => {
      opened()
      return done(() => owner.back(), 'back')
    }),
    tool('use', 'Start from the open design with its chosen colour scheme, font pair and pictures, as Use this '
      + 'design does. The dialog it belongs to continues as after the click; nothing is sent.', true, () => {
      opened()
      return done(() => owner.use(), 'used')
    }),
  ]
}
