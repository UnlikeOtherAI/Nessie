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
const importing = (pattern: RegExp): string[] =>
  sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort()

test('only the entry stage draws the waiting card', () => {
  assert.deepEqual(importing(/from '[^']*\/TeamOpeningCard'/), ['layouts/entry/EntryStage.tsx'])
})

test('every document that leaves for a team address leaves through the stage', () => {
  // A bare assign or replace would let the card come down, and the shell start
  // again under the switched session, before the browser has gone.
  const departing = ['layouts/tenant/', 'layouts/admin-shell/', 'providers/ExternalAuthProvider',
    'providers/useTeamSwitchNavigation', 'pages/login/']
  const leaving = sources.filter(({ path }) => departing.some((prefix) => path.startsWith(prefix)))
  const bare = leaving
    .filter(({ text }) => /window\.location\.(assign|replace)\(/.test(text))
    .map(({ path }) => path)
  assert.deepEqual(bare, [])
  for (const path of ['layouts/tenant/TenantHostGate.tsx', 'layouts/tenant/TenantReturnHandoff.tsx',
    'layouts/tenant/HostedBrowserEntry.tsx', 'layouts/tenant/OrgPortal.tsx',
    'providers/ExternalAuthProvider.tsx', 'providers/useTeamSwitchNavigation.ts']) {
    assert.match(sources.find((source) => source.path === path)?.text ?? '', /useEntryDeparture\(\)/, path)
  }
})

test('the stage sits above every boundary that remounts what waits beneath it', () => {
  const app = sources.find(({ path }) => path === 'providers/AppProvider.tsx')!.text
  const order = ['<AuthSessionProvider', '<DesktopWindowFrame', '<EntryStageProvider', '<TenantRouterBootstrap',
    '<TeamOpeningProvider', '<ThemeProvider', '<LocalizationProvider', '<TenantHostGate', '<RouterProvider']
  const positions = order.map((tag) => app.lastIndexOf(tag))
  assert.ok(positions.every((position) => position >= 0), 'every boundary is in the app provider')
  // Written out in the order they nest: the frame keeps the desktop window's
  // controls outside what the stage covers, and an opening attempt outlives
  // the appearance boundary, which outlives the tenant gate and the router.
  assert.deepEqual([...positions].sort((left, right) => left - right), positions)
  assert.equal(app.match(/<DesktopWindowFrame>/g)?.length, 1, 'one frame, around everything the app draws')
})

test('a document that is leaving neither mounts the shell nor pulls its session back', () => {
  const shell = sources.find(({ path }) => path === 'layouts/AdminShellLayout.tsx')!.text
  assert.match(shell, /const departing = useEntryDeparting\(\);[\s\S]*?if \(departing\) return null;/)
  // Before anything else the shell decides, first-run setup included.
  assert.ok(shell.indexOf('if (departing) return null;') < shell.indexOf('sessionState === \'bootstrap\''))
  const gate = sources.find(({ path }) => path === 'layouts/tenant/TenantHostGate.tsx')!.text
  assert.match(gate, /if \(departing\) return\n\s+if \(recoveryHref \|\| !team\) return/)
})

test('the stage leaves the undecorated desktop window its own frame', () => {
  const styles = readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8')
  const rule = (selector: string): string => {
    const start = styles.indexOf(`\n${selector} {`)
    assert.ok(start >= 0, selector)
    return styles.slice(start, styles.indexOf('}', start))
  }
  // On the web and on phones the stage itself takes the pointer.
  assert.doesNotMatch(rule('.entry-stage'), /pointer-events/)
  // Inside the frame it does not, so the drag area and resize edges beneath it answer.
  assert.match(rule('.desktop-window-frame .entry-stage'), /position: absolute;[\s\S]*pointer-events: none;/)
  assert.match(rule('.desktop-window-frame .entry-stage .team-opening__card'), /pointer-events: auto;/)
  assert.match(rule('html[data-entry-stage] .desktop-window-frame-controls'), /z-index: 9001;/)
  assert.match(rule('.entry-stage[data-leaving=\'true\']'), /pointer-events: none;/)
})
