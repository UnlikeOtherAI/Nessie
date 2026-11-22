import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_DESIGN_LIMITS,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  NewsletterEmailDocumentSchema,
  auditNewsletterContrast,
  instantiateNewsletterDesign,
  newsletterDesignSlots,
  newsletterStockId,
  newsletterStockPath,
  validateNewsletterDesign,
  type NewsletterDesign,
} from '@nessie/schemas'

import { hostedFontSlug } from '../src/components/features/comms/newsletter/designs/hosted-fonts'
import { NEWSLETTER_HOSTED_FONT_FAMILIES } from '../src/components/features/comms/newsletter/designs/hosted-font-families'

/**
 * Every design Nessie ships (docs/standards/newsletter.md → "Designs") is
 * held to the contract's own rules here: a design that would draw unreadable
 * words in one of its colour schemes, name a font the admin does not serve or
 * a stock picture that is not on disk fails before a person can pick it.
 */
const here = dirname(fileURLToPath(import.meta.url))
const CATALOGUE = resolve(here, '../src/components/features/comms/newsletter/designs/catalogue')
const PUBLIC = resolve(here, '../public')

const files = readdirSync(CATALOGUE).filter((name) => name.endsWith('.ts')).sort()
const designs: NewsletterDesign[] = await Promise.all(files.map(async (name) =>
  (await import(pathToFileURL(resolve(CATALOGUE, name)).href) as { default: NewsletterDesign }).default))

test('the catalogue holds at least fifty designs besides the one that shows every block, each under its file name', () => {
  assert.ok(designs.length >= 51, `${designs.length} designs`)
  assert.deepEqual(designs.map((design) => `${design.id}.ts`), files)
  assert.ok(designs.some((design) => design.id === 'full-edition'))
  for (const category of NEWSLETTER_DESIGN_CATEGORIES) {
    assert.ok(designs.some((design) => design.category === category), `no design is a ${category}`)
  }
})

for (const design of designs) {
  test(`${design.id} passes the design rules in every colour scheme and language`, () => {
    assert.deepEqual(validateNewsletterDesign(design), [])
    assert.ok(design.palettes.length >= NEWSLETTER_DESIGN_LIMITS.palettes.min, 'fewer than six colour schemes')
    assert.ok(design.fonts.length >= NEWSLETTER_DESIGN_LIMITS.fonts.min, 'fewer than three font pairs')
  })

  test(`${design.id} names only fonts the admin serves and pictures that are on disk`, () => {
    for (const pair of design.fonts) {
      for (const family of [pair.heading, pair.body]) {
        assert.ok(NEWSLETTER_HOSTED_FONT_FAMILIES.includes(family), `${family} is not hosted; run update-newsletter-design-fonts`)
        assert.ok(existsSync(resolve(PUBLIC, 'newsletter-fonts', `${hostedFontSlug(family)}.css`)), `${family} has no stylesheet`)
      }
    }
    for (const slot of newsletterDesignSlots(design)) {
      assert.ok(NEWSLETTER_STOCK_SLOT_IDS.includes(slot), `${slot} is not a stock place`)
    }
  })

  test(`${design.id} becomes a valid email with another trade's pictures and the team's pages`, () => {
    const email = instantiateNewsletterDesign(design, {
      fonts: design.fonts.length - 1,
      industry: 'construction',
      language: 'cs',
      palette: design.palettes.at(-1)?.id,
      social: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
    })
    assert.ok(email.subject.trim(), 'no subject')
    const parsed = NewsletterEmailDocumentSchema.parse(email.document)
    assert.deepEqual(auditNewsletterContrast(parsed), [])
    const text = JSON.stringify(parsed)
    for (const industry of NEWSLETTER_STOCK_INDUSTRIES) {
      if (industry !== 'construction') assert.ok(!text.includes(`"${industry}/`), `a ${industry} picture stayed`)
    }
  })
}

test('every stock picture a design can ask for is on disk, large and small', () => {
  for (const industry of NEWSLETTER_STOCK_INDUSTRIES) {
    for (const slot of NEWSLETTER_STOCK_SLOT_IDS) {
      const stockId = newsletterStockId(industry, slot)
      assert.ok(existsSync(resolve(PUBLIC, `.${newsletterStockPath(stockId)}`)), `${stockId} is missing`)
      assert.ok(existsSync(resolve(PUBLIC, `.${newsletterStockPath(stockId, true)}`)), `${stockId} has no small copy`)
    }
  }
})
