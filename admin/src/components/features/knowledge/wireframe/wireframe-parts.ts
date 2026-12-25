import { pickedWords, widerThan, wordsIn, type PageParts, type PickedKind } from '../html/html-pick'

/** The engine draws each node of the YAML as one element, with the node's id and a class for what it is. */
const NODE = '.wf-node[id]'
/** What a section is called: a heading in it, or the title the engine puts on a card. */
const TITLE = 'h1,h2,h3,h4,h5,h6,[class$="-title"]'
const KINDS: Record<string, PickedKind> = {
  accordion: 'list', bottom_tab_bar: 'menu', breadcrumb: 'menu', button: 'button', checkbox: 'field', choice_group: 'field',
  form: 'form', heading: 'heading', image: 'picture', input: 'field', list: 'list', menu: 'menu', nav: 'menu',
  page_header: 'heading', paragraph: 'text', picker: 'field', segmented: 'field', select: 'field', tab_bar: 'menu',
  table: 'list', tags_input: 'field', text: 'text', textarea: 'field', toggle: 'field', upload: 'field',
}

const elementOf = (node: Element): string =>
  [...node.classList].find((name) => name.startsWith('wf-') && name !== 'wf-node')?.slice(3).replaceAll('-', '_') ?? 'node'

/** What the engine drew for a node, in the words the YAML has for it: its element, its id and its text. */
export const WIREFRAME_PARTS: PageParts = {
  at: (element) => element?.closest(NODE) ?? null,
  describe: (node) => {
    const kind = KINDS[elementOf(node)] ?? 'section'
    const heading = kind === 'section' || kind === 'form' ? node.querySelector(TITLE) : null
    return { kind, words: pickedWords(wordsIn(heading ?? node)) }
  },
  wider: (node) => widerThan(node, (around) => around.matches(NODE)),
  written: (node) => {
    const element = document.createElement('node')
    element.id = node.id
    element.setAttribute('component', elementOf(node))
    element.textContent = pickedWords(wordsIn(node), 400)
    return element.outerHTML
  },
}
