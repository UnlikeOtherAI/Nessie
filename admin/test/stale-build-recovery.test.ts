import assert from 'node:assert/strict'
import test from 'node:test'

type FreshnessModule = typeof import('../src/lib/build-freshness')

/**
 * Each case loads its own copy of the module: the "a reload is already on its
 * way" flag lives for the page's lifetime, and a real reload is a new page.
 * The page's storage and reload are passed in rather than installed on
 * `globalThis`: the admin suite shares one process, and another file's own
 * `window` stub must never be replaced or removed by this one.
 */
let instance = 0
const freshPage = async (storage: Map<string, string> | null) => {
  const reloads: number[] = []
  const page = {
    storage: () => {
      if (storage === null) throw new Error('blocked')
      return {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value) },
      }
    },
    reload: () => { reloads.push(1) },
  }
  instance += 1
  const module = await import(`../src/lib/build-freshness.ts?page=${instance}`) as FreshnessModule
  return {
    isPending: module.isStaleBuildReloadPending,
    isStaleBuildError: module.isStaleBuildError,
    reload: (now: number) => module.reloadForStaleBuild(now, page),
    reloads,
  }
}

test('a missing lazy screen is told apart from an ordinary failure in every engine', async () => {
  const { isStaleBuildError } = await freshPage(new Map())
  for (const message of [
    'Importing a module script failed.',
    'Failed to fetch dynamically imported module: https://app.nessie.works/assets/CommsPage-OLD.js',
    'error loading dynamically imported module: https://app.nessie.works/assets/CommsPage-OLD.js',
    'Unable to preload CSS for /assets/CommsPage-OLD.css',
    'Unable to preload locale catalog cs: HTTP 404',
  ]) assert.equal(isStaleBuildError(new TypeError(message)), true, message)
  assert.equal(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'id')")), false)
  assert.equal(isStaleBuildError(null), false)
})

test('a stale build reloads once, then holds off if the reloaded page is still missing the file', async () => {
  const storage = new Map<string, string>()
  const first = await freshPage(storage)
  assert.equal(first.reload(1_000_000), true)
  assert.equal(first.reloads.length, 1)
  assert.equal(first.isPending(), true)
  // The route's error screen asks too; the page is already on its way.
  assert.equal(first.reload(1_000_001), true)
  assert.equal(first.reloads.length, 1)

  // The reloaded page fails again within the minute: the build is broken, and
  // another reload would loop. The error screen offers Reload instead.
  const second = await freshPage(storage)
  assert.equal(second.reload(1_030_000), false)
  assert.equal(second.reloads.length, 0)
  assert.equal(second.isPending(), false)

  // A later deploy strands the same tab again: it reloads again.
  const later = await freshPage(storage)
  assert.equal(later.reload(1_000_000 + 61_000), true)
  assert.equal(later.reloads.length, 1)
})

test('without session storage there is no loop guard, so it never reloads on its own', async () => {
  const { reload, reloads } = await freshPage(null)
  assert.equal(reload(1_000_000), false)
  assert.equal(reloads.length, 0)
})

test('a failed background load reloads only when the server has a newer build', async () => {
  instance += 1
  const { reloadIfBuildChanged } = await import(`../src/lib/build-freshness.ts?page=${instance}`) as FreshnessModule
  const reloads: string[] = []
  const reload = (label: string) => () => { reloads.push(label); return true }

  // The same build: the connection dropped, and a reload would lose the page for nothing.
  assert.equal(await reloadIfBuildChanged('a.js|b.css', async () => 'a.js|b.css', reload('same')), false)
  // No answer, or the page itself could not be fetched: still a connection problem.
  assert.equal(await reloadIfBuildChanged('a.js|b.css', async () => null, reload('none')), false)
  assert.equal(await reloadIfBuildChanged('a.js|b.css', async () => { throw new Error('offline') }, reload('offline')), false)
  // A deploy replaced the files this page was built from.
  assert.equal(await reloadIfBuildChanged('a.js|b.css', async () => 'c.js|b.css', reload('new')), true)
  assert.deepEqual(reloads, ['new'])
})

test('build-freshness defers reloads during OAuth callbacks, incoming handoffs, and active session mutations', async () => {
  instance += 1
  const mod = await import(`../src/lib/build-freshness.ts?page=${instance}`) as FreshnessModule
  const storage = new Map<string, string>()
  let reloads = 0
  let location = { search: '?code=oauth-code-1&state=s1', hash: '' }
  const controller = mod.createBuildFreshnessController({
    currentSignature: 'old.js|old.css',
    fetchLatestSignature: async () => 'new.js|new.css',
    isDeferred: () => mod.isBuildFreshnessReloadDeferred(location),
    reload: () => { reloads += 1 },
    storage: () => ({
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => { storage.delete(key) },
      setItem: (key: string, value: string) => { storage.set(key, value) },
    }),
  })

  // OAuth callback (?code=): defers reload and does not write the reload marker.
  assert.equal(await controller.checkForFreshBuild(), false)
  assert.equal(reloads, 0)
  assert.equal(controller.hasPendingReload(), true)
  assert.equal(storage.size, 0)

  // Incoming handoff (#nessie-handoff=) and landing entry (#nessie-entry=): still deferred.
  location = { search: '', hash: '#nessie-handoff=proof-1' }
  assert.equal(mod.isAuthTransitionLocation(location), true)
  assert.equal(controller.flushDeferredReload(), false)
  assert.equal(reloads, 0)

  location = { search: '', hash: '#nessie-entry=selector-1' }
  assert.equal(mod.isAuthTransitionLocation(location), true)
  assert.equal(controller.flushDeferredReload(), false)
  assert.equal(reloads, 0)

  // Clean URL, but an active session mutation holds a deferral lease: still deferred.
  location = { search: '', hash: '' }
  const release = mod.deferBuildFreshnessReload()
  assert.equal(mod.isBuildFreshnessReloadDeferred(location), true)
  assert.equal(controller.flushDeferredReload(), false)
  assert.equal(reloads, 0)

  // Once the lease releases and the URL is clean, the deferred reload executes once.
  release()
  assert.equal(mod.isBuildFreshnessReloadDeferred(location), false)
  assert.equal(controller.flushDeferredReload(), true)
  assert.equal(reloads, 1)
  assert.equal(controller.hasPendingReload(), false)
  assert.equal(storage.get('nessie.buildFreshnessReloaded'), 'new.js|new.css')

  // Repeated check for the same already-reloaded signature does not loop.
  assert.equal(await controller.checkForFreshBuild(), false)
  assert.equal(reloads, 1)
})
