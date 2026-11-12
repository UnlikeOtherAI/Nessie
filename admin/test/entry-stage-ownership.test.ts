import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

/**
 * One waiting surface has one owner. These read the source, because the
 * defect they prevent is structural: a tenth place drawing its own waiting
 * card is how the wait came to change shape from one step to the next.
 */

const src = fileURLToPath(new URL('../src', import.meta.url))
const files = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name)
  return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
})
const sources = files(src).map((path) => ({
  path: relative(src, path).replaceAll('\\', '/'),
  text: readFileSync(path, 'utf8'),
}))
const source = (path: string): string => {
  const found = sources.find((candidate) => candidate.path === path)
  assert.ok(found, path)
  return found.text
}
const importing = (pattern: RegExp): string[] =>
  sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort()
const styles = readFileSync(join(src, 'styles.css'), 'utf8')
/** A rule whose whole selector is `selector`: not the last of a comma-separated list. */
const rule = (selector: string): string => {
  const opening = `\n${selector} {`
  let start = styles.indexOf(opening)
  while (start > 0 && styles[start - 1] === ',') start = styles.indexOf(opening, start + 1)
  assert.ok(start >= 0, selector)
  return styles.slice(start, styles.indexOf('}', start))
}

test('only the entry stage draws the waiting card, and only its provider draws the stage', () => {
  assert.deepEqual(importing(/from '[^']*\/TeamOpeningCard'/), ['components/overlays/EntryStageSurface.tsx'])
  assert.deepEqual(importing(/from '[^']*\/EntryStageSurface'/), ['providers/EntryStageProvider.tsx'])
  assert.deepEqual(importing(/<EntryStageProvider>/), ['providers/AppProvider.tsx'])
})

test('the gates that open a team address leave through the stage', () => {
  // A bare assign or replace would let the card come down, and the shell start
  // again under the switched session, before the browser has gone.
  const gates = ['layouts/tenant/TenantHostGate.tsx', 'layouts/tenant/TenantReturnHandoff.tsx',
    'layouts/tenant/HostedBrowserEntry.tsx', 'layouts/tenant/OrgPortal.tsx',
    'providers/ExternalAuthProvider.tsx', 'providers/useTeamSwitchNavigation.ts']
  for (const path of gates) {
    assert.match(source(path), /useEntryDeparture\(\)/, path)
    assert.doesNotMatch(source(path), /window\.location\.(?:assign|replace)\(/, path)
  }
})

test('the stage sits above every boundary that remounts what waits beneath it', () => {
  const app = source('providers/AppProvider.tsx')
  const order = ['<AuthSessionProvider', '<DesktopWindowFrame', '<EntryStageProvider', '<TenantRouterBootstrap',
    '<TeamOpeningProvider', '<ThemeProvider', '<LocalizationProvider', '<TenantHostGate', '<RouterProvider']
  const positions = order.map((tag) => app.lastIndexOf(tag))
  assert.ok(positions.every((position) => position >= 0), 'every boundary is in the app provider')
  // Written out in the order they nest: the frame keeps the desktop window's
  // controls outside what the stage covers, and a picked team outlives the
  // appearance boundary, which outlives the tenant gate and the router.
  assert.deepEqual([...positions].sort((left, right) => left - right), positions)
  assert.equal(app.match(/<DesktopWindowFrame>/g)?.length, 1, 'one frame, around everything the app draws')
})

test('a document that is leaving neither mounts the shell nor pulls its session back', () => {
  const shell = source('layouts/AdminShellLayout.tsx')
  // Before anything else the shell decides, first-run setup included.
  const leaving = shell.indexOf('if (departing) return null')
  assert.ok(leaving >= 0 && leaving < shell.indexOf('sessionState === \'bootstrap\''))
  const gate = source('layouts/tenant/TenantHostGate.tsx')
  // Before the gate can decide that the session belongs back on this address.
  const guard = gate.indexOf('if (departing) return')
  assert.ok(guard >= 0 && guard < gate.indexOf('tenantTeamSwitchNeeded(me, team) &&'))
})

test('waits above the appearance boundary say nothing in words', () => {
  // The visitor may be signed out, and their language is still being resolved.
  assert.match(source('providers/AppProvider.tsx'), /if \(host\.isLoading\) return <EntryHold wordless \/>/)
  assert.match(source('layouts/AppearancePending.tsx'), /<EntryHold wordless actions=\{signIn\} \/>/)
})

test('the stage is on the layer scale, above every overlay, and paints its own background', () => {
  assert.match(source('navigation/overlay.ts'), /blocking: 80,[\s\S]*entryStage: 90,/)
  const stage = rule('.entry-stage')
  assert.match(stage, /z-index: var\(--layer-entry-stage\);/)
  // Nothing of the screen beneath shows around the card, whatever the viewport does.
  assert.match(stage, /background: var\(--main\);/)
  assert.match(stage, /position: fixed;[\s\S]*inset: 0;/)
  assert.doesNotMatch(styles, /\.entry-stage[^{]*\{[^}]*z-index: \d/)
})

test('the stage leaves the undecorated desktop window its own frame', () => {
  // On the web and on phones the stage itself takes the pointer.
  assert.doesNotMatch(rule('.entry-stage'), /pointer-events/)
  // Inside the frame it does not, so the drag area and resize edges beneath it answer.
  assert.match(rule('.desktop-window-frame .entry-stage'), /position: absolute;[\s\S]*pointer-events: none;/)
  assert.match(rule('.desktop-window-frame .entry-stage .team-opening__card'), /pointer-events: auto;/)
  assert.match(rule('html[data-entry-stage] .desktop-window-frame-controls'),
    /z-index: calc\(var\(--layer-entry-stage\) \+ 1\);/)
  assert.match(rule('.entry-stage[data-leaving=\'true\']'), /pointer-events: none;/)
})

test('the stage and the startup state wear one neutral palette, light or dark with the system', () => {
  const light = styles.indexOf(':root[data-appearance=\'pending\'],\n.entry-stage {')
  assert.ok(light >= 0, 'one rule for both')
  const dark = styles.indexOf(
    '@media (prefers-color-scheme: dark) {\n  :root[data-appearance=\'pending\'],\n  .entry-stage {')
  assert.ok(dark > light)
  for (const token of ['--main', '--panel', '--line', '--tx', '--tx3', '--accent', '--accent-soft', '--on-accent']) {
    assert.ok(styles.slice(light, dark).includes(`${token}:`), `${token} in the light palette`)
    assert.ok(styles.slice(dark, styles.indexOf('}', dark)).includes(`${token}:`), `${token} in the dark palette`)
  }
  // No second palette for the stage further down the sheet.
  assert.equal(styles.match(/\.entry-stage[^{]*\{[^}]*--panel:/g)?.length, 2)
})

test('the first paint is the wordless waiting card, written out in index.html', () => {
  const page = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8')
  const hidden = ' aria-hidden="true"'
  const expected = '<div id="root"><div class="entry-stage"><div class="team-opening">'
    + '<section class="team-opening__card">'
    + `<span class="team-opening__mark"${hidden}></span>`
    + `<span class="team-opening__name team-opening__pending"${hidden}></span>`
    + `<span class="team-opening__message team-opening__pending"${hidden}></span>`
    + `<span class="team-opening__progress"${hidden}></span>`
    + '</section></div></div></div>'
  // test/entry-card-render.test.ts holds the stage's own markup to this.
  assert.ok(page.includes(expected))
  assert.ok(page.indexOf('<script src="/boot-theme.js">') < page.indexOf(expected), 'the palette is chosen first')
})
