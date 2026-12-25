import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { toPublishedBar } from '../src/components/shared/screen-bar-actions'
import { catalogs } from './support/catalogs.js'

const source = (path: string): string =>
  readFileSync(isAbsolute(path) ? path : fileURLToPath(new URL(path, import.meta.url)), 'utf8')
    .replaceAll('\r\n', '\n')

const srcDir = fileURLToPath(new URL('../src', import.meta.url))

const walk = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = `${directory}/${entry.name}`
    if (entry.isDirectory()) return walk(full)
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [full] : []
  })

// The object literal a call site writes for one header action. Anchored on
// `priority`, which every action carries and nothing else in these files does
// at the top level of an object.
const actionLiterals = (contents: string): string[] => {
  const lines = contents.split('\n')
  return lines.flatMap((line, index) => {
    if (!/^\s*priority: \d+,?$/.test(line)) return []
    let depth = 0
    let start = index
    outer: for (let cursor = index; cursor >= 0; cursor -= 1) {
      const text = lines[cursor] ?? ''
      for (let column = text.length - 1; column >= 0; column -= 1) {
        if (text[column] === '}') depth += 1
        else if (text[column] === '{') {
          if (depth === 0) { start = cursor; break outer }
          depth -= 1
        }
      }
    }
    depth = 0
    let end = index
    outer2: for (let cursor = start; cursor < lines.length; cursor += 1) {
      const text = lines[cursor] ?? ''
      for (let column = cursor === start ? text.indexOf('{') : 0; column < text.length; column += 1) {
        if (text[column] === '{') depth += 1
        else if (text[column] === '}') {
          depth -= 1
          if (depth === 0) { end = cursor; break outer2 }
        }
      }
    }
    return [lines.slice(start, end + 1).join(' ')]
  })
}

// A page-header action is styled by the role it declares, and the role has to
// be a name a stylesheet can reach. Spelt as colour utilities at the call
// site, the header's hover rule had nothing to attach to, so a whole row of
// controls answered a pointer with nothing while its stylesheet rule sat dead.
test('page-header actions carry their role as a class the stylesheet owns', () => {
  const header = source('../src/components/shared/ResponsivePageHeader.tsx')
  const styles = source('../src/styles.css')

  for (const role of ['primary', 'selected', 'secondary', 'open']) {
    assert.match(header, new RegExp(`admin-page-action-${role}`))
    assert.match(styles, new RegExp(`\\.admin-page-action-${role}[,\\s:{]`))
  }
  // Colour belongs to the stylesheet; the utilities left here own the box.
  assert.doesNotMatch(header, /bg-\[color:var\(--accent\)\]/)
  assert.doesNotMatch(header, /hover:(?:bg-|opacity-|text-)/)
  assert.match(header, /action\.fixedWidth \? \{ width: action\.fixedWidth, flexShrink: 0 \}/)

  assert.match(
    styles,
    /\.admin-page-action-primary \{[^}]*background: var\(--accent\);[^}]*color: var\(--on-accent\)/,
  )
  assert.match(
    styles,
    /\.admin-page-action-secondary \{[^}]*border-color: var\(--sep\);[^}]*background: var\(--overlay-weak\)/,
  )
  // A hover that also matched a disabled control would repaint the one cue
  // saying the action cannot be pressed, exactly when the pointer arrives —
  // these rules are unlayered and beat the `opacity-50` utility.
  const withoutComments = styles.replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const rules = withoutComments
    .split('\n\n')
    .filter((chunk) => /^\.admin-page-action[^\n]*:(?:hover|focus-visible)/m.test(chunk))
  assert.ok(rules.length >= 3, 'expected hover/focus rules for each action role')
  for (const rule of rules) {
    for (const selector of rule.split('{')[0]?.split(',') ?? []) {
      if (!/:(?:hover|focus-visible)/.test(selector)) continue
      assert.match(selector, /:not\(:disabled\)/)
    }
  }
})

test('stateful page-header actions keep their declared width in the live and measured controls', () => {
  const header = source('../src/components/shared/ResponsivePageHeader.tsx')
  const actionTypes = source('../src/components/shared/page-header-action-types.ts')

  assert.match(actionTypes, /fixedWidth\?: string/)
  assert.match(header, /style=\{actionStyle\(action\)\}/)
  assert.match(header, /renderAction\(action, true\)/)
})

