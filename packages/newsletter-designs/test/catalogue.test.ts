import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { NEWSLETTER_EMPTY_BRAND, NewsletterEmailDocumentSchema } from '@nessie/schemas'

import {
  NEWSLETTER_DESIGN_IDS,
  designChoiceFor,
  designEmail,
  loadNewsletterDesign,
  loadNewsletterDesignListings,
  loadNewsletterDesigns,
  newsletterDesignMatches,
} from '../src/index.js'

/**
 * The catalogue's own index (docs/standards/newsletter.md → "Designs"): the
 * loaders name every file under catalogue/ by its id, a listing needs no
 * blocks, a request names only what a design has, and the search a person and
 * an agent both use finds a design in any language, misspelled.
 */
const here = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(resolve(here, '../src/catalogue')).filter((name) => name.endsWith('.ts'))
  .map((name) => name.slice(0, -3)).sort()

test('every design file has a loader under its own id, and each loads as that id', async () => {
  assert.deepEqual([...NEWSLETTER_DESIGN_IDS].sort(), files)
  assert.equal(NEWSLETTER_DESIGN_IDS[0], 'full-edition')
  const designs = await loadNewsletterDesigns()
  assert.deepEqual(designs.map((design) => design.id), [...NEWSLETTER_DESIGN_IDS])
  assert.equal(await loadNewsletterDesign('no-such-design'), null)
  assert.equal(await loadNewsletterDesign('constructor'), null)
  assert.equal((await loadNewsletterDesign('event-invite'))?.id, 'event-invite')
})

test('a listing carries names, schemes, fonts and places in every language, and no blocks', async () => {
  const listings = await loadNewsletterDesignListings()
  const invite = listings.find((entry) => entry.id === 'event-invite')
  assert.ok(invite)
  assert.equal(invite.copy.cs.name.length > 0, true)
  assert.ok(invite.palettes.some((palette) => palette.id === 'emerald'))
  assert.ok(invite.slots.length > 0)
  assert.equal('build' in invite, false)
})

const find = async (query: string): Promise<string[]> =>
  (await loadNewsletterDesignListings()).filter((entry) => newsletterDesignMatches(entry, query))
    .map((entry) => entry.id)

test('a search finds a design by its words in any language, accents and typing slips aside', async () => {
  const queries = ['invitation', 'Pozvánka', 'pozvanka', 'Einladung', 'invitaton', 'invittion', 'INVITATION']
  for (const query of queries) {
    assert.ok((await find(query)).includes('event-invite'), `"${query}" missed the invitation`)
  }
  assert.ok((await find('recipe')).includes('recipe-card'))
  assert.ok((await find('recpie')).includes('recipe-card'))
  assert.equal((await find('')).length, NEWSLETTER_DESIGN_IDS.length)
  assert.deepEqual(await find('zzqx'), [])
  assert.ok((await find('menu')).length < NEWSLETTER_DESIGN_IDS.length, '"menu" did not narrow the designs')
  // A slip is forgiven, a different word is not: an invitation is no recipe, a menu no appeal.
  assert.deepEqual(await find('pozvanka'), ['event-invite'])
  assert.equal((await find('menu')).includes('charity-appeal'), false)
})

test('a request names a scheme, a font pair and whose pictures the design has, or says why not', async () => {
  const design = await loadNewsletterDesign('event-invite')
  assert.ok(design)
  const brand = { ...NEWSLETTER_EMPTY_BRAND, industry: 'food' as const }
  const plain = designChoiceFor(design, {}, brand)
  assert.deepEqual(plain, { choice: { fonts: 0, palette: 'navy-gold', pictures: 'food' }, ok: true })
  const green = designChoiceFor(design, { fonts: 2, palette: 'emerald', pictures: 'construction' }, brand)
  assert.ok(green.ok)
  const email = designEmail(design, green.choice, brand, 'de')
  NewsletterEmailDocumentSchema.parse(email.document)
  assert.equal(email.document.root.props.accentColor, '#0f5c45')
  assert.ok(JSON.stringify(email.document).includes('"construction/'))
  assert.equal(email.subject, design.copy.de.subject)
  for (const [request, says] of [
    [{ palette: 'green' }, 'emerald'],
    [{ fonts: 99 }, 'font pairs 0 to'],
    [{ pictures: 'own' as const }, 'no pictures of its own'],
  ] as const) {
    const refused = designChoiceFor(design, request, brand)
    assert.ok(!refused.ok && refused.reason.includes(says), JSON.stringify(refused))
  }
})
