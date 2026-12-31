import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DECLARED_ROUTER_FILES, FAMILY_ROUTER_FILES } from '../../scripts/lint-navigation-surfaces.mjs'

/**
 * Route-level code splitting gate
 * (docs/plans/2026-09-05-admin-architecture-review/audit/05-pages-routing.md F1,
 * audit/09-boundary-errors-tests.md F5).
 *
 * The declared router modules statically import only the pages a session needs before the
 * shell can even decide where to send it: the auth gate (`LoginRoute`,
 * `BootstrapPage`; the provider callback completes on `LoginRoute`), the catch-all
 * (`NotFoundPage`) and the router's error screen (`RouteErrorPage`, which must
 * explain a lazy screen whose file a deploy removed and so cannot itself be
 * lazy). Everything else is `React.lazy`, routed through the
 * router's one Suspense boundary (fallback: the shared
 * `Skeleton` primitive, never a second `<h1>` — docs/navigation/verification-
 * and-settle.md §12, §3). That includes `ChannelsPage`, the screen almost
 * every session lands on: it is lazy like the rest, and its code is asked for
 * ahead of its route instead (docs/standards/admin/first-load.md).
 * This walks the declared router modules as text and holds
 * both lists exact in both directions: the eager set can only shrink on
 * purpose, and a new lazy route must go through `lazyElement`.
 *
 * A family section's route module (`admin/src/family/<section>/routes.tsx`)
 * is the one exception to the single lazy-page file: it declares its own pages
 * with `lazy()`, from its own folder's `index`, so a section is one folder.
 *
 * `RootLayout` and `AdminShellLayout` are eager too, but they live under
 * `./layouts/`, not `./pages/`, so they are out of this file's `./pages/...`
 * scope — they are covered instead by the "direct JSX element" checks below.
 */

const readRepo = (file: string): string =>
  readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const familyFiles = new Set<string>(FAMILY_ROUTER_FILES)
const routerSources: string[] = DECLARED_ROUTER_FILES.map(readRepo)
const source = routerSources.join('\n')
const familySources = FAMILY_ROUTER_FILES.map((file: string) => ({ file, text: readRepo(file) }))

// The `lazy()` declarations themselves live beside the router rather than in
// it: the route table is what a person opens `router.tsx` for. Both halves are
// still held against each other below — a name may be declared there only if
// the router mounts it through `lazyElement`, and vice versa.
const LAZY_PAGES_PATH = new URL('../src/router-lazy-pages.ts', import.meta.url)
const lazySource = readFileSync(LAZY_PAGES_PATH, 'utf8').replaceAll('\r\n', '\n')

const EAGER_PAGES = [
  'BootstrapPage', 'LoginRoute', 'NotFoundPage', 'RouteErrorPage',
]

// What `router-lazy-pages.ts` exports besides pages: the one way to ask for
// the conversation screen's code ahead of its route.
const EARLY_LOAD = 'preloadChannelsPage'

// Non-page structural elements a route may reference directly (never through
// lazyElement): the two eager layouts, the redirect primitive, the landing and
// legacy URL redirects, and the list root shared by `/admin` and `/settings` —
// a redirect to the first page on a desktop and nothing on a phone, where the
// shell's own list is the page. None of them is a page: nothing to code-split.
const ALLOWED_DIRECT_ELEMENTS = [
  ...EAGER_PAGES,
  'AdminShellLayout',
  'ChannelFilesRedirect',
  'ChannelsThreadsRedirect',
  'ContextualListRoute',
  'FamilyShellLayout',
  'KnowledgePageRedirect',
  'OrganizationPageRedirect',
  'RedirectRoute',
  'RootLayout',
  'RootRouteRedirect',
]

const staticPageImports = [...source.matchAll(
  /^import\s+\{\s*([A-Za-z0-9_]+)\s*\}\s+from\s+'(\.\/pages\/[^']+)'/gm,
)].map((match) => ({ name: match[1], path: match[2] }))

test('every statically imported ./pages/... module is on the eager allowlist, and vice versa', () => {
  const names = staticPageImports.map((entry) => entry.name)
  assert.deepEqual(names.slice().sort(), EAGER_PAGES.slice().sort())
})

test('each eager page is imported from the page file that shares its name', () => {
  for (const entry of staticPageImports) {
    assert.ok(
      entry.path === `./pages/${entry.name}` || entry.path.endsWith(`/${entry.name}`),
      `${entry.name}: imported from ${entry.path}, expected a matching ./pages/... path`,
    )
  }
})

