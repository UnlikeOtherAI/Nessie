import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { withWebPageBase } from '@nessie/knowledge'
import { designAddresses, settleDesignedPage } from './design-html.js'

const withEnv = (t: TestContext, values: Record<string, string | undefined>): void => {
  for (const [name, value] of Object.entries(values)) {
    const before = process.env[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before })
  }
}
const page = (soft: string, body = '') => `<!DOCTYPE html><html><head><style id="base"></style><style>:root{--bg:#ffffff;`
  + `--ink:#111111;--soft:${soft}}</style></head><body><div class="wrap">${body}</div></body></html>`

test('pictures and fonts come from the app, not from the public site people sign in on', (t) => {
  withEnv(t, { NESSIE_NATIVE_ADMIN_PUBLIC_URL: 'https://app.example.test', NESSIE_ADMIN_PUBLIC_URL: 'https://example.test' })
  assert.equal(designAddresses().fonts, 'https://app.example.test/newsletter-fonts/')
  withEnv(t, { NESSIE_NATIVE_ADMIN_PUBLIC_URL: undefined })
  assert.equal(designAddresses().pictures, 'https://example.test/newsletter-stock/')
})

test('a new page is saved with its style and readable colours, and the designer hears what moved', () => {
  const { html, notes } = settleDesignedPage(page('#c4c4c4', '<a href="#menu">Menu</a>'), '', true)
  assert.match(html, /<style id="base">\s*@layer base/)
  assert.equal(notes.mended?.length, 1)
  assert.match(notes.mended![0]!, /^:root --soft:#[0-9a-f]{6}$/)
  assert.ok(html.includes(notes.mended![0]!.split(' ')[1]!))
  assert.deepEqual(notes.repair, ['A link leads to #menu, and nothing on the page has that id.'])
})

test('a colour in a smaller change is pointed out and left as the person may have asked for it', () => {
  const before = withWebPageBase(page('#555555'))
  const { html, notes } = settleDesignedPage(before.replace('#555555', '#c4c4c4'), before, false)
  assert.ok(html.includes('--soft:#c4c4c4'))
  assert.equal(notes.mended, undefined)
  assert.match(notes.repair![0]!, /Unless the person chose it/)
  assert.deepEqual(settleDesignedPage(before.replace('wrap">', 'wrap">Open daily'), before, false).notes, {})
})

test('the addresses of pictures and fonts are put in, and a picture of the person’s own keeps its name', (t) => {
  withEnv(t, { NESSIE_NATIVE_ADMIN_PUBLIC_URL: 'https://app.example.test' })
  const { html, notes } = settleDesignedPage(page('#555555', '<link rel="stylesheet" href="{fonts}lora.css">'
    + '<img src="{pictures}food/hero-1.jpg" alt=""><img src="food/hero-2.jpg" alt=""><img src="our/shop-1.jpg" alt="">'), '', true)
  assert.deepEqual([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, address]) => address), [
    'https://app.example.test/newsletter-fonts/lora.css', 'https://app.example.test/newsletter-stock/food/hero-1.jpg',
    'https://app.example.test/newsletter-stock/food/hero-2.jpg', 'our/shop-1.jpg'])
  assert.deepEqual(notes, {})
})
