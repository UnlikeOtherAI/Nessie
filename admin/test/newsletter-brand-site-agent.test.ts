import assert from 'node:assert/strict'
import test from 'node:test'
import type { NewsletterBrand, NewsletterSocialLink, NewsletterStockSlot } from '@nessie/schemas'

import { createBrandSiteAgentCapabilities } from '../src/components/features/comms/newsletter/designs/brand-site-agent'
import { socialPageWrites, type PageRow } from '../src/components/features/comms/newsletter/designs/social-page-writes'

test('social page edits run in order against the last accepted list, including repeated networks', async () => {
  const page = (id: number, name: string): PageRow => ({ id, link: { network: 'website', url: 'https://example.test/' + name } })
  const first = page(0, 'first')
  const second = page(1, 'second')
  const changed = page(0, 'changed')
  const added = page(2, 'added')
  const save = socialPageWrites([first, second])
  const writes: NewsletterSocialLink[][] = []
  const delayed = Promise.withResolvers<boolean>()
  const edit = save({ set: changed }, links => { writes.push(links); return delayed.promise })
  const refuse = save({ set: page(1, 'refused') }, async links => { writes.push(links); return false })
  const insert = save({ set: added }, async links => { writes.push(links); return true })
  await Promise.resolve()
  assert.deepEqual(writes, [[changed.link, second.link]])
  delayed.resolve(true)
  assert.deepEqual(await Promise.all([edit, refuse, insert]), [true, false, true])
  assert.deepEqual(writes.at(-1), [changed.link, second.link, added.link])
  assert.equal(await save({ remove: 1 }, async links => { writes.push(links); return true }), true)
  assert.deepEqual(writes.at(-1), [changed.link, added.link])
  assert.equal(await save({ replace: [first] }, async links => { writes.push(links); return true }), true)
  assert.deepEqual(writes.at(-1), [first.link])
})

type Inventory = Record<string, unknown> & { observation: string
  places: Array<{ place: string; own: boolean }>; pages: Array<{ url: string; finished: boolean }> }

const PRIVATE_PICTURE = '78000000-0000-4000-8000-0000000000a1'
const setup = () => {
  const state = {
    brand: { industry: 'food', ownPictures: { 'hero-1': PRIVATE_PICTURE }, socialLinks: [
      { network: 'instagram', url: 'https://instagram.example/PRIVATE_PAGE' },
    ] } as NewsletterBrand,
    pages: [] as NewsletterSocialLink[], picking: null as NewsletterStockSlot | null, folder: true,
    available: true, editing: false, refuse: false, writes: [] as unknown[],
  }
  state.pages = [...state.brand.socialLinks]
  const save = async (patch: Partial<NewsletterBrand>) => {
    if (state.refuse) return false
    state.writes.push(patch)
    state.brand = { ...state.brand, ...patch }
    return true
  }
  const definitions = createBrandSiteAgentCapabilities({
    available: () => state.available,
    view: () => ({ brand: state.brand, editing: state.editing, pages: state.pages, picking: state.picking,
      picturesFolder: state.folder }),
    trade: (industry) => save({ industry }),
    pages: (links) => { state.pages = links; return save({ socialLinks: links }) },
    clear: (slot) => save({ ownPictures: Object.fromEntries(Object.entries(state.brand.ownPictures)
      .filter(([key]) => key !== slot)) }),
    pick: (slot) => { state.picking = slot },
  })
  const invoke = async (name: string, input: Record<string, unknown> = {}) =>
    await definitions.find((definition) => definition.name === `newsletter_brand_${name}`)!
      .execute(input, { signal: new AbortController().signal }) as Record<string, unknown>
  const observe = async () => await invoke('inspect') as unknown as Inventory
  return { definitions, invoke, observe, state }
}

