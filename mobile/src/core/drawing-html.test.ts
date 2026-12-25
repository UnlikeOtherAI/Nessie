import assert from 'node:assert/strict'
import test from 'node:test'
import type { DrawnBox } from '@nessie/mobile-ui'
import { Cascade } from './services/drawing/cascade'
import { readColor } from './services/drawing/css-colors'
import { mediaFits, readStylesheet } from './services/drawing/css'
import { readLength } from './services/drawing/css-values'
import { draw } from './services/drawing/draw'
import { readHtml } from './services/drawing/html'
import { countWords } from './services/drawing/markers'
import { drawingSize, writtenPicture } from './services/drawing/pictures'

const window = { width: 400, height: 800 }
const measure = { font: 20, root: 16, scale: 1, width: 400, height: 800 }

/** The first box of the body of a small page. */
const drawn = (html: string, css = '', scale = 1) => draw({
  document: readHtml(html), cascade: new Cascade([`body{margin:0}${css}`], window, scale),
  hooks: { fixed: 'ends', picture: writtenPicture },
})

const first = (html: string, css = '', scale = 1): DrawnBox => {
  const box = drawn(html, css, scale).root.children?.[0]
  assert.ok(box)
  return box
}

const wordsOf = (box: DrawnBox): string =>
  [...(box.runs ?? []).map(run => run.text), ...(box.children ?? []).map(wordsOf)].join('')

test('markup that forgets its ends is read as a browser reads it', () => {
  const { body } = readHtml('<ul><li>One<li>Two &amp; three</ul><p>A<p>B<br>C')
  assert.deepEqual(body.elements.map(item => item.tag), ['ul', 'p', 'p'])
  assert.deepEqual(body.elements[0]!.elements.map(item => item.text), ['One', 'Two & three'])
  assert.equal(body.elements[2]!.text, 'BC')
})

test('what stands inside a script or a comment is never words of the page', () => {
  const { root, body } = readHtml('<script>if (a < b) document.write("<p>no</p>")</script><!-- <p>no</p> --><p>yes</p>')
  assert.deepEqual(body.elements.map(item => item.text), ['yes'])
  assert.equal(root.all(item => item.tag === 'p').length, 1)
})

test('lengths follow their units, and a part of the box around stays a part', () => {
  assert.equal(readLength('2em', measure), 40)
  assert.equal(readLength('1.5rem', measure), 24)
  assert.equal(readLength('50vw', measure), 200)
  assert.deepEqual(readLength('50%', measure), { part: 0.5 })
  assert.deepEqual(readLength('calc(100% - 2 * 8px)', measure), { part: 1, plus: -16 })
  assert.equal(readLength('min(10px, 1rem)', measure), 10)
  assert.equal(readLength('auto', measure), undefined)
})

test('colours are read in every common way of writing them', () => {
  assert.equal(readColor('#abc', '#000000'), '#aabbcc')
  assert.equal(readColor('rgb(255, 0, 0)', '#000000'), '#ff0000')
  assert.equal(readColor('currentColor', '#123456'), '#123456')
  assert.equal(readColor('no colour', '#123456'), undefined)
})

test('a rule for another window does not hold', () => {
  assert.equal(mediaFits('(max-width: 600px)', window), true)
  assert.equal(mediaFits('screen and (min-width: 601px)', window), false)
  assert.equal(mediaFits('print', window), false)
  assert.equal(mediaFits('(prefers-color-scheme: dark)', window), false)
  assert.equal(readStylesheet('@media print{p{color:red}} @media (max-width:600px){p{color:blue}}', window).length, 1)
})

test('the closer rule wins, important ones first, and variables are put in', () => {
  const css = ':root{--ink:#010203}p{color:red}.note{color:var(--ink)}#one{color:blue}p.last{color:green!important}'
  assert.equal(first('<p class="note">A</p>', css).runs?.[0]?.color, '#010203')
  assert.equal(first('<p id="one" class="note">A</p>', css).runs?.[0]?.color, '#0000ff')
  assert.equal(first('<p class="last" style="color:#fff">A</p>', css).runs?.[0]?.color, '#008000')
})

test('a rule in a layer gives way to any rule outside one', () => {
  const css = '@layer base{#one.note{color:red}p{color:red;font-size:40px}}p{color:#010203}'
  const [run] = first('<p id="one" class="note">A</p>', css).runs ?? []
  assert.equal(run?.color, '#010203')
  assert.equal(run?.size, 40)
})