test('a header that offers a creation names a primary action', () => {
  const offenders: string[] = []
  for (const file of walk(srcDir)) {
    const contents = source(file)
    const literals = actionLiterals(contents)
    if (literals.length === 0) continue
    const namespace = /useTranslation\('([^']+)'\)/.exec(contents)?.[1]
    const creates = literals.filter(
      (literal) => {
        if (/kind: 'menu'/.test(literal)) return false
        const translatedKey = /label: t\('([^']+)'\)/.exec(literal)?.[1]
        if (namespace && translatedKey) {
          let copy: unknown = catalogs['en-GB'][namespace as keyof typeof catalogs['en-GB']]
          for (const segment of translatedKey.split('.')) {
            if (typeof copy !== 'object' || copy === null || !(segment in copy)) return false
            copy = (copy as Record<string, unknown>)[segment]
          }
          return typeof copy === 'string' && /^(New |Add |Create )/.test(copy)
        }
        return /label: (?:'|`)(New |Add |Create )/.test(literal)
      },
    )
    if (creates.length === 0) continue
    if (!literals.some((literal) => /\bprimary:/.test(literal))) {
      offenders.push(`${file}: offers ${creates.length} creation(s) and no primary action`)
    }
    // A label that draws its own mark ("+ Add widget") stopped making sense
    // the moment the action became a real button with an icon slot.
    for (const literal of creates) {
      if (/label: (?:'|`)\+/.test(literal)) offenders.push(`${file}: a label draws its own +`)
    }
  }
  assert.deepEqual(offenders, [])
})

test('separators and notes travel as non-interactive menu entries', () => {
  // A separator is a hairline and a note is a footnote: neither carries an
  // `onSelect`, and the native phone bar must not publish them as pressable
  // rows. The sync row's `detail` rides its row's label rather than becoming
  // a row of its own.
  const published = toPublishedBar({ title: 'Board', leading: null, onBack: null, navigate: () => undefined, actions: [
    {
      id: 'configure',
      items: [
        {
          detail: 'Linear KiloMayo · synced 5 min ago · every 5 min',
          id: 'sync',
          label: 'Sync',
          onSelect: () => undefined,
        },
        { id: 'after-sync', kind: 'separator' },
        { id: 'cards', label: 'Cards', onSelect: () => undefined },
        {
          id: 'footnote',
          kind: 'note',
          label: 'Showing the 500 most recently updated cards.',
        },
      ],
      kind: 'menu',
      label: 'Configure',
      priority: 60,
    },
  ] })
  const action = published.bar.items[0]
  assert.deepEqual(action?.kind === 'menu' ? action.entries.map((item) => item.id) : [],
    ['sync', 'after-sync', 'cards', 'footnote'])
  // A stale native snapshot can still name a dropped row's id; that press is
  // a no-op, never a crash and never another row's action.
  assert.doesNotThrow(() => published.handlers.configure?.('after-sync'))
  assert.doesNotThrow(() => published.handlers.configure?.('footnote'))
})

test('non-interactive rows render without the menuitem role or a press', () => {
  const menu = source('../src/components/shared/PageHeaderMenu.tsx')
  // The keyboard walk and the screen reader stop on `[role^="menuitem"]`;
  // a separator is `role="separator"` and a note carries no role at all, so
  // neither can be focused or announced as a choice.
  assert.match(menu, /item\.kind === 'separator'/)
  assert.match(menu, /role="separator"/)
  assert.match(menu, /item\.kind === 'note'/)
  const noteBranch = menu.slice(
    menu.indexOf("item.kind === 'note'"),
    menu.indexOf('const disabled'),
  )
  assert.doesNotMatch(noteBranch, /menuitem|onSelect|onClick/, 'a note offers no press')
})

// The bar's geometry is a set of tokens consumed by the one header component,
// so rescaling it is a one-line edit — and the pointer, not a breakpoint,
// decides which values the tokens hold. A hard-coded height back in the
// component, or a compact bar shipped to a coarse pointer, is the regression
// this pins.
test('the header geometry is tokenised and split by pointer', () => {
  const header = source('../src/components/shared/ResponsivePageHeader.tsx')
  const styles = source('../src/styles.css')

  // The component consumes the tokens and states no geometry of its own.
  for (const token of [
    '--page-header-height',
    '--page-header-gap',
    '--page-header-action-height',
    '--page-header-toggle-height',
  ]) {
    assert.match(header, new RegExp(`var\\(${token}\\)`), `header consumes ${token}`)
    assert.match(styles, new RegExp(`:root \\{[\\s\\S]*${token}:`), `styles declare ${token}`)
  }
  assert.doesNotMatch(header, /h-\[50px\]|\bh-11\b|\bw-11\b|\bh-8\b/)

  // A compact action is a square at whatever the action height is.
  assert.match(header, /w-\[var\(--page-header-action-height\)\]/)

  // The font-size lives on the unlayered rule, where it beats the
  // `button { font: inherit }` reset — a `text-*` utility on the element is
  // silently ignored.
  assert.match(styles, /\.admin-page-action \{[^}]*font-size: var\(--page-header-action-font-size\)/)
  // A menu row is a button too, so its size cannot live on a utility either —
  // rows that rendered at body size were larger than the trigger that opened
  // them. Same token: the header is one scale.
  assert.match(styles, /\.admin-page-menu-row \{[^}]*font-size: var\(--page-header-action-font-size\)/)
  const menuSource = source('../src/components/shared/PageHeaderMenu.tsx')
  const rowClass = menuSource.match(/const className = \[([\s\S]*?)\]\.join\(' '\)/)?.[1]
  assert.ok(rowClass, 'the menu defines a shared row class for buttons and links')
  assert.match(rowClass, /\badmin-page-menu-row\b/)
  assert.doesNotMatch(rowClass, /\btext-xs\b/, 'the row inherits its token size independently of the badge')
  assert.doesNotMatch(header, /admin-page-action inline-flex[^']*text-xs/)

  // The compact geometry is the fine-pointer case; a coarse pointer restores
  // the touch geometry, so a finger still gets its 44px target.
  const coarse = styles.match(/@media \(pointer: coarse\) \{\s*:root \{([^}]*)\}/)
  assert.ok(coarse, 'a (pointer: coarse) block re-declares the header tokens')
  assert.match(coarse[1] ?? '', /--page-header-action-height: 48px/)
  // The bar is DERIVED from the action height plus a gutter, so a pointer only
  // ever restates the action height. A literal bar height here would let an
  // action come within a hair of the rule under it again.
  assert.doesNotMatch(
    coarse[1] ?? '',
    /--page-header-height:/,
    'the coarse block does not restate the bar height; it derives',
  )
  assert.match(styles, /--page-header-action-gutter: 6px/)
  assert.match(
    styles,
    /--page-header-height: calc\(\s*var\(--page-header-action-height\) \+ 2 \* var\(--page-header-action-gutter\)/,
  )

  // A `custom` action draws its own markup, so it takes the action height from
  // the same token rather than whatever box its own classes imply.
  assert.match(styles, /\.admin-page-custom-action \{[^}]*height: var\(--page-header-action-height\)/)
  // Scoped to the TRIGGER, which is the part that stands in the header's action
  // row. The rows and the search field inside the popover are a list a finger
  // picks from, so they keep their own 44px targets — an assertion over the
  // whole file would forbid exactly the heights that ought to stay.
  const filter = source('../src/components/features/projects/kanban/BoardAssigneeFilter.tsx')
  const triggerStart = filter.indexOf("aria-label={t('board.assigneeFilter.label')}")
  assert.ok(triggerStart > -1, 'the filter trigger is findable')
  const trigger = filter.slice(triggerStart, filter.indexOf('onClick', triggerStart))
  assert.match(trigger, /admin-page-custom-action/)
  assert.doesNotMatch(
    trigger,
    /min-h-11|h-11|w-11/,
    'the trigger takes its height from the token, never a hard-coded 44px box',
  )
})


test('trailing assistant actions follow shell controls without losing their responsive policy or handler', () => {
  let opened = false
  const published = toPublishedBar({ title: 'Inbox', leading: null, onBack: null, navigate: () => undefined,
    actions: [
      { id: 'assistant', label: 'Chat', trailing: true, priority: 0, onSelect: () => { opened = true } },
      { id: 'create', label: 'New item', priority: 100, primary: true, onSelect: () => undefined },
    ],
  }, { items: [{ id: 'alerts', kind: 'button', label: 'Alerts', accessibilityLabel: null, icon: 'bell',
    priority: 50, collapse: 'auto', primary: false, disabled: false, selected: false, tone: null, badge: null, submit: false }],
  handlers: { alerts: () => undefined } })
  assert.deepEqual(published.bar.items.map((item) => item.id), ['create', 'alerts', 'assistant'])
  assert.equal(published.bar.items.at(-1)?.collapse, 'auto')
  assert.equal(published.bar.items.at(-1)?.priority, 0)
  published.handlers.assistant?.()
  assert.equal(opened, true)
})

test('ResponsivePageHeader never renders an unlabelled ellipsis measurement button and labels overflow triggers', () => {
  const header = source('../src/components/shared/ResponsivePageHeader.tsx')
  // Measurement mirrors live inside inert hidden containers and use non-button
  // placeholders for the ellipsis trigger so no unlabelled <button> leaks into DOM.
  assert.doesNotMatch(header, /ref=\{moreMeasureRef\}>\s*<button\b/)
  assert.match(header, /ref=\{moreMeasureRef\}>\s*<span\b/)
  assert.match(header,
    /aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden" inert/)
  assert.match(header, /tabIndex=\{measuring \? -1 : undefined\}/)
  assert.match(header, /action\.icon === 'ellipsis' \? t\('header\.moreActions'\) : ''/)
})
