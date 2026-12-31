import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collectDeclaredRouterPaths,
  findDeadPatterns,
  findShadowedPaths,
  SHADOWED_PATHS,
  toSamplePathname,
} from '../../scripts/lint-navigation-surfaces.mjs'
import { surfaceParent, surfaceScreen } from '../src/navigation/surface-lookup'
import { FAMILY_SECTION_IDS } from '../src/navigation/family-sections'
import {
  OUTSIDE_STACK_PATHS,
  SURFACES,
  matchSurface,
} from '../src/navigation/surfaces'

// The registry is total: this reads the real router and runs the real
// classifier over it. `scripts/lint-navigation-surfaces.mjs` asserts the same
// thing textually so the gate also runs in `pnpm lint`, without a TS loader.
const routerPaths: string[] = collectDeclaredRouterPaths()
const classifiedPaths = routerPaths.filter((routerPath) => !OUTSIDE_STACK_PATHS.includes(routerPath))

test('every declared route resolves to a surface row', () => {
  assert.ok(routerPaths.length > 50, 'router paths were not extracted')
  const unclassified = classifiedPaths.filter(
    (routerPath) => matchSurface(toSamplePathname(routerPath)) === null,
  )
  assert.deepEqual(unclassified, [])
})

test('Clients account activity and replies are included from the owning route composition', () => {
  for (const path of ['/comms/dashboard', '/comms/inbox', '/comms/accounts/:id/activity',
    '/comms/accounts/:id/activity/threads/:threadId',
    '/comms/accounts/:id/activity/threads/:threadId/replies/:rootMessageId']) {
    assert.ok(routerPaths.includes(path), `${path} is missing from declared navigation routes`)
  }
})

test('every surface row matches at least one router path (no dead rows)', () => {
  const patterns = SURFACES.map((surface) => surface.pattern)
  const dead = findDeadPatterns(patterns, routerPaths)
  assert.deepEqual(dead.map((pattern) => pattern.source), [])
})

test('a router path matched by more than one surface row is a seeded shadow', () => {
  // `matchSurface` is first-match-wins: a route matched by two rows depends
  // on array order alone. SHADOWED_PATHS in the lint script is the allowlist
  // of intentional ones; this fails if a new overlap appears unseeded, or if
  // a seeded entry no longer overlaps (the list should only shrink).
  const patterns = SURFACES.map((surface) => surface.pattern)
  const outside = new Set(OUTSIDE_STACK_PATHS)
  const shadowed = findShadowedPaths(routerPaths, patterns, outside)
  assert.deepEqual([...shadowed.keys()].sort(), [...SHADOWED_PATHS].sort())
})

// A closed list on purpose: "outside the stack" is where an unclassified route
// would land silently, so each member is named here as well as in the registry.
// Standalone document and embedded-agent windows own no admin stack. Their
// authenticated contents still require the ordinary admitted session.
test('only sign-in, recipient pages, not-found and standalone windows live outside the stack', () => {
  assert.deepEqual(
    routerPaths.filter((routerPath) => OUTSIDE_STACK_PATHS.includes(routerPath)).sort(),
    // The unsubscribe page is a recipient's, reached from an email's footer, so it is unauthenticated too. So
    // is a signup form's hosted page and its outcomes: a visitor reaches them from a link or a QR code.
    [
      '*', '/bootstrap', '/browser-window/:sessionId', '/contact/:formId', '/contact/:formId/:outcome',
      '/documents/:spaceId/:pageId', '/login',
      '/newsletter/subscribe/:formId', '/newsletter/subscribe/:formId/:outcome', '/newsletter/unsubscribe/:token',
      '/shared/:token', '/site-agent/embed/:publicId', '/site-agent/sign-in/:publicId', '/team-archived',
    ],
  )
  // They are outside deliberately: no section, no depth, no Back.
  for (const outside of OUTSIDE_STACK_PATHS) {
    if (outside === '*') continue
    assert.equal(surfaceScreen(outside), null, outside)
  }
})

test('a redirect route is listed but never classifies a screen', () => {
  // Landing and previously generated bookmarks resolve to the owning surface.
  for (const redirect of ['/', '/channels/a/files', '/knowledge-base/pages/page-id', '/admin/organization']) {
    assert.equal(matchSurface(redirect)?.surface.type, 'redirect')
    assert.equal(surfaceScreen(redirect), null)
    assert.equal(surfaceParent(redirect), null)
  }
  assert.deepEqual(
    SURFACES.filter((surface) => surface.type === 'redirect').map((surface) => surface.pattern.source),
    ['^\\/$', '^\\/channels\\/[^/]+\\/files$', '^\\/knowledge-base\\/pages\\/[^/]+$', '^\\/admin\\/organization$'],
  )
  for (const retired of [
    '/work', '/chats', '/workflows', '/settings/tools', '/settings/account', '/agents', '/agents/a1',
    '/admin/advanced/danger', '/apps', '/tokens', '/audit', '/policy', '/ops', '/ops/usage', '/settings/members',
  ]) {
    assert.equal(matchSurface(retired), null, retired)
  }
})

test('every classified screen deeper than its root names the screen Back returns to', () => {
  for (const routerPath of classifiedPaths) {
    const pathname = toSamplePathname(routerPath)
    const screen = surfaceScreen(pathname)
    if (!screen) continue
    if (screen.depth === 0) {
      assert.equal(surfaceParent(pathname), null, `${pathname} is a root and shows the menu`)
      continue
    }
    const parent = surfaceParent(pathname)
    assert.ok(parent, `${pathname} (depth ${screen.depth}) has no Back destination`)
    assert.notEqual(parent?.pathname, pathname, `${pathname} is its own parent`)
    assert.ok(parent?.label, `${pathname} has an unlabelled Back`)
  }
})

test('a parent is itself a classified screen, so Back can never land nowhere', () => {
  for (const surface of SURFACES) {
    if (surface.type === 'redirect' || !surface.parentOf) continue
    const parent = surface.parentOf(['', 'sample-id', 'sample-id', 'sample-id'] as unknown as RegExpMatchArray)
    assert.ok(surfaceScreen(parent.pathname), `${parent.pathname} is not a screen`)
  }
})

test('one section owns each row, and a root exists for every section in use', () => {
  const roots = new Map<string, Set<string>>()
  for (const surface of SURFACES.filter((row) => row.type === 'root')) {
    roots.set(surface.section, (roots.get(surface.section) ?? new Set()).add(surface.root))
  }
  assert.deepEqual(
    [...roots.keys()].sort(),
    ['admin', 'channels', 'comms', 'dev', 'finance', 'knowledge', 'projects', 'search',
      ...FAMILY_SECTION_IDS.map((id) => `family-${id}`)].sort(),
  )
  for (const surface of SURFACES) {
    assert.ok(roots.get(surface.section)?.has(surface.root), String(surface.pattern))
  }
  // Every section has exactly one root but Admin, which carries Your settings
  // too: the section ids are a wire contract with the native shells, so the
  // avatar menu's pages keep the Admin id under a root of their own.
  assert.deepEqual([...roots.get('admin') ?? []].sort(), ['/admin', '/settings'])
  for (const section of ['channels', 'comms', 'knowledge', 'projects', 'search',
    ...FAMILY_SECTION_IDS.map((id) => `family-${id}`)]) {
    assert.equal(roots.get(section)?.size, 1, section)
  }
  for (const surface of SURFACES) {
    const settingsRow = surface.pattern.source.startsWith(String.raw`^\/settings`)
    assert.equal(surface.root === '/settings', settingsRow, String(surface.pattern))
  }
})
