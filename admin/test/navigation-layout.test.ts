import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { deriveNavigationLayout } from '../src/navigation/layout'
import { surfaceScreen, surfaceSeedChain } from '../src/navigation/surface-lookup'
import {
  advancePhoneNavigationStack,
  createPhoneNavigationStack,
} from '../src/layouts/admin-shell/phone-navigation-stack'
import { getPhoneNavigationDirection } from '../src/navigation/phone-navigation'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the web decides by the md band alone', () => {
  const web = { reactNativeWebView: false, largePhoneLandscape: false, tabletMin: true }
  assert.equal(deriveNavigationLayout({ ...web, narrow: true }), 'single')
  assert.equal(deriveNavigationLayout({ ...web, narrow: false }), 'split')
})

test('the native shell decides by its named form factor, never by width alone', () => {
  const native = { reactNativeWebView: true, narrow: false }
  // A phone stays one stack however wide it reports.
  assert.equal(deriveNavigationLayout({ ...native, tabletMin: false, largePhoneLandscape: false }), 'single')
  assert.equal(deriveNavigationLayout({
    ...native, tabletMin: true, largePhoneLandscape: false, nativePhoneStack: true,
  }), 'single')
  // An iPad keeps its pinned column; squeezed into a narrow Split View it
  // drops to one stack.
  assert.equal(deriveNavigationLayout({ ...native, tabletMin: true, largePhoneLandscape: false }), 'split')
  assert.equal(
    deriveNavigationLayout({ ...native, narrow: true, tabletMin: false, largePhoneLandscape: false }),
    'single',
  )
  // An unfolded iPhone in landscape gets adjacent columns while it lasts.
  assert.equal(deriveNavigationLayout({ ...native, tabletMin: false, largePhoneLandscape: true }), 'split')
  for (const tabletMin of [true, false]) {
    const turned = { ...native, tabletMin, largePhoneLandscape: true }
    assert.equal(deriveNavigationLayout({ ...turned, nativePhoneStack: true }), 'single')
    assert.equal(deriveNavigationLayout({ ...turned, nativePhoneStack: false }), 'split')
  }
})