test('brand metadata carries no team data and fits the capability index; inspect hides picture ids', async () => {
  const fixture = setup()
  const metadata = JSON.stringify(fixture.definitions.map(({ name, description, inputSchema }) =>
    ({ name, description, inputSchema })))
  for (const value of ['PRIVATE_PAGE', PRIVATE_PICTURE]) assert.equal(metadata.includes(value), false)
  for (const definition of fixture.definitions) {
    assert.ok(new TextEncoder().encode(JSON.stringify(definition.inputSchema)).length < 8_000, definition.name)
    assert.ok(definition.description.length <= 500, definition.name)
  }
  const inventory = await fixture.observe()
  assert.equal(inventory.trade, 'food')
  assert.equal(JSON.stringify(inventory).includes(PRIVATE_PICTURE), false)
  assert.deepEqual(inventory.places.find((entry) => entry.place === 'hero-1'), { place: 'hero-1', own: true })
  assert.equal(inventory.places.find((entry) => entry.place === 'hero-2')?.own, false)
})

test('trade and pages write through the owner; bad addresses, stale and repeated observations are refused', async () => {
  const fixture = setup()
  let inventory = await fixture.observe()
  assert.deepEqual(await fixture.invoke('trade', { observation: inventory.observation, trade: 'events' }),
    { status: 'saved' })
  assert.equal(fixture.state.brand.industry, 'events')
  assert.equal((await fixture.invoke('trade', { observation: inventory.observation, trade: null })).reason,
    'newsletter_brand_observation_expired')
  inventory = await fixture.observe()
  assert.equal((await fixture.invoke('trade', { observation: inventory.observation, trade: 'bakery' })).reason,
    'newsletter_brand_invalid_arguments')
  assert.equal((await fixture.invoke('pages', { observation: inventory.observation,
    pages: [{ network: 'website', url: 'javascript:alert(1)' }] })).reason, 'newsletter_brand_invalid_address')
  const pages = [{ network: 'website', url: ' https://example.invalid/home ' }, { network: 'email', url: 'mailto:a@b.c' }]
  assert.deepEqual(await fixture.invoke('pages', { observation: inventory.observation, pages }), { status: 'saved' })
  assert.deepEqual(fixture.state.brand.socialLinks, [{ network: 'website', url: 'https://example.invalid/home' },
    { network: 'email', url: 'mailto:a@b.c' }])
  inventory = await fixture.observe()
  assert.equal((await fixture.invoke('pages', { observation: inventory.observation,
    pages: Array.from({ length: 13 }, () => ({ network: 'website', url: 'https://example.invalid' })) })).reason,
  'newsletter_brand_invalid_arguments')
  fixture.state.refuse = true
  assert.equal((await fixture.invoke('trade', { observation: inventory.observation, trade: null })).reason,
    'newsletter_brand_not_saved')
})

test('pictures: clear only a place that has one, open the picker, and wait behind it', async () => {
  const fixture = setup()
  let inventory = await fixture.observe()
  assert.equal((await fixture.invoke('clear_picture', { observation: inventory.observation, place: 'hero-2' })).reason,
    'newsletter_brand_place_has_no_picture')
  assert.deepEqual(await fixture.invoke('clear_picture', { observation: inventory.observation, place: 'hero-1' }),
    { status: 'saved' })
  assert.deepEqual(fixture.state.brand.ownPictures, {})
  inventory = await fixture.observe()
  assert.deepEqual(await fixture.invoke('open_picker', { observation: inventory.observation, place: 'item-2' }),
    { status: 'picker_open' })
  inventory = await fixture.observe()
  assert.equal(inventory.pickerOpenFor, 'item-2')
  assert.equal((await fixture.invoke('trade', { observation: inventory.observation, trade: null })).reason,
    'newsletter_brand_picker_open')
  fixture.state.picking = null
  fixture.state.folder = false
  inventory = await fixture.observe()
  assert.equal((await fixture.invoke('open_picker', { observation: inventory.observation, place: 'item-2' })).reason,
    'newsletter_brand_no_pictures_folder')
})

test('an unfinished typed field and a retired owner refuse every tool', async () => {
  const fixture = setup()
  fixture.state.editing = true
  assert.equal((await fixture.invoke('inspect')).reason, 'newsletter_brand_edit_in_progress')
  fixture.state.editing = false
  fixture.state.available = false
  assert.equal((await fixture.invoke('inspect')).reason, 'newsletter_brand_unavailable')
  assert.deepEqual(fixture.state.writes, [])
})
