import assert from 'node:assert/strict'
import test from 'node:test'

import { UiLanguageSchema, type UiLanguage } from '../identity.js'
import {
  defineNewsletterDesign,
  instantiateNewsletterDesign,
  newsletterDesignSlots,
  validateNewsletterDesign,
  type NewsletterDesign,
  type NewsletterDesignPalette,
} from '../newsletter-design.js'
import { NewsletterEmailDocumentSchema, newsletterBlocks, type NewsletterBlock, type NewsletterBlockType } from '../newsletter-email.js'
import { auditNewsletterContrast } from '../newsletter-email-audit.js'

// The design kit (docs/standards/newsletter.md → "Designs"): one arrangement
// of blocks drawn in any of its palettes, fonts, languages and pictures, and
// every way a design is kept from shipping.

const OWN = '11111111-1111-4111-8111-111111111111'

const words = {
  name: 'Kit check', summary: 'A design to test the kit with.', subject: 'This month', previewText: 'What is new this month.',
  title: 'This month at the shop', intro: 'Three things worth a look.', alt: 'The shop', cta: 'Visit us',
  card: 'Open every day but Monday.', stat: 'orders sent', product: 'A thing for sale',
}
type Words = typeof words

const PALETTES: NewsletterDesignPalette[] = [
  { id: 'ink', page: '#eef1f5', card: '#ffffff', text: '#1f2937', accent: '#1d4ed8', soft: '#f1f5f9', bold: '#0f172a', pop: '#f59e0b', line: '#d5dbe3' },
  { id: 'forest', page: '#eef2ec', card: '#fbfdf9', text: '#1c2a22', accent: '#1f6f43', soft: '#e7efe6', bold: '#14321f', pop: '#e9b44c', line: '#cfd9cc' },
  { id: 'terracotta', page: '#f6efe9', card: '#fffaf5', text: '#2b211c', accent: '#b4441c', soft: '#f6e7da', bold: '#3b241a', pop: '#1f7a8c', line: '#e3d3c5' },
  { id: 'midnight', page: '#0b1220', card: '#111a2e', text: '#e6ebf5', accent: '#7aa2ff', soft: '#18233d', bold: '#060b16', pop: '#f472b6', line: '#2a3a5c' },
  { id: 'blush', page: '#fbeff1', card: '#fffafa', text: '#33202a', accent: '#9d2449', soft: '#fbe4e9', bold: '#4a1d2d', pop: '#2f6f6a', line: '#ecd0d7' },
  { id: 'citrus', page: '#f4f6ec', card: '#ffffff', text: '#20261a', accent: '#3f6212', soft: '#f0f5dd', bold: '#1a2e05', pop: '#facc15', line: '#d4dcc0' },
]

const copy = Object.fromEntries(UiLanguageSchema.options.map((language) => [language, { ...words }])) as
  Record<UiLanguage, Words>

const good = (): NewsletterDesign<Words> => defineNewsletterDesign<Words>({
  id: 'kit-check',
  buttonShape: 'pill',
  category: 'newsletter',
  copy,
  fonts: [{ heading: 'Fraunces', body: 'Inter' }, { heading: 'Space Grotesk', body: 'Work Sans' }, { heading: 'Lora', body: 'Lato' }],
  industries: ['food', 'travel'],
  palettes: PALETTES,
  build: ({ c, picture, social, w }) => [
    { type: 'Section', background: c.bold, blocks: [{ type: 'Heading', text: w.title, level: 'display' }] },
    { type: 'Hero', ...picture('hero-1'), alt: w.alt, heading: w.title, text: w.intro, buttonLabel: w.cta },
    { type: 'Text', text: w.intro },
    { type: 'Picture', ...picture('story-1'), alt: w.alt },
    { type: 'Button', label: w.cta },
    { type: 'Card', background: c.soft, blocks: [{ type: 'Text', text: w.card }] },
    { type: 'Columns', layout: 'quarters', left: [{ type: 'Stat', value: '12', label: w.stat }],
      middle: [{ type: 'Stat', value: '4', label: w.stat }], middleRight: [{ type: 'Stat', value: '9', label: w.stat }],
      right: [{ type: 'Stat', value: '1', label: w.stat }] },
    { type: 'Products', items: [{
      ...picture('item-1'), alt: w.alt, name: w.product, price: '29', was: '', text: '', buttonLabel: w.cta, buttonUrl: '',
    }] },
    { type: 'Social', links: social },
  ],
})

const types = (blocks: readonly NewsletterBlock[]): NewsletterBlockType[] => blocks.map((entry) => entry.type)