// Every `const X = lazy(() => import('./pages/...').then((m) => ({ default: m.X })))`
// declaration. Found by anchoring on `const X = lazy(` and then reading the
// import path and default-export name out of a bounded window after it,
// rather than one regex spanning the whole (sometimes multi-line) call —
// prettier wraps some of these across three lines and not others.
// A page whose code can be started early names its loader instead
// (`lazy(screen.load)`, with `const screen = earlyLoad(() => import(...))`
// beside it); the same two facts are then read from that loader.
type LazyDecl = { exportName: string | null; file: string; name: string; path: string | null }

const declarationsIn = (file: string, text: string): LazyDecl[] => [
  ...text.matchAll(/const\s+([A-Za-z0-9_]+)\s*=\s*lazy\(/g),
].map(
  (match) => {
    const name = match[1]
    const call = (match.index ?? 0) + match[0].length
    const loader = text.slice(call).match(/^([A-Za-z0-9_]+)\.load\)/)?.[1]
    const start = loader ? text.indexOf(`const ${loader} = earlyLoad(`) : match.index ?? 0
    const window = start < 0 ? '' : text.slice(start, start + 300)
    const pathMatch = window.match(/import\('([^']+)'\)/)
    const exportMatch = window.match(/default:\s*m\.([A-Za-z0-9_]+)/)
    return { exportName: exportMatch?.[1] ?? null, file, name, path: pathMatch?.[1] ?? null }
  },
)
const appLazyDeclarations = declarationsIn('admin/src/router-lazy-pages.ts', lazySource)
const familyLazyDeclarations = familySources.flatMap(({ file, text }) => declarationsIn(file, text))
const lazyDeclarations: LazyDecl[] = [...appLazyDeclarations, ...familyLazyDeclarations]

test('the section declares a substantial number of lazy pages', () => {
  assert.ok(lazyDeclarations.length > 20, `expected many lazily-loaded pages, found ${lazyDeclarations.length}`)
})

test('every lazy declaration imports from ./pages/... and re-exports the name it binds', () => {
  for (const decl of lazyDeclarations) {
    assert.ok(decl.path, `${decl.name}: could not find its dynamic import('./pages/...') call`)
    if (familyFiles.has(decl.file)) {
      assert.equal(decl.path, './index', `${decl.name}: a family section loads its own folder's index`)
    } else {
      assert.ok(decl.path?.startsWith('./pages/'), `${decl.name}: lazy import must come from ./pages/..., got ${decl.path}`)
    }
    assert.equal(decl.exportName, decl.name, `${decl.name}: must bind the named export it re-exports as default`)
  }
})

test('every lazily declared page is imported by the router, and nothing else is', () => {
  const imported = routerSources.flatMap((moduleSource, index) => {
    if (familyFiles.has(DECLARED_ROUTER_FILES[index])) return []
    const importBlock = moduleSource.match(/import \{([^}]+)\} from '\.\/router-lazy-pages'/)
    assert.ok(importBlock, `${DECLARED_ROUTER_FILES[index]} must import its pages from ./router-lazy-pages`)
    return importBlock[1].split(',').map((name) => name.trim()).filter((name) => name && name !== EARLY_LOAD)
  })
  assert.deepEqual(
    imported.slice().sort(),
    appLazyDeclarations.map((decl) => decl.name).slice().sort(),
    'router-lazy-pages.ts is the router\u2019s own split point, not a shared module: every name '
    + 'it declares is mounted by the router, and the router imports nothing it does not declare.',
  )
})

test('no page name is both statically imported and lazily declared', () => {
  const eagerNames = new Set(staticPageImports.map((entry) => entry.name))
  const overlap = lazyDeclarations.map((decl) => decl.name).filter((name) => eagerNames.has(name))
  assert.deepEqual(overlap, [])
})

test('every lazily declared page is wrapped by lazyElement somewhere in the router', () => {
  const missing = lazyDeclarations
    .map((decl) => decl.name)
    .filter((name) => !new RegExp(`lazyElement\\(${name},`).test(source))
  assert.deepEqual(
    missing,
    [],
    `${missing.join(', ')}: declared via lazy() but never passed to lazyElement — dead import or a route `
    + 'still rendering it as bare JSX',
  )
})

