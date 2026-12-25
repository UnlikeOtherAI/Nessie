import assert from 'node:assert/strict'
import test from 'node:test'
import { contrastRatio } from '@nessie/schemas'
import {
  foldWebPageBase, mendPageColours, unfoldWebPageBase, WEB_PAGE_BASE_CSS, webPageFaults, withFilledDrawings,
  withWebPageBase,
} from '../src/index.js'

const colours = (root: string, band = '--bg:#1d4b4f;--ink:#ffffff;--soft:#d5e4e3') =>
  `<style>:root{${root};--head:"Fraunces",serif;--text:"Figtree",sans-serif}\n.band{${band}}</style>`
const GOOD = '--bg:#f7f5ef;--ink:#1c1b19;--soft:#595750;--line:#d8d5cb;--accent:#8a3220;--on-accent:#ffffff'
const page = ({ base = '<style id="base"></style>', body = '<h1 id="top">Čerstvý chléb</h1>', head = colours(GOOD) } = {}) =>
  `<!DOCTYPE html><html lang="cs"><head><link rel="stylesheet" href="https://app.test/newsletter-fonts/fraunces.css">`
  + `<link rel="stylesheet" href="https://app.test/newsletter-fonts/figtree.css">${base}${head}</head><body>`
  + `<div class="wrap">${body}</div></body></html>`

test('the shared style is written where the page names it, once, and nothing else changes', () => {
  const styled = withWebPageBase(page())
  assert.ok(styled.includes(`<style id="base">${WEB_PAGE_BASE_CSS}</style>`))
  assert.equal(styled.replace(WEB_PAGE_BASE_CSS, ''), page())
  assert.equal(withWebPageBase(styled), styled)
  const plain = '<style id="base">h1{color:red}</style><style></style>'
  assert.equal(withWebPageBase(plain), plain)
})

test('a drawing fills its frame unless it says how it wants to stand, and an icon is left alone', () => {
  const plain = '<svg viewBox="0 0 800 600" role="img" aria-label="Tide > 2 m">'
  assert.equal(withFilledDrawings(plain), `${plain.slice(0, -1)} preserveAspectRatio="xMidYMid slice">`)
  assert.equal(withFilledDrawings(withFilledDrawings(plain)), withFilledDrawings(plain))
  for (const kept of [
    '<svg viewBox="0 0 24 24" aria-hidden="true">', '<svg role="img" aria-label="No box">',
    '<svg viewBox="0 0 600 700" preserveAspectRatio="xMidYMin meet" role="img">',
  ]) assert.equal(withFilledDrawings(kept), kept)
  // Whatever is written so far stays as it was given out when the next letters arrive.
  const whole = `<main>${plain}<path d="M0 0"/></svg></main>`
  for (let end = 1; end <= whole.length; end += 1) {
    assert.ok(withFilledDrawings(whole.slice(0, end)).startsWith(withFilledDrawings(whole.slice(0, end - 1))))
  }
})

test('the designer reads the page without the shared style, and a change keeps the one it was saved with', () => {
  const saved = withWebPageBase(page()).replace('@layer base {', '@layer base { /* as it was then */')
  const known = foldWebPageBase(saved)
  assert.equal(known, page())
  const changed = known.replace('</body>', '<p>New</p></body>')
  assert.equal(unfoldWebPageBase(changed, saved), saved.replace('</body>', '<p>New</p></body>'))
  const plain = '<html><style>p{}</style><body>Hi</body></html>'
  assert.equal(unfoldWebPageBase(foldWebPageBase(plain), plain), plain)
})

test('the shared style closes every rule it opens and cannot end its own element', () => {
  assert.equal(WEB_PAGE_BASE_CSS.split('{').length, WEB_PAGE_BASE_CSS.split('}').length)
  assert.doesNotMatch(WEB_PAGE_BASE_CSS, /<|https?:/)
})

test('a page as the designer is asked to write it has nothing to repair', () => {
  assert.deepEqual(webPageFaults(withWebPageBase(page()), ''), [])
  assert.deepEqual(mendPageColours(page()).mended, [])
})