test('a sound design ships, and becomes a sound email in every palette', () => {
  const design = good()
  assert.deepEqual(validateNewsletterDesign(design), [])
  for (const palette of PALETTES) {
    let made = 0
    const email = instantiateNewsletterDesign(design, {
      industry: 'travel', language: 'cs', newId: (type) => `${type}-${made += 1}`, palette: palette.id,
    })
    assert.ok(NewsletterEmailDocumentSchema.safeParse(email.document).success, palette.id)
    assert.deepEqual(auditNewsletterContrast(email.document), [], palette.id)
    assert.deepEqual(email.document.root.props, {
      accentColor: palette.accent, backgroundColor: palette.page, buttonShape: 'pill', cardColor: palette.card,
      fontFamily: 'Inter', headingFontFamily: 'Fraunces', textColor: palette.text,
    })
    assert.deepEqual([email.subject, email.previewText], [words.subject, words.previewText])
    assert.deepEqual(types(email.document.content),
      ['Section', 'Hero', 'Text', 'Picture', 'Button', 'Card', 'Columns', 'Products', 'Social'])
    assert.equal(email.document.content[0]?.props.id, 'Section-1')
  }
})

test('a design draws the industry\'s pictures where the team has none of its own, and the team\'s pages', () => {
  const design = good()
  const pictures = (choice: Parameters<typeof instantiateNewsletterDesign>[1]) => newsletterBlocks(
    instantiateNewsletterDesign(design, choice).document,
  ).flatMap((entry) => (entry.type === 'Hero' || entry.type === 'Picture' ? [[entry.props.pictureId, entry.props.stockId ?? null]]
    : entry.type === 'Products' ? entry.props.items.map((item) => [item.pictureId, item.stockId ?? null]) : []))
  assert.deepEqual(pictures({ industry: 'food', language: 'en-GB' }),
    [[null, 'food/hero-1'], [null, 'food/story-1'], [null, 'food/item-1']])
  assert.deepEqual(pictures({ industry: 'food', language: 'en-GB', ownPictures: { 'hero-1': OWN } }),
    [[OWN, null], [null, 'food/story-1'], [null, 'food/item-1']])
  // With no industry chosen, a place the team has not filled is a placeholder the person fills.
  assert.deepEqual(pictures({ language: 'en-GB' }), [[null, null], [null, null], [null, null]])
  assert.deepEqual(newsletterDesignSlots(design), ['hero-1', 'story-1', 'item-1'])

  const social = (choice: Parameters<typeof instantiateNewsletterDesign>[1]) => {
    const block = instantiateNewsletterDesign(design, choice).document.content.at(-1)
    return block?.type === 'Social' ? block.props.links : null
  }
  assert.deepEqual(social({ language: 'en-GB' })?.map((link) => link.network), ['facebook', 'instagram', 'linkedin'])
  assert.deepEqual(social({ language: 'en-GB', social: [{ network: 'x', url: 'https://x.com/acme' }] }),
    [{ network: 'x', url: 'https://x.com/acme' }])
  // A choice the design does not have falls back to its first.
  const fallback = instantiateNewsletterDesign(design, { fonts: 9, language: 'de', palette: 'neon' }).document.root.props
  assert.deepEqual([fallback.accentColor, fallback.fontFamily], [PALETTES[0]?.accent, 'Inter'])
  assert.equal(instantiateNewsletterDesign(design, { fonts: 1, language: 'de' }).document.root.props.headingFontFamily, 'Space Grotesk')
})

type Broken = [name: string, change: (design: NewsletterDesign<Words>) => NewsletterDesign<Words>, problem: RegExp]

const withCopy = (design: NewsletterDesign<Words>, language: UiLanguage, change: Partial<Words> | null) => ({
  ...design,
  copy: {
    ...design.copy, [language]: change === null ? undefined : { ...design.copy[language], ...change },
  } as Record<UiLanguage, Words>,
})
const building = (design: NewsletterDesign<Words>, extra: (input: Parameters<NewsletterDesign<Words>['build']>[0]) =>
  ReturnType<NewsletterDesign<Words>['build']>) => ({ ...design, build: (input: Parameters<NewsletterDesign<Words>['build']>[0]) =>
  [...design.build(input), ...extra(input)] })