test('lazyElement is never called with a component that was not declared via lazy()', () => {
  const lazyNames = new Set(lazyDeclarations.map((decl) => decl.name))
  const offenders = [...source.matchAll(/lazyElement\(([A-Za-z0-9_]+),/g)]
    .map((match) => match[1])
    .filter((name) => !lazyNames.has(name))
  assert.deepEqual(offenders, [], `${offenders.join(', ')}: passed to lazyElement without a lazy() declaration`)
})

test('no route renders a page directly as JSX; only layouts, redirects and eager pages may', () => {
  const offenders = [...source.matchAll(/element:\s*<([A-Za-z0-9_]+)/g)]
    .map((match) => match[1])
    .filter((name) => !ALLOWED_DIRECT_ELEMENTS.includes(name))
  assert.deepEqual(
    offenders,
    [],
    `${offenders.join(', ')}: rendered as bare JSX in a route's \`element\`. A page that is not on the `
    + 'eager allowlist must be declared with lazy() and rendered through lazyElement(...).',
  )
})

test('the Suspense fallback renders Skeleton and never a second <h1>', () => {
  const fallbackMatch = source.match(/const suspended[\s\S]*?\n(?:\)|})\n/)
  assert.ok(fallbackMatch, 'the Suspense boundary definition not found in router.tsx')
  const body = fallbackMatch[0]
  assert.match(body, /<Suspense fallback=\{routeLoading\(variant\)\}>/)
  // One boundary: a work screen's `lazyElement` is that boundary, never a second one.
  assert.equal(routerSources[0].match(/<Suspense[ >]/g)?.length, 1)
  assert.match(source, /const lazyElement[\s\S]*?const page = suspended\(Component, variant, /)
  assert.match(
    source,
    /const routeLoading = \(variant: SkeletonVariant\): ReactElement => <RouteLoading variant=\{variant\} \/>/,
  )
  // The fallback's markup is `RouteLoading`, which also marks it as a page
  // placeholder for `PageArrival`'s hand-off.
  const fallback = readFileSync(new URL('../src/components/shared/RouteLoading.tsx', import.meta.url), 'utf8')
  assert.match(fallback, /data-route-loading=""/)
  assert.match(fallback, /<Skeleton variant=\{variant\} \/>/)
  assert.doesNotMatch(fallback, /<h1/)
  assert.doesNotMatch(body, /<h1/)
})

test('a family section declares its own pages lazily and imports none of them statically', () => {
  for (const { file, text } of familySources) {
    const staticImports = [...text.matchAll(/^import\s+(?!type\b)[^\n]*from\s+'(\.\/[^']+)'/gm)]
      .map((match) => match[1])
    assert.deepEqual(staticImports, [], `${file}: a route module imports its pages only through lazy()`)
    const mounted = [...text.matchAll(/lazyElement\(([A-Za-z0-9_]+),/g)].map((match) => match[1])
    const declared = declarationsIn(file, text).map((decl) => decl.name)
    assert.deepEqual(mounted.slice().sort(), declared.slice().sort(), `${file}: mounts exactly what it declares`)
  }
})

test('lazy page names are unique across the app and the family sections', () => {
  const names = lazyDeclarations.map((decl) => decl.name)
  assert.equal(new Set(names).size, names.length)
})

test('the conversation screen is lazy, with one early load that every caller shares', () => {
  const router = routerSources[0]
  assert.match(router, /path: '\/channels',\n        element: lazyElement\(ChannelsPage, 'feed'\)/)
  // One loader behind both the route and the early start, so the download is shared.
  assert.match(lazySource, /import \{ lazyModule \} from '\.\/hooks\/lazy-doorway'/)
  assert.match(lazySource, /const lazy = \(load: .*?\) => lazyModule\(load\)/)
  assert.match(lazySource, /export const ChannelsPage = lazy\(\(\) =>\s*import\('\.\/pages\/ChannelsPage'\)/)
  assert.match(lazySource, /export const preloadChannelsPage = ChannelsPage\.preload/)
  assert.equal(lazySource.match(/import\('\.\/pages\/ChannelsPage'\)/g)?.length, 1)
  // A work screen starts it once idle; a public page or a family screen never does.
  assert.match(router, /preloadWhenIdle\(\{ preload: preloadChannelsPage \}\)/)
  assert.match(router, /const page = suspended\(Component, variant, <ConversationCodeWhenIdle \/>\)/)
  assert.match(router, /\.\.\.createPublicRoutes\(suspended\)/)
  assert.match(router, /\.\.\.createFamilyRoutes\(suspended\)/)
})
