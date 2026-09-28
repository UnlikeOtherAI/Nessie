import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'

type FreshnessModule = typeof import('../src/lib/build-freshness')

/**
 * Each case loads its own copy of the module: the "a reload is already on its
 * way" flag lives for the page's lifetime, and a real reload is a new page.
 */
let instance = 0
const freshPage = async (t: TestContext, storage: Map<string, string> | null) => {
  // The admin suite shares one process: put back whatever globals were there.
  for (const key of ['sessionStorage', 'window'] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const reloads: number[] = []
  const sessionStorage = storage === null
    ? { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    : {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value) },
      }
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: sessionStorage, writable: true })
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true,
    value: { location: { reload: () => reloads.push(Date.now()) } },
  })
  instance += 1
  const module = await import(`../src/lib/build-freshness.ts?page=${instance}`) as FreshnessModule
  return { module, reloads }
}

test('a missing lazy screen is told apart from an ordinary failure in every engine', async (t) => {
  const { module } = await freshPage(t, new Map())
  for (const message of [
    'Importing a module script failed.',
    'Failed to fetch dynamically imported module: https://app.nessie.works/assets/CommsPage-OLD.js',
    'error loading dynamically imported module: https://app.nessie.works/assets/CommsPage-OLD.js',
    'Unable to preload CSS for /assets/CommsPage-OLD.css',
  ]) assert.equal(module.isStaleBuildError(new TypeError(message)), true, message)
  assert.equal(module.isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'id')")), false)
  assert.equal(module.isStaleBuildError(null), false)
})

test('a stale build reloads once, then holds off if the reloaded page is still missing the file', async (t) => {
  const storage = new Map<string, string>()
  const first = await freshPage(t, storage)
  assert.equal(first.module.reloadForStaleBuild(1_000_000), true)
  assert.equal(first.reloads.length, 1)
  assert.equal(first.module.isStaleBuildReloadPending(), true)
  // The route's error screen asks too; the page is already on its way.
  assert.equal(first.module.reloadForStaleBuild(1_000_001), true)
  assert.equal(first.reloads.length, 1)

  // The reloaded page fails again within the minute: the build is broken, and
  // another reload would loop. The error screen offers Reload instead.
  const second = await freshPage(t, storage)
  assert.equal(second.module.reloadForStaleBuild(1_030_000), false)
  assert.equal(second.reloads.length, 0)
  assert.equal(second.module.isStaleBuildReloadPending(), false)

  // A later deploy strands the same tab again: it reloads again.
  const later = await freshPage(t, storage)
  assert.equal(later.module.reloadForStaleBuild(1_000_000 + 61_000), true)
  assert.equal(later.reloads.length, 1)
})

test('without session storage there is no loop guard, so it never reloads on its own', async (t) => {
  const { module, reloads } = await freshPage(t, null)
  assert.equal(module.reloadForStaleBuild(1_000_000), false)
  assert.equal(reloads.length, 0)
})