const BROKEN: Broken[] = [
  ['an id that is not a slug', (d) => ({ ...d, id: 'Kit Check' }), /^id "Kit Check" is not lower-case words joined by dashes$/],
  ['an unknown category', (d) => ({ ...d, category: 'gossip' as never }), /^category "gossip" is not one of the categories$/],
  ['an unknown button shape', (d) => ({ ...d, buttonShape: 'blob' as never }), /^buttonShape is not one of the shapes$/],
  ['no industry', (d) => ({ ...d, industries: [] }), /^no industry is named$/],
  ['an industry with no pictures', (d) => ({ ...d, industries: ['space' as never] }), /^industry "space" does not exist$/],
  ['too few palettes', (d) => ({ ...d, palettes: PALETTES.slice(0, 5) }), /^5 palettes; a design has 6 to 12$/],
  ['too many palettes', (d) => ({ ...d, palettes: [...PALETTES, ...PALETTES.map((p) => ({ ...p, id: `${p.id}-2`, line: '#000000' })),
    { ...PALETTES[0] as NewsletterDesignPalette, id: 'extra', line: '#000001' }] }), /^13 palettes; a design has 6 to 12$/],
  ['two palettes with one id', (d) => ({ ...d, palettes: PALETTES.map((p, i) => (i === 1 ? { ...p, id: 'ink' } : p)) }), /^two palettes share an id$/],
  ['two palettes with the same colours', (d) => ({ ...d, palettes: PALETTES.map((p, i) => (i === 1 ? { ...PALETTES[0] as NewsletterDesignPalette, id: 'copy' } : p)) }),
    /^two palettes are the same colours$/],
  ['a palette id that is not a slug', (d) => ({ ...d, palettes: PALETTES.map((p, i) => (i === 1 ? { ...p, id: 'Forest' } : p)) }),
    /^palette id "Forest" is not lower-case words joined by dashes$/],
  ['a colour in capitals', (d) => ({ ...d, palettes: PALETTES.map((p, i) => (i === 1 ? { ...p, accent: '#1F6F43' } : p)) }),
    /^palette "forest": accent is not a lower-case #rrggbb colour$/],
  ['too few font pairs', (d) => ({ ...d, fonts: d.fonts.slice(0, 2) }), /^2 font pairs; a design has 3 to 8$/],
  ['the same font pair twice', (d) => ({ ...d, fonts: [...d.fonts.slice(0, 2), d.fonts[0] as { body: string; heading: string }] }),
    /^two font pairs are the same$/],
  ['a family Google does not have', (d) => ({ ...d, fonts: [...d.fonts.slice(0, 2), { heading: 'inter', body: 'Lato' }] }),
    /^"inter" is not a Google Fonts family \(the name is case-sensitive\)$/],
  ['a language without words', (d) => withCopy(d, 'it', null), /^copy has no "it"$/],
  ['a language with other words', (d) => ({ ...d, copy: { ...d.copy, fr: { ...d.copy.fr, extra: 'x' } as Words } }),
    /^copy "fr" does not have the same words as "en-GB"$/],
  ['an empty word', (d) => withCopy(d, 'es', { cta: '  ' }), /^copy "es": "cta" is empty$/],
  ['a long name', (d) => withCopy(d, 'de', { name: 'x'.repeat(41) }), /^copy "de": the name is longer than 40 characters$/],
  ['a long summary', (d) => withCopy(d, 'cs', { summary: 'x'.repeat(141) }), /^copy "cs": the summary is longer than 140 characters$/],
  ['a long subject', (d) => withCopy(d, 'en-US', { subject: 'x'.repeat(201) }), /^copy "en-US": the subject is too long$/],
  ['a long preview text', (d) => withCopy(d, 'en-GB', { previewText: 'x'.repeat(301) }), /^copy "en-GB": the preview text is too long$/],
  ['a block the contract does not know', (d) => building(d, () => [{ type: 'Marquee' } as never]), /^palette "ink", en-GB: /],
  ['words that are hard to read', (d) => building(d, ({ c }) => [{ type: 'Text', text: 'faint', color: c.card }]),
    /^palette "ink": text of Text-\d+ is #ffffff on #ffffff, contrast 1 where 4\.5 is needed$/],
  ['an empty heading', (d) => building(d, () => [{ type: 'Heading', text: ' ' }]), /^a Heading or a Text block is empty$/],
  ['a team\'s own picture written in', (d) => building(d, () => [{ type: 'Picture', pictureId: OWN, alt: 'x' }]),
    /^Picture-\d+: a picture comes from picture\(slot\), never a page id$/],
  ['a picture not from its place', (d) => building(d, () => [{ type: 'Picture', alt: 'x' }]),
    /^Picture-\d+: a Picture takes its picture from picture\(slot\)$/],
  ['a picture that says nothing', (d) => building(d, ({ picture }) => [{ type: 'Video', ...picture('story-2') }]),
    /^Video-\d+: a picture says what it shows \(alt\)$/],
  ['an address written in', (d) => building(d, () => [{ type: 'Button', label: 'Go', url: 'https://acme.test' }]),
    /^Button-\d+: a design's buttons and links have no address; the person writes it$/],
  ['blocks that differ by language', (d) => ({ ...d, build: (input) => [...d.build(input),
    ...(input.w === d.copy.cs ? [{ type: 'Divider' as const }] : [])] }), /^the blocks differ between languages or palettes; only words and colours may$/],
]

test('a design that may not ship says each thing that keeps it back', () => {
  for (const [name, change, problem] of BROKEN) {
    const problems = validateNewsletterDesign(change(good()))
    assert.ok(problems.some((said) => problem.test(said)), `${name}: ${JSON.stringify(problems)}`)
  }
  // A broken design is refused, never drawn half right.
  assert.throws(() => instantiateNewsletterDesign({ ...good(), palettes: [] }, { language: 'en-GB' }), /has no palette or no fonts/)
  assert.throws(() => instantiateNewsletterDesign(building(good(), () => [{ type: 'Marquee' } as never]), { language: 'en-GB' }))
})
