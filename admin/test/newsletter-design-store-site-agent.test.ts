import assert from 'node:assert/strict'
import test from 'node:test'
import { newsletterDesignSlots, type NewsletterDesign, type NewsletterDesignCategory } from '@nessie/schemas'
import {
  firstDesignChoice, loadNewsletterDesigns, newsletterDesignListing, newsletterDesignMatches,
  type DesignChoice, type DesignPictures,
} from '@nessie/newsletter-designs'

import {
  createDesignStoreSiteAgentCapabilities, type DesignPreviewWidth, type DesignStoreAgentView,
} from '../src/components/features/comms/newsletter/designs/design-store-site-agent'

type Card = { ref: string; id: string; name: string; colourSchemes: string[] }
type Inventory = Record<string, unknown> & { observation: string; step: string; designs?: Card[]; truncated?: boolean
  design?: { colourSchemes: Array<{ id: string; selected: boolean }>; fontPairs: Array<{ index: number }>
    width: string; widths: string[] } }

/** A store the way the pane holds it: the same filter, the same matcher, the same choice shape. */
const setup = async (designs: readonly NewsletterDesign[] | null = null, wide = true) => {
  const catalogue = designs ?? await loadNewsletterDesigns()
  const state = { kind: 'all' as 'all' | NewsletterDesignCategory, search: '', pictures: 'each' as DesignPictures,
    open: null as { choice: DesignChoice; id: string } | null, width: 'desktop' as DesignPreviewWidth,
    available: true, ownOffered: false, used: [] as Array<{ choice: DesignChoice; id: string }>,
    picturesChosen: [] as DesignPictures[] }
  const listings = new Map(catalogue.map((design) => [design.id, newsletterDesignListing(design)]))
  const view = (): DesignStoreAgentView => ({ designs: catalogue, failed: false, kind: state.kind, language: 'en-GB',
    open: state.open, ownOffered: state.ownOffered, pictures: state.pictures, search: state.search,
    shown: catalogue.filter((design) => (state.kind === 'all' || design.category === state.kind)
      && newsletterDesignMatches(listings.get(design.id)!, state.search)),
    width: state.width, widths: wide ? ['desktop', 'phone'] : [] })
  const definitions = createDesignStoreSiteAgentCapabilities({
    available: () => state.available, view,
    filter: ({ kind, search }) => { if (kind) state.kind = kind; if (search !== undefined) state.search = search },
    pictures: (next) => { state.pictures = next; state.picturesChosen.push(next) },
    open: (id) => {
      const design = catalogue.find((entry) => entry.id === id)!
      state.width = 'desktop'
      state.open = { choice: firstDesignChoice(design, state.pictures), id }
    },
    choose: (choice) => { if (state.open) state.open = { ...state.open, choice } },
    width: (next) => { state.width = next },
    back: () => { state.open = null },
    use: () => { if (state.open) state.used.push(state.open) },
  })
  const invoke = async (name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal) =>
    await definitions.find((definition) => definition.name === `newsletter_designs_${name}`)!
      .execute(input, { signal }) as Record<string, unknown>
  const observe = async () => await invoke('inspect') as unknown as Inventory
  return { catalogue, definitions, invoke, observe, state }
}

const search = async (fixture: Awaited<ReturnType<typeof setup>>, words: string) => {
  const inventory = await fixture.observe()
  assert.deepEqual(await fixture.invoke('filter', { observation: inventory.observation, search: words }),
    { status: 'filtered' })
  return (await fixture.observe()).designs!.map((card) => card.id)
}

test('design store metadata is generic and every schema fits the capability index', async () => {
  const fixture = await setup()
  assert.equal(fixture.definitions.length, 8)
  for (const definition of fixture.definitions) {
    assert.ok(new TextEncoder().encode(JSON.stringify(definition.inputSchema)).length < 8_000, definition.name)
    assert.ok(definition.description.length <= 500, definition.name)
  }
  const metadata = JSON.stringify(fixture.definitions.map(({ name, description, inputSchema }) =>
    ({ name, description, inputSchema })))
  for (const design of fixture.catalogue.slice(0, 6)) assert.equal(metadata.includes(design.copy['en-GB'].name), false)
  const writes = fixture.definitions.filter((definition) => !definition.annotations?.readOnlyHint)
    .map(({ name }) => name)
  assert.deepEqual(writes.sort(), ['newsletter_designs_pictures', 'newsletter_designs_use'])
})

test('the grid inventory is bounded, opaque and narrowed by kind', async () => {
  const fixture = await setup()
  const inventory = await fixture.observe()
  assert.equal(inventory.step, 'designs')
  assert.equal(inventory.designs!.length, 24)
  assert.equal(inventory.truncated, true)
  assert.equal(inventory.total, fixture.catalogue.length)
  const first = inventory.designs![0]!
  assert.notEqual(first.ref, first.id)
  // Each card says what the design is for, so a design is chosen by more than its name.
  const listed = first as unknown as { kind: string; summary: string }
  assert.equal(listed.kind, fixture.catalogue[0]!.category)
  assert.equal(listed.summary, fixture.catalogue[0]!.copy['en-GB'].summary.slice(0, 300))
  assert.deepEqual(first.colourSchemes, fixture.catalogue[0]!.palettes.map((palette) => palette.id))
  await fixture.invoke('filter', { observation: inventory.observation, kind: 'event' })
  const events = await fixture.observe()
  assert.ok(events.designs!.length > 0)
  assert.ok(events.designs!.every((card) => fixture.catalogue.find((design) => design.id === card.id)!.category === 'event'))
})

