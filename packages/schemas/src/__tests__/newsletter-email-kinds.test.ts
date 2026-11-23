import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterEmailDocumentSchema,
  newsletterBlockLinks,
  newsletterBlockPictures,
  newsletterContentWarnings,
  newsletterDocumentText,
  newsletterLinks,
  newsletterPictureIds,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterColumnChild,
  type NewsletterEmailDocument,
  type NewsletterLeafBlock,
} from '../newsletter-email.js'
import { renderNewsletterHtml, renderNewsletterText, type NewsletterRenderContext } from '../newsletter-email-render.js'
import {
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  isNewsletterStockId,
  newsletterSocialIconPath,
  newsletterStockId,
  newsletterStockPath,
  parseNewsletterStockId,
  type NewsletterStockId,
} from '../newsletter-stock.js'

// Every kind of block the contract knows (docs/standards/newsletter.md → "The
// email"), drawn as the sent email draws it and as its plain-text twin says
// it, and read for its pictures, links and warnings without drawing it.

const PICTURE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const context = (overrides: Partial<NewsletterRenderContext> = {}): NewsletterRenderContext => ({
  assetOrigin: 'https://app.test',
  language: 'en-GB',
  logoUrl: 'https://api.test/logo.png',
  openPixelUrl: null,
  pictureUrl: (id) => ({ [PICTURE]: 'https://api.test/assets/beans', [OTHER]: 'https://api.test/assets/cup' })[id] ?? null,
  postalAddress: '',
  previewText: '',
  subject: 'Every kind',
  teamName: 'Acme Coffee',
  trackLink: (url) => `${url}#counted`,
  unsubscribeAllUrl: null,
  unsubscribeUrl: null,
  ...overrides,
})

const props = <Props extends object>(id: string, settings: Props) => ({ id, ...settings })
const text = (id: string, words: string): NewsletterLeafBlock => ({ type: 'Text', props: { id, html: `<p>${words}</p>` } })
const item = (name: string, stockId: NewsletterStockId, url: string) => ({
  pictureId: null, stockId, alt: name, buttonLabel: 'Buy', buttonUrl: url, name, price: '12', text: `${name} beans`, was: '',
})

type Kind = { block: NewsletterBlock; html: RegExp[]; text: string[] }