test('colours a shade out are moved to where the words can be read, and the page keeps its look', () => {
  const { html, mended } = mendPageColours(page({ head: colours(
    GOOD.replace('#595750', '#a8a59c'), '--bg:#d8452b;--ink:#fff6ee;--soft:#ffe4d8') }))
  assert.equal(mended.length, 3)
  const value = (rule: string, name: string) => new RegExp(`${rule}\\{[^}]*${name}:(#[0-9a-f]{6})`).exec(html)![1]!
  assert.ok(contrastRatio(value(':root', '--soft'), '#f7f5ef') >= 4.5)
  assert.equal(value('\\.band', '--ink'), '#fff6ee', 'near-white words stay, and the red behind them gets a little deeper')
  assert.ok(contrastRatio('#fff6ee', value('\\.band', '--bg')) >= 4.5)
  assert.ok(contrastRatio('#d8452b', value('\\.band', '--bg')) < 1.3)
  assert.ok(contrastRatio(value('\\.band', '--soft'), value('\\.band', '--bg')) >= 4.5)
  assert.deepEqual(webPageFaults(withWebPageBase(html), ''), [])
})

test('words that share no shade with their background turn dark or light', () => {
  const { html } = mendPageColours(page({ head: colours(GOOD, '--bg:#ffd23f;--ink:#ffffff;--soft:#fff7d6') }))
  assert.match(html, /\.band\{--bg:#ffd23f;--ink:#111111;--soft:#111111\}/)
})

test('a colour given by name is followed, and one that goes round in a circle is left to the browser', () => {
  const faults = (band: string) => webPageFaults(withWebPageBase(page({ head: colours(GOOD, band) })), '')
  assert.match(faults('--bg:var(--accent);--ink:#1c1b19;--soft:#f3dcd6')[0]!, /^\.band: --ink #1c1b19 on --bg #8a3220/)
  assert.deepEqual(faults('--bg:var(--ink);--ink:var(--bg)'), [])
})

test('what a visitor would trip over is named', () => {
  const body = '<a href="#prices">Prices</a><a href="#top">Top</a><b id="top"></b>'
    + '<img src="https://app.test/newsletter-stock/food/story-2.jpg" alt=""><img src="/newsletter-stock/food/story-2.jpg">'
    + '<img src="/newsletter-stock/person-1.jpg" alt="Eva">'
  const head = colours(GOOD.replace('#d8d5cb', '#d8d5')).replace('Figtree', 'Karla')
  const faults = webPageFaults(withWebPageBase(page({ body, head })), '').join('\n')
  for (const expected of [/--line #d8d5 is not a colour/, /Karla is used but not linked: link karla\.css/,
    /no picture person-1\.jpg/, /food\/story-2\.jpg is on the page twice/, /1 of the pictures have no alt text/,
    /A link leads to #prices/]) assert.match(faults, expected)
  assert.equal(faults.split('\n').length, 6)
})

test('a new page without the shared style, or with its parts written again, is sent back', () => {
  assert.match(webPageFaults(page({ base: '' }), '')[0]!, /The head has no <style id="base"><\/style>/)
  assert.deepEqual(webPageFaults('<!DOCTYPE html><h1>Plain</h1>', ''), [], 'a page that uses none of the parts needs none')
  const again = page({ head: `${colours(GOOD)}<style>.wrap,.hours{max-width:900px} .btn{padding:20px}</style>` })
  assert.deepEqual(webPageFaults(withWebPageBase(again), ''),
    ['The page’s own rules for .wrap undo how the page folds on a phone. Take them out.'])
})

test('a change is only judged by what it brought', () => {
  const before = withWebPageBase(page({ body: '<a href="#gone">Old</a>' }))
  const after = before.replace('Old', 'New').replace('</head>', '<style>section{padding:20px}</style></head>')
  assert.deepEqual(webPageFaults(after, before), [], 'tighter sections may be what the person asked for')
  assert.deepEqual(webPageFaults(after.replace('#595750', '#b5b2a8'), before).length, 1)
})
