import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWSLETTER_EMPTY_BRAND, NewsletterBrandSchema } from '@nessie/schemas'

import { storedNewsletterBrand } from '../src/newsletter-brand.js'

const PICTURE = '11111111-1111-4111-8111-111111111111'

// A team's brand as it was stored (docs/standards/newsletter.md → "Designs"):
// read part by part, so a value written before a part existed, or a part
// that no longer fits the contract, reads as nothing chosen rather than
// failing the settings page. Whether a picture is still in the folder is the
// database's question (api/test/newsletter-settings-db.test.ts).

test('a team that has chosen nothing reads as the empty brand', () => {
  for (const stored of [{}, null, undefined, [], 'brand', 7]) {
    assert.deepEqual(storedNewsletterBrand(stored as never), NEWSLETTER_EMPTY_BRAND, JSON.stringify(stored))
  }
})

test('a part stored is read, a part missing is filled in, and a part that no longer fits is left out', () => {
  assert.deepEqual(storedNewsletterBrand({ industry: 'food' }), { ...NEWSLETTER_EMPTY_BRAND, industry: 'food' })
  assert.deepEqual(storedNewsletterBrand({
    industry: 'space',
    ownPictures: { 'hero-1': PICTURE, 'hero-9': PICTURE, 'item-1': 'not-a-page', 'story-2': PICTURE },
    socialLinks: [
      { network: 'instagram', url: ' https://instagram.com/acme ' },
      { network: 'instagram', url: '' },
      { network: 'myspace', url: 'https://myspace.com/acme' },
      { network: 'x', url: 'javascript:alert(1)' },
      'https://x.com/acme',
    ],
  }), {
    industry: null,
    ownPictures: { 'hero-1': PICTURE, 'story-2': PICTURE },
    socialLinks: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
  })
  // What is read is always a brand the contract accepts, at most as many links as a Social block shows.
  const many = storedNewsletterBrand({ socialLinks: Array.from({ length: 20 }, (_, index) => ({ network: 'website', url: `https://a.test/${index}` })) })
  assert.equal(many.socialLinks.length, 12)
  assert.ok(NewsletterBrandSchema.safeParse(many).success)
})