test('words sized by their container go by its width, not by the window', () => {
  const css = '.frame{width:200px;padding:0 20px;box-sizing:border-box;container-type:inline-size}h1{font-size:10cqi}'
  const inside = first('<div class="frame"><h1>A</h1></div>', css).children?.[0]
  assert.equal(inside?.runs?.[0]?.size, 16)
  assert.equal(first('<h1>A</h1>', css).runs?.[0]?.size, 40)
})

test('a shadow that only draws a line inside the box is that line', () => {
  assert.deepEqual(first('<p>A</p>', 'p{box-shadow:inset 0 0 0 2px #010203}').outline,
    { width: 2, color: '#010203', offset: -2 })
  assert.equal(first('<p>A</p>', 'p{box-shadow:inset 0 2px 8px #010203}').outline, undefined)
})

test('a heading, a list and a link keep what they mean', () => {
  const heading = first('<h2>Title</h2>')
  assert.equal(heading.role, 'heading')
  assert.equal(heading.level, 2)
  const list = first('<ol start="3"><li>One</li><li>Two</li></ol>')
  assert.deepEqual(list.children?.map(item => item.children?.[0]?.runs?.[0]?.text), ['3.', '4.'])
  assert.equal(first('<p>See <a href="#x">this</a></p>').runs?.[1]?.underline, true)
  assert.equal(countWords('lower-roman', 14), 'xiv')
  assert.equal(countWords('upper-alpha', 28), 'AB')
})

test('spaces between words are those a browser leaves', () => {
  assert.equal(wordsOf(first('<p>\n  One <b> two</b>\n three </p>')), 'One two three')
  assert.equal(wordsOf(first('<pre>a\n  b</pre>')), 'a\n  b')
})

test('rows of boxes share their room as they ask for it', () => {
  const row = first('<div><i>A</i><b>B</b></div>', 'div{display:flex;gap:4px 8px;align-items:center}b{flex:1}')
  assert.equal(row.layout, 'row')
  assert.deepEqual(row.gaps, [4, 8])
  assert.equal(row.align, 'center')
  assert.equal(row.children?.[1]?.grow, 1)
  const grid = first('<div><i>A</i><i>B</i></div>', 'div{display:grid;grid-template-columns:100px repeat(2,1fr)}')
  assert.deepEqual(grid.tracks, [{ size: 100 }, { share: 1 }, { share: 1 }])
})

test('a table is a grid whose cells know where they stand', () => {
  const table = first('<table><tr><th colspan="2">A</th></tr><tr><td>B</td><td>C</td></tr></table>')
  assert.equal(table.table, true)
  assert.deepEqual(table.children?.map(cell => [cell.row, cell.column, cell.span]), [[1, 1, 2], [2, 1, 1], [2, 2, 1]])
})

test('letters grow with the reader and the room around them does not', () => {
  const plain = first('<p style="font-size:14px;padding:10px">A</p>')
  const large = first('<p style="font-size:14px;padding:10px">A</p>', '', 2)
  assert.equal(plain.runs?.[0]?.size, 14)
  assert.equal(large.runs?.[0]?.size, 28)
  assert.deepEqual(large.padding, plain.padding)
})

test('a box fixed to the window stands at an end of the page that is read', () => {
  const page = drawn('<p>Text</p><nav>Bar</nav>', 'nav{position:fixed;bottom:0}')
  assert.equal(page.layers, undefined)
  assert.equal(wordsOf(page.root.children!.at(-1)!), 'Bar')
})

test('a picture is only drawn from what the page itself holds', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  assert.equal(first(`<div><img src="${png}" alt="Chart"></div>`).children?.[0]?.picture?.key, png)
  const missing = first('<div><img src="https://example.com/a.png" alt="Chart"></div>')
  assert.equal(missing.children?.[0]?.picture, undefined)
  assert.equal(wordsOf(missing), 'Chart')
  assert.deepEqual(writtenPicture('data:image/svg+xml,%3Csvg/%3E'), { svg: '<svg/>' })
  assert.deepEqual(drawingSize('<svg width="40" viewBox="0 0 20 10">'), { width: 40, height: 20 })
})