/** One block of every kind, what its HTML must show and the lines its plain text says. */
const KINDS: Record<NewsletterBlockType, Kind> = {
  Logo: {
    block: { type: 'Logo', props: props('logo', { align: 'left', size: 'md' }) },
    html: [/<img src="https:\/\/api\.test\/logo\.png" height="56" alt="Acme Coffee"/], text: ['Acme Coffee'],
  },
  Heading: {
    block: { type: 'Heading', props: props('heading', { align: 'center', level: 'giant', text: 'Twenty-four May' }) },
    html: [new RegExp(String.raw`<h1 class="nl-giant" style="margin:0;font-size:60px;line-height:1\.02;font-weight:700;text-align:center;">Twenty-four May`)],
    text: ['Twenty-four May'],
  },
  Text: {
    block: { type: 'Text', props: props('text', { html: '<p>Small print</p>', quiet: true, size: 'sm' }) },
    html: [/<div style="font-size:13px;line-height:1\.55;color:#[0-9a-f]{6};"><p style="margin:0;">Small print<\/p>/],
    text: ['Small print'],
  },
  Picture: {
    block: { type: 'Picture', props: props('picture', {
      align: 'center', alt: 'A cup', link: 'https://acme.test/cup', pictureId: null, stockId: 'food/item-1', width: 'half',
    }) },
    html: [new RegExp(String.raw`<a href="https:\/\/acme\.test\/cup#counted"[^>]*><img src="https:\/\/app\.test\/newsletter-stock\/food\/item-1\.jpg" width="268" alt="A cup"`)],
    text: ['A cup: https://acme.test/cup#counted'],
  },
  Button: {
    block: { type: 'Button', props: props('button', { align: 'left', label: 'Order now', look: 'outline', url: 'https://acme.test/order' }) },
    html: [new RegExp(String.raw`<td style="border:2px solid #4f46e5;border-radius:6px;"><a href="https:\/\/acme\.test\/order#counted"[^>]*>Order now<`)],
    text: ['Order now: https://acme.test/order#counted'],
  },
  Social: {
    block: { type: 'Social', props: props('social', {
      align: 'center', iconShape: 'circle', links: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
    }) },
    html: [new RegExp(String.raw`<img src="https:\/\/app\.test\/newsletter-social\/dark-circle\/instagram\.png" width="32" height="32" alt="Instagram"`)],
    text: ['Instagram: https://instagram.com/acme#counted'],
  },
  Divider: {
    block: { type: 'Divider', props: props('divider', { width: 'short' }) },
    html: [/<table [^>]*width="80" style="width:80px;"><tr><td style="border-top:1px solid #d9dce1;/], text: ['----------'],
  },
  Spacer: {
    block: { type: 'Spacer', props: props('spacer', { height: 'lg' }) },
    html: [/<td height="48" style="height:48px;/], text: [],
  },
  Columns: {
    block: { type: 'Columns', props: props('columns', {
      layout: 'quarters', left: [text('c1', 'One')], middle: [text('c2', 'Two')], middleRight: [text('c3', 'Three')],
      right: [text('c4', 'Four')],
    }) },
    html: [/>One<\/p>.*>Two<\/p>.*>Three<\/p>.*>Four<\/p>/s], text: ['One', 'Two', 'Three', 'Four'],
  },
  Section: {
    block: { type: 'Section', props: props('section', {
      background: '#1e293b', blocks: [{ type: 'Heading', props: props('band', { align: 'left', level: 'h2', text: 'In a band' }) }],
    }) },
    html: [new RegExp(String.raw`bgcolor="#1e293b" style="background:#1e293b;color:#ffffff;[^"]*"><table[^>]*><tr><td[^>]*><h2[^>]*>In a band`)],
    text: ['In a band'],
  },
  Card: {
    block: { type: 'Card', props: props('card', { background: '#fef3c7', blocks: [text('in-card', 'In a card')], border: '#d97706' }) },
    html: [new RegExp(String.raw`<td bgcolor="#fef3c7" style="background:#fef3c7;border:1px solid #d97706;border-radius:8px;padding:16px 16px;color:#1f2937;">`)],
    text: ['In a card'],
  },
  Hero: {
    block: { type: 'Hero', props: props('hero', {
      align: 'center', alt: 'A beach', buttonLabel: 'Book', buttonUrl: 'https://acme.test/book', heading: 'Off to the coast',
      height: 'md', pictureId: null, shade: 'dark', stockId: 'travel/hero-1', text: 'Three nights by the sea',
    }) },
    html: [new RegExp(String.raw`background="https:\/\/app\.test\/newsletter-stock\/travel\/hero-1\.jpg"`), /<td height="320" valign="middle"/,
      /color:#ffffff;">Off to the coast<\/h1>/, /href="https:\/\/acme\.test\/book#counted"[^>]*>Book</],
    text: ['Off to the coast', 'Three nights by the sea', 'Book: https://acme.test/book#counted'],
  },
  Quote: {
    block: { type: 'Quote', props: props('quote', {
      align: 'left', name: 'Jana', pictureId: null, role: 'A regular', text: 'Best coffee in town',
    }) },
    html: [/&ldquo;<\/div><div[^>]*font-style:italic;">Best coffee in town</], text: ['“Best coffee in town”', 'Jana, A regular'],
  },
  Person: {
    block: { type: 'Person', props: props('person', {
      align: 'left', layout: 'side', name: 'Petr Novák', pictureId: PICTURE, role: 'Roaster', text: 'Writes the menu',
    }) },
    html: [/<img src="https:\/\/api\.test\/assets\/beans" width="72" height="72" alt="Petr Novák"/],
    text: ['Petr Novák, Roaster', 'Writes the menu'],
  },
  Stat: {
    block: { type: 'Stat', props: props('stat', { align: 'center', label: 'cups poured', value: '12k' }) },
    html: [/font-size:40px;line-height:1\.1;font-weight:700;">12k<\/div>/], text: ['12k cups poured'],
  },
  Badge: {
    block: { type: 'Badge', props: props('badge', { align: 'left', text: 'New' }) },
    html: [/text-transform:uppercase;">New<\/td>/], text: ['New'],
  },
  Menu: {
    block: { type: 'Menu', props: props('menu', {
      align: 'center', links: [{ label: 'Shop', url: 'https://acme.test/shop' }, { label: 'About', url: '' }], separator: 'pipe',
    }) },
    html: [/href="https:\/\/acme\.test\/shop#counted"[^>]*>Shop<\/a> &nbsp;\|&nbsp; <a href="#"[^>]*>About<\/a>/],
    text: ['Shop: https://acme.test/shop#counted'],
  },
  Steps: {
    block: { type: 'Steps', props: props('steps', {
      items: [{ text: 'Online', title: 'Order' }, { text: 'In store', title: 'Collect' }], marker: 'number',
    }) },
    html: [/line-height:32px;">1<\/td>.*>Order<\/div>.*line-height:32px;">2<\/td>/s], text: ['1. Order — Online', '2. Collect — In store'],
  },
  Table: {
    block: { type: 'Table', props: props('table', {
      rows: [{ label: 'Espresso', value: '2.50' }, { label: 'Total', value: '2.50' }], total: true,
    }) },
    html: [/border-top:2px solid #1f2937;font-size:15px;line-height:1\.4;font-weight:700;">Total/], text: ['Espresso: 2.50', 'Total: 2.50'],
  },
  Coupon: {
    block: { type: 'Coupon', props: props('coupon', { align: 'center', code: 'WELCOME10', note: 'Once each', title: 'Ten off' }) },
    html: [/border:2px dashed #4f46e5;/, />WELCOME10<\/div>/], text: ['Ten off', 'WELCOME10', 'Once each'],
  },
  Rating: {
    block: { type: 'Rating', props: props('rating', { align: 'center', stars: 4, text: '4.8 from 1,240' }) },
    html: [/<span style="color:#4f46e5;">(&#9733;){4}<\/span><span[^>]*>&#9733;<\/span>/], text: ['★★★★☆ 4.8 from 1,240'],
  },
  Event: {
    block: { type: 'Event', props: props('event', { day: '15', details: 'From 6 pm', month: 'May', title: 'Open evening' }) },
    html: [/text-transform:uppercase;">May<\/td>.*>15<\/td>.*>Open evening<\/div>/s], text: ['15 May: Open evening', 'From 6 pm'],
  },
  Gallery: {
    block: { type: 'Gallery', props: props('gallery', {
      layout: 'grid',
      pictures: [
        { alt: 'Beans', link: 'https://acme.test/beans', pictureId: PICTURE },
        { alt: 'A cup', link: '', pictureId: null, stockId: 'food/item-2' },
        { alt: 'A cake', link: '', pictureId: null, stockId: 'food/item-3' },
      ],
    }) },
    html: [new RegExp(String.raw`assets\/beans".*newsletter-stock\/food\/item-2\.jpg".*<\/tr><\/table><\/td><\/tr><tr>.*newsletter-stock\/food\/item-3\.jpg"`, 's')],
    text: ['Beans: https://acme.test/beans#counted'],
  },
  Video: {
    block: { type: 'Video', props: props('video', {
      alt: 'A film', caption: 'How it is made', pictureId: null, stockId: 'food/story-1', url: 'https://video.test/1',
    }) },
    html: [/newsletter-stock\/food\/story-1\.jpg/, /href="https:\/\/video\.test\/1#counted"[^>]*>.*&#9654;/s],
    text: ['How it is made: https://video.test/1#counted'],
  },
  Feature: {
    block: { type: 'Feature', props: props('feature', { align: 'left', icon: '★', layout: 'side', text: 'Over 40', title: 'Free delivery' }) },
    html: [/line-height:44px;">★<\/td>.*>Free delivery<\/div>/s], text: ['Free delivery', 'Over 40'],
  },
  Progress: {
    block: { type: 'Progress', props: props('progress', { caption: '6,400 of 10,000', label: 'Raised', value: 64 }) },
    html: [/<td width="64%" bgcolor="#4f46e5"/, /<td width="36%"/], text: ['Raised: 64% 6,400 of 10,000'],
  },
  Faq: {
    block: { type: 'Faq', props: props('faq', { items: [{ answer: 'Two days', question: 'How long?' }] }) },
    html: [/>How long\?<\/div><div[^>]*>Two days<\/div>/], text: ['How long?', 'Two days'],
  },
  Price: {
    block: { type: 'Price', props: props('price', { align: 'left', amount: '29', note: 'a month', size: 'lg', was: '39' }) },
    html: [/font-size:44px;font-weight:700;line-height:1\.2;">29<\/span> <span[^>]*text-decoration:line-through;">39</],
    text: ['29 a month'],
  },
  Pricing: {
    block: { type: 'Pricing', props: props('pricing', { plans: [
      { buttonLabel: 'Pick', buttonUrl: 'https://acme.test/s', features: 'One cup\nTwo cups', name: 'Starter', period: 'a month', price: '9' },
      { buttonLabel: 'Pick', buttonUrl: 'https://acme.test/p', featured: true, features: 'All', name: 'Plus', period: 'a month', price: '19' },
    ] }) },
    html: [/&#10003;<\/span>&nbsp; One cup<\/div>/, /border:2px solid #4f46e5;[^"]*"><div[^>]*>Plus<\/div>/],
    text: ['Starter: 9 a month', 'One cup\nTwo cups', 'Pick: https://acme.test/s#counted', 'Plus: 19 a month', 'All',
      'Pick: https://acme.test/p#counted'],
  },
  Product: {
    block: { type: 'Product', props: props('product', { ...item('Ethiopia', 'food/item-4', 'https://acme.test/eth'), layout: 'side' }) },
    html: [new RegExp(String.raw`<td class="nl-col nl-col-gap" width="40%"[^>]*><a href="https:\/\/acme\.test\/eth#counted"[^>]*><img src="https:\/\/app\.test\/newsletter-stock\/food\/item-4\.jpg"`)],
    text: ['Ethiopia: 12', 'Ethiopia beans', 'Buy: https://acme.test/eth#counted'],
  },
  Products: {
    block: { type: 'Products', props: props('products', {
      items: [item('Kenya', 'food/item-5', 'https://acme.test/ke'), item('Peru', 'food/item-6', 'https://acme.test/pe')],
      perRow: 3, phone: 'pair',
    }) },
    // Three across: three cells of one width with a gap cell between each, the third left empty.
    html: [
      new RegExp('<td class="nl-col-pair" width="([\\d.]+%)".*<td class="nl-gap-none".*'
        + '<td class="nl-col-pair" width="\\1".*<td class="nl-col-pair" width="\\1"', 's'),
      />Kenya<\/div>.*>Peru<\/div>/s,
    ],
    text: ['Kenya: 12', 'Kenya beans', 'Buy: https://acme.test/ke#counted', 'Peru: 12', 'Peru beans', 'Buy: https://acme.test/pe#counted'],
  },
}

const alone = (block: NewsletterBlock): NewsletterEmailDocument =>
  NewsletterEmailDocumentSchema.parse({ content: [block], root: { props: { ...NEWSLETTER_DEFAULT_STYLE } } })

test('every kind the contract knows is drawn as HTML and said as plain text', () => {
  assert.deepEqual(Object.keys(KINDS).sort(), [...NEWSLETTER_BLOCK_TYPES].sort())
  const footer = renderNewsletterText(alone(KINDS.Spacer.block), context())
  for (const [type, kind] of Object.entries(KINDS)) {
    const document = alone(kind.block)
    const html = renderNewsletterHtml(document, context())
    for (const pattern of kind.html) assert.match(html, pattern, type)
    const said = renderNewsletterText(document, context())
    assert.equal(said, [...kind.text, footer].join('\n\n'), type)
  }
})

test('without the admin\'s origin a stock picture is left out and Social is written as words', () => {
  const offline = context({ assetOrigin: null })
  const picture = renderNewsletterHtml(alone(KINDS.Picture.block), offline)
  assert.doesNotMatch(picture, /newsletter-stock|<img src="[^"]*cup/)
  const social = renderNewsletterHtml(alone(KINDS.Social.block), offline)
  assert.doesNotMatch(social, /newsletter-social/)
  assert.match(social, /<a href="https:\/\/instagram\.com\/acme#counted"[^>]*>Instagram<\/a>/)
  // A team's own picture needs no origin: it has an address of its own.
  assert.match(renderNewsletterHtml(alone(KINDS.Person.block), offline), /assets\/beans/)
  // Where both are named, the team's picture is the one shown.
  const both = {
    ...KINDS.Picture.block, props: { ...KINDS.Picture.block.props, pictureId: PICTURE },
  } as NewsletterBlock
  assert.match(renderNewsletterHtml(alone(both), context()), /<img src="https:\/\/api\.test\/assets\/beans"/)
})

/** Every kind once, the containers nested as deep as the contract lets them go. */
const everything = (): NewsletterEmailDocument => {
  const { Card, Columns, Section, ...rest } = Object.fromEntries(Object.entries(KINDS)
    .map(([type, kind]) => [type, kind.block]))
  const leaves = Object.values(rest)
  return NewsletterEmailDocumentSchema.parse({
    content: [
      ...leaves.slice(0, 10),
      {
        ...Section,
        props: { ...Section?.props, blocks: [{ ...Columns, props: { ...Columns?.props, right: [Card] } }] },
      },
      ...leaves.slice(10),
    ],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  })
}

test('an element\'s pictures and links are read wherever it sits, each once and in reading order', () => {
  const pictures = Object.fromEntries(Object.entries(KINDS)
    .map(([type, kind]) => [type, newsletterBlockPictures(kind.block)]))
  assert.deepEqual(Object.keys(pictures).filter((type) => (pictures[type]?.length ?? 0) > 0).sort(),
    ['Gallery', 'Hero', 'Person', 'Picture', 'Product', 'Products', 'Quote', 'Video'])
  assert.deepEqual(pictures['Gallery']?.map((picture) => picture.stockId ?? picture.pictureId), [PICTURE, 'food/item-2', 'food/item-3'])
  assert.deepEqual(pictures['Products']?.map((picture) => picture.stockId), ['food/item-5', 'food/item-6'])
  // Only the team's pictures are copied for a send; a stock picture is the admin's own file.
  assert.deepEqual(newsletterPictureIds(everything()), [PICTURE])
  const inCard = everything()
  const section = inCard.content.find((entry) => entry.type === 'Section')
  assert.ok(section?.type === 'Section' && section.props.blocks[0]?.type === 'Columns')
  const deepHero = { type: 'Hero', props: { ...KINDS.Hero.block.props, id: 'deep-hero', pictureId: OTHER } } as NewsletterLeafBlock
  section.props.blocks[0].props.right = [{ type: 'Card', props: { id: 'deep', blocks: [deepHero] } } satisfies NewsletterColumnChild]
  // In reading order: the hero in a card in a column of a band comes before the portrait below the band.
  assert.deepEqual(newsletterPictureIds(inCard), [OTHER, PICTURE])

  assert.deepEqual(newsletterBlockLinks(KINDS.Hero.block), [{ label: 'Book', url: 'https://acme.test/book' }])
  assert.deepEqual(newsletterBlockLinks(KINDS.Video.block), [{ label: 'How it is made', url: 'https://video.test/1' }])
  assert.deepEqual(newsletterBlockLinks(KINDS.Social.block), [{ label: 'Instagram', url: 'https://instagram.com/acme' }])
  assert.deepEqual(newsletterLinks(everything()).map((link) => link.label), [
    'A cup', 'Order now', 'Instagram', 'Book', 'Shop', 'Beans', 'How it is made', 'Pick', 'Pick', 'Buy', 'Buy', 'Buy',
  ])
  // A link with no address — the Menu's About — is no link a recipient can press.
  assert.ok(!newsletterLinks(everything()).some((link) => link.label === 'About'))
  for (const words of ['Off to the coast', 'Best coffee in town', '12k cups poured', 'How long?', 'Ethiopia beans', 'In a card']) {
    assert.ok(newsletterDocumentText(everything()).includes(words), words)
  }
})

test('the warnings read an element as the block it is: a picture missing, a button with nowhere to go', () => {
  for (const [type, kind] of Object.entries(KINDS)) {
    // The Menu's About is written without its address on purpose: a press that leads nowhere.
    assert.deepEqual(newsletterContentWarnings(alone(kind.block)), type === 'Menu' ? ['buttonWithoutLink'] : [], type)
  }
  const warn = (type: NewsletterBlockType, change: Record<string, unknown>) =>
    newsletterContentWarnings(alone({
      ...KINDS[type].block, props: { ...KINDS[type].block.props, ...change },
    } as NewsletterBlock))
  // A picture is the point of a hero, a film, a gallery and things for sale; a stock picture is one.
  assert.deepEqual(warn('Hero', { stockId: undefined }), ['pictureMissing'])
  assert.deepEqual(warn('Video', { stockId: undefined }), ['pictureMissing'])
  assert.deepEqual(warn('Products', { items: [{ ...item('Kenya', 'food/item-5', 'https://acme.test/ke'), stockId: undefined }] }),
    ['pictureMissing'])
  // A portrait beside words may be left out.
  assert.deepEqual(warn('Person', { pictureId: null }), [])
  assert.deepEqual(warn('Hero', { buttonUrl: '' }), ['buttonWithoutLink'])
  assert.deepEqual(warn('Hero', { buttonLabel: '', buttonUrl: '' }), [])
  assert.deepEqual(warn('Pricing', { plans: [{ buttonLabel: 'Pick', buttonUrl: '', features: '', name: 'Starter', period: '', price: '9' }] }),
    ['buttonWithoutLink'])
  assert.deepEqual(warn('Menu', { links: [{ label: 'About', url: '' }] }), ['buttonWithoutLink'])
})

test('a stock picture is an industry and a place, and a block holds no other name', () => {
  assert.equal(NEWSLETTER_STOCK_SLOT_IDS.length, 16)
  for (const industry of NEWSLETTER_STOCK_INDUSTRIES) {
    for (const slot of NEWSLETTER_STOCK_SLOT_IDS) {
      const id = newsletterStockId(industry, slot)
      assert.deepEqual(parseNewsletterStockId(id), { industry, slot })
      assert.equal(newsletterStockPath(id), `/newsletter-stock/${industry}/${slot}.jpg`)
    }
  }
  for (const wrong of ['', 'food', 'food/', '/hero-1', 'food/hero-9', 'space/hero-1', 'food/hero-1/x', 'Food/hero-1',
    'food/__proto__', '../food/hero-1']) {
    assert.equal(isNewsletterStockId(wrong), false, wrong)
  }
  const named = (stockId: string) => NewsletterEmailDocumentSchema.safeParse({
    content: [{ ...KINDS.Picture.block, props: { ...KINDS.Picture.block.props, stockId } }],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  }).success
  assert.equal(named('beauty/person-3'), true)
  assert.equal(named('food/hero-9'), false)
  assert.equal(newsletterSocialIconPath('x', 'light', 'plain'), '/newsletter-social/light/x.png')
  assert.equal(newsletterSocialIconPath('x', 'dark', 'circle'), '/newsletter-social/dark-circle/x.png')
})
