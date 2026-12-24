import assert from 'node:assert/strict'
import test from 'node:test'
import { starterWireframe } from '@nessie/schemas'
import { drawWireframeDraft } from '../src/components/features/knowledge/wireframe/wireframe-draft'

const PAGE = 'content/pages/home.yaml'
const saved = starterWireframe({ title: 'Bakery', home: 'Home' })
const written = `documentType: page
specVersion: "1.1"
id: home
page:
  id: home
  template: main
  viewport: {device: web}
  slots:
    - slotId: main
      content:
        - {id: title, component: heading, props: {text: "Fresh bread", level: 1}}
        - id: order
          component: card
          props: {title: "Order"}
          children:
            - {id: name, component: input, props: {label: "Your name"}}
`
const at = (offset: number, done = false) => drawWireframeDraft(saved, { at: { path: PAGE, offset },
  files: new Map([[PAGE, written.slice(0, offset)]]), saved: done }, [])
const home = (offset: number) => at(offset)?.rendered.pages.get('home') ?? ''

test('a page is drawn as far as its lines are whole', () => {
  assert.equal(at(10), null)
  const title = written.indexOf('Fresh') + 3
  assert.doesNotMatch(home(title), /Fresh|Fre/)
  assert.match(home(written.indexOf('- id: order')), /Fresh bread/)
  // The card has its id and not yet its element: the page before it still stands.
  assert.match(home(written.indexOf('component: card') + 6), /Fresh bread/)
  // The last line is whole once it ends, or once the change is saved.
  assert.doesNotMatch(home(written.length - 1), /Your name/)
  assert.match(at(written.length - 1, true)?.rendered.pages.get('home') ?? '', /Your name/)
  assert.match(home(written.length), /Your name/)
})

test('drawing never goes back while the page is being written', () => {
  let shown = 0
  for (let offset = 0; offset <= written.length; offset += 1) {
    const parts = (home(offset).match(/class="wf-node/g) ?? []).length
    if (home(offset)) {
      assert.ok(parts >= shown, `${offset}: ${parts} after ${shown}`)
      shown = parts
    }
  }
  assert.ok(shown > 3)
})

test('words changed inside a line are drawn as they are written, and never as a broken line', () => {
  const files = { ...saved.files, [PAGE]: written }
  const change = (find: string, so: string) => {
    const text = written.replace(find, so)
    return drawWireframeDraft({ ...saved, files }, { at: { path: PAGE, offset: written.indexOf(find) + so.length },
      files: new Map([[PAGE, text]]), saved: false }, [])?.rendered.pages.get('home')
  }
  assert.match(change('Fresh bread', 'Warm br') ?? '', /Warm br</)
  assert.equal(change('"Fresh bread"', '"Warm br'), undefined)
})

test('a slip in a finished page holds up none of the pages after it', () => {
  const order = 'content/pages/order.yaml'
  const next = written.replaceAll('home', 'order').replace('Fresh bread', 'Order here')
  const broken = written.replace('component: input,', 'component: input: "",')
  const files = new Map([[PAGE, broken], [order, next]])
  const drawn = drawWireframeDraft(saved, { at: { path: PAGE, offset: broken.indexOf('- {id: name') },
    files: new Map([[PAGE, broken.slice(0, broken.indexOf('- {id: name'))]]), saved: false }, [])
  const project = drawWireframeDraft(saved, { at: { path: order, offset: next.length }, files, saved: false }, [],
    drawn?.content.files)
  assert.match(project?.rendered.pages.get('order') ?? '', /Order here/)
  assert.match(project?.rendered.pages.get('home') ?? '', /Fresh bread/, 'the broken page stands as it was last drawn')
  // Whoever arrives now has seen no drawing of it: the saved page stands in.
  assert.ok(drawWireframeDraft(saved, { at: { path: order, offset: next.length }, files, saved: false }, []))
})

test('a node in braces with children under it is drawn, children and all', () => {
  const text = written.replace(/- id: order\n +component: card\n +props: (.*)\n/, '- {id: order, component: card, props: $1}\n')
  assert.ok(text.includes('- {id: order, component: card, props: {title: "Order"}}'))
  assert.match(drawWireframeDraft(saved, { at: { path: PAGE, offset: text.length }, files: new Map([[PAGE, text]]),
    saved: false }, [])?.rendered.pages.get('home') ?? '', /Your name/)
})