test('a search in another language or with a typing slip finds the invitation through the search state', async () => {
  const fixture = await setup()
  for (const words of ['pozvanka', 'invitaton', 'Einladung']) {
    assert.ok((await search(fixture, words)).includes('event-invite'), words)
    assert.equal(fixture.state.search, words)
  }
  assert.deepEqual(await search(fixture, 'zzzqqq nothing'), [])
  assert.equal((await search(fixture, '')).length, 24)
})

test('open, choose, width, back and use drive the store state; unknown choices and stale refs are refused', async () => {
  const fixture = await setup()
  await search(fixture, 'pozvanka')
  let inventory = await fixture.observe()
  const card = inventory.designs!.find((entry) => entry.id === 'event-invite')!
  const design = fixture.catalogue.find((entry) => entry.id === 'event-invite')!
  assert.equal((await fixture.invoke('choose', { observation: inventory.observation, fonts: 1 })).reason,
    'newsletter_designs_open_a_design_first')
  assert.deepEqual(await fixture.invoke('open', { observation: inventory.observation, design: card.ref }),
    { status: 'opened' })
  assert.equal((await fixture.invoke('open', { observation: inventory.observation, design: card.ref })).reason,
    'newsletter_designs_observation_expired')
  inventory = await fixture.observe()
  assert.equal(inventory.step, 'design')
  const opened = inventory.design as unknown as {
    picturePlaces: string[]; fontPairs: Array<{ heading: string; body: string }>
  }
  assert.deepEqual(opened.picturePlaces, newsletterDesignSlots(design))
  assert.ok(opened.picturePlaces.length > 0)
  assert.deepEqual(opened.fontPairs.map(({ heading, body }) => ({ heading, body })),
    design.fonts.map(({ heading, body }) => ({ heading, body })))
  assert.equal((await fixture.invoke('filter', { observation: inventory.observation, kind: 'event' })).reason,
    'newsletter_designs_back_to_all_first')
  assert.equal((await fixture.invoke('choose', { observation: inventory.observation, palette: 'no-such-scheme' })).reason,
    'newsletter_designs_unknown_colour_scheme')
  assert.equal((await fixture.invoke('choose', { observation: inventory.observation, fonts: design.fonts.length }))
    .reason, 'newsletter_designs_unknown_font_pair')
  assert.equal((await fixture.invoke('choose', { observation: inventory.observation })).reason,
    'newsletter_designs_invalid_arguments')
  const palette = design.palettes[2]!.id
  assert.deepEqual(await fixture.invoke('choose', { observation: inventory.observation, palette, fonts: 1 }),
    { status: 'chosen' })
  inventory = await fixture.observe()
  assert.deepEqual(inventory.design!.colourSchemes.filter((entry) => entry.selected).map((entry) => entry.id),
    [palette])
  assert.deepEqual(await fixture.invoke('width', { observation: inventory.observation, width: 'phone' }),
    { status: 'width_changed' })
  inventory = await fixture.observe()
  assert.equal(inventory.design!.width, 'phone')
  assert.deepEqual(await fixture.invoke('use', { observation: inventory.observation }), { status: 'used' })
  assert.deepEqual(fixture.state.used, [{ choice: { fonts: 1, palette, pictures: 'each' }, id: 'event-invite' }])
  inventory = await fixture.observe()
  await fixture.invoke('back', { observation: inventory.observation })
  assert.equal(fixture.state.open, null)
})

test('pictures refuse own when not offered, narrow phones offer no width, and the owner fences every call', async () => {
  const fixture = await setup(null, false)
  let inventory = await fixture.observe()
  assert.deepEqual((inventory.picturesOffered as string[]).includes('own'), false)
  assert.equal((await fixture.invoke('pictures', { observation: inventory.observation, pictures: 'own' })).reason,
    'newsletter_designs_own_pictures_unavailable')
  assert.deepEqual(await fixture.invoke('pictures', { observation: inventory.observation, pictures: 'food' }),
    { status: 'pictures_chosen' })
  assert.deepEqual(fixture.state.picturesChosen, ['food'])
  inventory = await fixture.observe()
  await fixture.invoke('open', { observation: inventory.observation, design: inventory.designs![0]!.ref })
  inventory = await fixture.observe()
  assert.deepEqual(inventory.design!.widths, [])
  assert.equal((await fixture.invoke('width', { observation: inventory.observation, width: 'desktop' })).reason,
    'newsletter_designs_width_unavailable')
  const controller = new AbortController()
  controller.abort()
  assert.equal((await fixture.invoke('inspect', {}, controller.signal)).reason, 'newsletter_designs_cancelled')
  fixture.state.available = false
  assert.equal((await fixture.invoke('inspect')).reason, 'newsletter_designs_unavailable')
})

test('a store still loading answers its step and refuses to act', async () => {
  const fixture = await setup([])
  const definitions = createDesignStoreSiteAgentCapabilities({
    available: () => true,
    view: () => ({ designs: null, failed: false, kind: 'all', language: 'en-GB', open: null, ownOffered: false,
      pictures: 'each', search: '', shown: [], width: 'desktop', widths: [] }),
    filter: () => undefined, pictures: () => undefined, open: () => undefined, choose: () => undefined,
    width: () => undefined, back: () => undefined, use: () => undefined,
  })
  const signal = new AbortController().signal
  const inspect = await definitions[0]!.execute({}, { signal }) as Inventory
  assert.equal(inspect.step, 'loading')
  const filter = definitions.find((definition) => definition.name === 'newsletter_designs_filter')!
  assert.equal((await filter.execute({ observation: inspect.observation, search: 'x' }, { signal }) as Inventory).reason,
    'newsletter_designs_loading')
  assert.equal(fixture.definitions.length, 8)
})
