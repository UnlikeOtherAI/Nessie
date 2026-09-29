// What a menu holds, read off the page as a list: one entry per header, row,
// heading and note, in the order they are drawn.
//
// Two captures of one menu are compared through this list rather than through
// their pixels. Spacing and type are meant to change; what a menu holds, how
// deep each row sits, which row is current, what is open, and which controls a
// row carries are not. `STRUCTURE_KEYS` are the fields that must match;
// everything under `box` is measured for the report and never compared.
//
// Every menu is drawn by the shared component, which says what each entry is
// through `data-menu-*` attributes; this reads nothing else.

export const STRUCTURE_KEYS = [
  'kind', 'label', 'depth', 'current', 'ancestor', 'ariaCurrent', 'expanded', 'element', 'href',
  'star', 'menu', 'action', 'badges',
]

/** Runs in the page. `root` is the menu's own element. */
export const readOutline = (root) => {
  // Text that sits in separate elements reads as separate words, as it does
  // on screen: a name and the "you" after it.
  const text = (node) => {
    const parts = []
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) parts.push(walker.currentNode.nodeValue ?? '')
    return parts.join(' ').replace(/\s+/gu, ' ').trim()
  }
  const visible = (node) => node.getClientRects().length > 0
  const origin = root.getBoundingClientRect()
  const px = (value) => Math.round(value * 10) / 10

  const box = (node, labelNode) => {
    const rect = node.getBoundingClientRect()
    const label = (labelNode ?? node).getBoundingClientRect()
    const style = getComputedStyle(labelNode ?? node)
    return {
      font: `${style.fontSize}/${style.fontWeight}`,
      height: px(rect.height),
      // What is on screen, which is shorter than the name when it did not fit.
      shown: text(labelNode ?? node),
      labelX: px(label.left - origin.left),
      radius: getComputedStyle(node).borderTopLeftRadius,
      width: px(rect.width),
      x: px(rect.left - origin.left),
      y: px(rect.top - origin.top + root.scrollTop),
    }
  }

  const link = (node) => {
    if (!node) return { element: null, href: null }
    const href = node.getAttribute('href')
    return { element: node.tagName.toLowerCase(), href }
  }

  const unified = () => Array.from(root.querySelectorAll('[data-menu-item]'))
    .filter(visible)
    .map((node) => {
      const part = (name) => node.querySelector(`[data-menu-part="${name}"]`)
      const state = node.getAttribute('data-menu-state')
      const expanded = node.getAttribute('data-menu-expanded')
      const star = part('star')
      return {
        kind: node.getAttribute('data-menu-item'),
        label: node.getAttribute('data-menu-label') ?? text(part('label') ?? node),
        depth: Number(node.getAttribute('data-menu-depth') ?? 0),
        current: state === 'current',
        ancestor: state === 'ancestor',
        ariaCurrent: Boolean(node.matches('[aria-current]') || node.querySelector('[aria-current]')),
        expanded: expanded === null ? null : expanded === 'true',
        ...link(part('link')),
        star: star ? (star.getAttribute('aria-pressed') === 'true' ? 'on' : 'off') : null,
        menu: Boolean(part('menu')),
        action: Boolean(part('action')),
        badges: ['unread', 'count', 'badge'].map((name) => part(name)).filter(Boolean).map(text),
        box: box(node, part('label')),
      }
    })

  return { drawnBy: 'component', items: unified() }
}

const structureOf = (item) =>
  Object.fromEntries(STRUCTURE_KEYS.map((key) => [key, item[key] ?? null]))

const describe = (item) => `${'  '.repeat(item.depth)}${item.kind} "${item.label}"`

/**
 * The two outlines laid beside each other: a row both hold is a pair, a row
 * only one holds stands alone. Rows are the same row when they are the same
 * kind under the same name, matched in order (a longest common subsequence),
 * so one row added or removed is one entry rather than a shift of every row
 * after it.
 */
const align = (before, after) => {
  const same = (was, is) => was.kind === is.kind && was.label === is.label
  const rows = before.length
  const columns = after.length
  const longest = Array.from({ length: rows + 1 }, () => new Array(columns + 1).fill(0))
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      longest[row][column] = same(before[row], after[column])
        ? longest[row + 1][column + 1] + 1
        : Math.max(longest[row + 1][column], longest[row][column + 1])
    }
  }
  const aligned = []
  let row = 0
  let column = 0
  while (row < rows && column < columns) {
    if (same(before[row], after[column])) {
      aligned.push({ is: after[column], was: before[row] })
      row += 1
      column += 1
    } else if (longest[row + 1][column] >= longest[row][column + 1]) {
      aligned.push({ is: null, was: before[row] })
      row += 1
    } else {
      aligned.push({ is: after[column], was: null })
      column += 1
    }
  }
  for (; row < rows; row += 1) aligned.push({ is: null, was: before[row] })
  for (; column < columns; column += 1) aligned.push({ is: after[column], was: null })
  return aligned
}

/**
 * How two outlines of one menu differ in what they hold. An empty list means
 * the same rows, in the same order, at the same depth, in the same state.
 */
export const compareStructure = (before, after) => {
  const differences = []
  for (const { is, was } of align(before.items, after.items)) {
    if (!was) {
      differences.push(`+ ${describe(is)} was added`)
      continue
    }
    if (!is) {
      differences.push(`- ${describe(was)} is gone`)
      continue
    }
    const left = structureOf(was)
    const right = structureOf(is)
    for (const key of STRUCTURE_KEYS) {
      if (JSON.stringify(left[key]) === JSON.stringify(right[key])) continue
      differences.push(
        `~ ${describe(was)}: ${key} was ${JSON.stringify(left[key])}, is ${JSON.stringify(right[key])}`,
      )
    }
  }
  return differences
}

/** Where each row stood and stands, for the rows both captures hold. */
export const compareGeometry = (before, after) => align(before.items, after.items)
  .filter(({ is, was }) => is && was)
  .map(({ is, was }) => ({
    row: describe(was).trim(),
    font: [was.box.font, is.box.font],
    height: [was.box.height, is.box.height],
    labelX: [was.box.labelX, is.box.labelX],
    shown: [was.box.shown, is.box.shown],
    top: [was.box.y, is.box.y],
    radius: [was.box.radius, is.box.radius],
  }))
