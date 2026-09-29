// What a menu holds, read off the page as a list: one entry per header, row,
// heading and note, in the order they are drawn.
//
// Two captures of one menu are compared through this list rather than through
// their pixels. Spacing and type are meant to change; what a menu holds, how
// deep each row sits, which row is current, what is open, and which controls a
// row carries are not. `STRUCTURE_KEYS` are the fields that must match;
// everything under `box` is measured for the report and never compared.
//
// A menu drawn by the shared component says what it is through `data-menu-*`
// attributes. A menu drawn the old way is read through the class names it has
// always had. Both come out in the same shape.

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

  const DEPTH_WRAPPERS
    = '.sidebar-project-children, .sidebar-agent-children, .sidebar-tree-depth, .sidebar-icon-children'
  const BADGES = '.sidebar-unread-count, .tabular-nums, [class*="rounded-full"]'
  const NOT_LABEL = [
    BADGES, '.sidebar-row-star', '.admin-sidebar-more', '.sidebar-row-symbol', '.sr-only',
    '[aria-hidden="true"]', 'img', 'svg', '.finder-row-trailing', '.finder-row-icon',
  ].join(', ')

  const SHORTENED = '.group-dm-sidebar-label[aria-label], [data-middle-truncate][aria-label]'

  const legacyLabel = (node) => {
    // A channel's, a group's or a file's name is shortened to the width it is
    // given; its whole name is on the element.
    const named = node.querySelector(SHORTENED)
    if (named) return named.getAttribute('aria-label')
    const title = node.querySelector('.finder-row-title, .sidebar-menu-section-title')
    if (title) return text(title)
    const copy = node.cloneNode(true)
    for (const extra of copy.querySelectorAll(NOT_LABEL)) extra.remove()
    return text(copy)
  }

  const legacyExpanded = (node) => {
    const own = [node, ...node.querySelectorAll('[aria-expanded]')]
      .find((candidate) => candidate.hasAttribute('aria-expanded')
        && !candidate.hasAttribute('aria-haspopup'))
    if (own) return own.getAttribute('aria-expanded') === 'true'
    // An agent's disclosure stands beside its row, not inside it.
    const beside = node.parentElement?.querySelector(':scope > .sidebar-agent-disclosure')
    if (beside) return beside.getAttribute('aria-expanded') === 'true'
    // Documents draws the chevron as decoration; its turn is the only sign.
    const chevron = node.querySelector('svg.transition-transform')
    return chevron ? !chevron.classList.contains('-rotate-90') : null
  }

  // Clients writes its title as a plain element of its own.
  const TITLE = 'nav > div.uppercase'

  const legacyKind = (node) => {
    if (node.matches(`.admin-sec-hdr, ${TITLE}`)) return 'header'
    if (node.matches('.sidebar-submenu-heading')) return 'heading'
    if (node.matches('.admin-sb-empty')) return 'note'
    if (node.matches('button.admin-sb-item[aria-expanded]')) return 'fold'
    return 'row'
  }

  const legacy = () => Array.from(root.querySelectorAll(
    `.admin-sec-hdr, .admin-sb-item, .finder-row, .sidebar-submenu-heading, ${TITLE}`,
  ))
    .filter(visible)
    .map((node) => {
      const kind = legacyKind(node)
      const wrappers = []
      for (let up = node.parentElement; up && up !== root; up = up.parentElement) {
        if (up.matches(DEPTH_WRAPPERS)) wrappers.push(up)
      }
      const classDepth = node.classList.contains('sidebar-grandchild')
        ? 2
        : node.classList.contains('sidebar-child') ? 1 : 0
      const control = node.matches('a, button')
        ? node
        : node.querySelector('.sidebar-project-link')
      const star = node.querySelector('.sidebar-row-star')
      const headerAction = kind === 'header'
        ? node.parentElement?.querySelector(':scope > .admin-sidebar-plus')
        : null
      const labelNode = node.querySelector(
        `${SHORTENED}, .finder-row-title, .sidebar-menu-section-title, .truncate`,
      )
      return {
        kind,
        label: legacyLabel(node),
        depth: Math.max(classDepth, wrappers.length),
        current: node.classList.contains('active') || node.getAttribute('aria-selected') === 'true',
        ancestor: node.classList.contains('active-parent'),
        ariaCurrent: Boolean(node.matches('[aria-current]') || node.querySelector('[aria-current]')),
        expanded: kind === 'heading' || kind === 'note' ? null : legacyExpanded(node),
        ...(kind === 'row' ? link(control) : { element: null, href: null }),
        star: star ? (text(star).includes('★') ? 'on' : 'off') : null,
        menu: Boolean(node.querySelector('[aria-haspopup="menu"]')),
        action: Boolean(headerAction || node.querySelector(
          '.admin-sidebar-more:not(.sidebar-project-disclosure):not([aria-haspopup])',
        )),
        badges: Array.from(node.querySelectorAll(BADGES))
          .map(text)
          .filter((value) => /^\d/u.test(value)),
        box: box(node, labelNode),
      }
    })

  return root.matches('[data-sidebar-menu]') || root.querySelector('[data-sidebar-menu]')
    ? { drawnBy: 'component', items: unified() }
    : { drawnBy: 'surface', items: legacy() }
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