test('usePhoneLayout is only the single-layout reading of the one decision', () => {
  const shell = source('../src/navigation/mobile-shell.ts')
  assert.match(shell, /export const usePhoneLayout = \(\): boolean => useNavigationLayout\(\) === 'single'/)
  assert.match(shell, /deriveNavigationLayout\(\{/)
  const layout = source('../src/layouts/AdminShellLayout.tsx')
  assert.match(layout, /const navigationLayout = useNavigationLayout\(\)/)
  assert.match(layout, /data-navigation=\{navigationLayout\}/)
})

test('on split, a root shares the stack floor with its details and in-parent nested rows collapse', () => {
  // The list column is the root, so a root and a detail are the same depth.
  assert.equal(surfaceScreen('/channels', 'split')?.depth, 1)
  assert.equal(surfaceScreen('/channels/c1', 'split')?.depth, 1)
  assert.equal(surfaceScreen('/channels', 'single')?.depth, 0)
  // The conversation renders its own info chain and reply thread on split.
  for (const nested of [
    '/channels/c1/info',
    '/channels/c1/info/members',
    '/channels/c1/info/members/add',
    '/channels/c1/threads/t1/replies/m1',
  ]) {
    assert.deepEqual(surfaceScreen(nested, 'split'), surfaceScreen('/channels/c1', 'split'), nested)
    assert.equal(surfaceScreen(nested, 'single')?.depth >= 2, true, nested)
  }
  // A nested screen with its own page still pushes inside the column. A status
  // joined them when it became its own route component: it used to be drawn by
  // the list page in a second column, which is what `splitInline` is for.
  assert.equal(surfaceScreen('/settings/status/s1', 'split')?.depth, 2)
  assert.equal(surfaceScreen('/admin/agents/a1', 'split')?.depth, 2)
  assert.equal(surfaceScreen('/admin/apps/slack', 'split')?.depth, 2)
})

test('on split, root → detail swaps in place and detail → nested pushes inside the column', () => {
  const root = createPhoneNavigationStack('/channels', 'root', 'split')
  const detail = advancePhoneNavigationStack(root, '/channels/c1', 'c1', 'split')
  assert.equal(detail.entries.length, 1, 'nothing is retained beneath a detail on split')
  assert.equal(getPhoneNavigationDirection('/channels', '/channels/c1', 'split'), null)
  assert.equal(getPhoneNavigationDirection('/channels/c1', '/channels/c1/info', 'split'), null)

  const agents = createPhoneNavigationStack('/admin/agents', 'agents', 'split')
  const agent = advancePhoneNavigationStack(agents, '/admin/agents/a1', 'a1', 'split')
  assert.equal(agent.entries.length, 2)
  assert.equal(agent.currentIndex, 1)
  assert.equal(getPhoneNavigationDirection('/admin/agents', '/admin/agents/a1', 'split'), 'forward')
  assert.equal(getPhoneNavigationDirection('/admin/agents/a1', '/admin/agents', 'split'), 'back')
  // The same routes on a phone keep their declared shape.
  assert.equal(getPhoneNavigationDirection('/channels', '/channels/c1'), 'forward')
})

test('a Docs agent home selects in place on split and pushes over Agents on a phone', () => {
  const agentHome = '/knowledge-base/agents/a1'
  const agentDocument = `${agentHome}/items/d1`
  // The Finder composes the agent beside the tree or columns on split, so
  // every Docs destination stays on one floor and nothing slides.
  for (const from of [
    '/knowledge-base',
    '/knowledge-base/agents',
    '/knowledge-base/latest',
    '/knowledge-base/spaces/s1',
    '/knowledge-base/spaces/s1/items/f1',
    '/knowledge-base/agents/a2',
  ]) {
    assert.equal(getPhoneNavigationDirection(from, agentHome, 'split'), null, `${from} → agent`)
    assert.equal(getPhoneNavigationDirection(agentHome, from, 'split'), null, `agent → ${from}`)
    assert.equal(getPhoneNavigationDirection(from, agentDocument, 'split'), null, `${from} → document`)
  }
  assert.deepEqual(surfaceScreen(agentHome, 'split'), surfaceScreen('/knowledge-base/agents', 'split'))
  assert.deepEqual(surfaceScreen(agentDocument, 'split'), surfaceScreen('/knowledge-base/agents', 'split'))
  assert.deepEqual(surfaceSeedChain(agentHome, 'split'), [], 'no second Finder is seeded beneath it')
  const root = createPhoneNavigationStack('/knowledge-base', 'root', 'split')
  const opened = advancePhoneNavigationStack(root, agentHome, 'agent', 'split')
  assert.equal(opened.entries.length, 1, 'opening an agent keeps one Docs layer')
  assert.equal(opened.entries[0]?.layerKey, root.entries[0]?.layerKey, 'the mounted Finder is kept')

  // A phone keeps its pushed ancestry: Docs → Agents → agent.
  assert.equal(surfaceScreen(agentHome, 'single')?.depth, 2)
  assert.equal(getPhoneNavigationDirection('/knowledge-base/agents', agentHome), 'forward')
  assert.equal(getPhoneNavigationDirection(agentHome, '/knowledge-base/agents'), 'back')
  assert.deepEqual(surfaceSeedChain(agentHome), ['/knowledge-base/agents', '/knowledge-base'])
})

test('the shell mounts the split stack in its detail column with no edge swipe', () => {
  const layout = source('../src/layouts/AdminShellLayout.tsx')
  // Frozen only beneath an iPad shell's native conversation; every other split layout runs it live.
  const mounted = [
    String.raw`<PhoneNavigationViewport frozen=\{splitStack && showNativeChat && !androidPage\} layout="split"`,
    String.raw`pathname=\{shell\.pathname\} seed=\{seedScreen\}>`,
  ].join(String.raw`\s+`)
  assert.match(layout, new RegExp(mounted))
  // Android needs a live fallback until this exact history entry has rendered.
  assert.match(
    layout,
    /showWebDetail = androidPage && showNativeChat\s*\? paintedAndroidRoute !== location\.key\s*:\s*!splitStack/,
  )
  assert.match(layout, /!keepWebStack && \(!androidPage \|\| paintedAndroidRoute === location\.key\) \? null/)
  const viewport = source('../src/layouts/admin-shell/PhoneNavigationViewport.tsx')
  assert.match(viewport, /enabled: layout === 'single' &&/)
})

test('a cold start seeds the parent chain beneath the landed route, nearest first', () => {
  // Details' People is Details itself, so it seeds the conversation; adding
  // people seeds People beneath it.
  assert.deepEqual(surfaceSeedChain('/channels/c1/info/members'), ['/channels/c1', '/channels'])
  assert.deepEqual(
    surfaceSeedChain('/channels/c1/info/members/add'),
    ['/channels/c1/info/members', '/channels/c1', '/channels'],
  )
  // A board's settings are reached from three places (`parent: 'origin'`), so
  // a cold start seeds the declared Settings fallback.
  assert.deepEqual(surfaceSeedChain('/projects/p1/boards/b1/settings'), ['/projects/p1/settings', '/projects'])
  assert.deepEqual(surfaceSeedChain('/admin/agents/a1'), ['/admin/agents', '/admin'])
  // A dashboard is `parent: 'origin'` — reached from the project's Overview as
  // well as its Dashboards list — so a cold start seeds its list fallback
  // and the ledger supplies the real predecessor. It used to be a Knowledge
  // page seeding ['/dashboards', '/knowledge-base']; the Back *fallback* it
  // names on a cold link is asserted in phone-navigation-routes.test.ts.
  assert.deepEqual(surfaceSeedChain('/projects/p1/dashboards/d1'), ['/projects/p1/dashboards', '/projects'])
  assert.deepEqual(surfaceSeedChain('/channels'), [], 'a root seeds nothing')
  // An origin screen's real predecessor is unknowable on a cold link: it
  // seeds only its section root.
  assert.deepEqual(surfaceSeedChain('/alerts'), ['/admin'])
  // A Your settings page is the same: its root is the Your settings list.
  assert.deepEqual(surfaceSeedChain('/settings/profile'), ['/settings'])
  assert.deepEqual(surfaceSeedChain('/admin/usage'), ['/admin'])
  // On split a root shares the floor with its details, so only strictly
  // shallower screens are seeded.
  assert.deepEqual(surfaceSeedChain('/admin/agents/a1', 'split'), ['/admin/agents'])
  assert.deepEqual(surfaceSeedChain('/channels/c1', 'split'), [])
  assert.deepEqual(surfaceSeedChain('/channels/c1/info', 'split'), [])
})

test('a cold origin compose seeds its account fallback ancestry', () => {
  assert.deepEqual(surfaceSeedChain('/mail/gmail/account/compose'), ['/mail/gmail/account', '/mail', '/comms'])
})

test('a cold Clients record seeds its declared objects list fallback', () => {
  assert.deepEqual(surfaceSeedChain('/comms/records/hubspot/account/contact/record'),
    ['/comms/objects/hubspot/account/contact', '/comms'])
})
