import assert from 'node:assert/strict'
import test from 'node:test'
import i18next, { type BackendModule } from 'i18next'
import { createCatalogLoader } from '../src/i18n/catalogs.js'
import { catalogBackend, localizationOptions } from '../src/i18n/i18n.js'
import { LANGUAGES } from '../src/i18n/languages.js'
import { isStaleBuildError } from '../src/lib/build-freshness.js'
import { catalogs } from './support/catalogs.js'

// The shared instance has every catalog loaded for the test run
// (support/catalog-setup.ts), so the lazy path is proved on an instance of its own.
const freshInstance = async (language: 'en-GB' | 'cs' | 'de', backend: BackendModule = catalogBackend) => {
  const instance = i18next.createInstance()
  await instance.use(backend).init(localizationOptions(language))
  return instance
}

const loadedLanguages = (instance: typeof i18next): string[] =>
  LANGUAGES.map(({ code }) => code).filter((code) => instance.hasResourceBundle(code, 'shell'))

test('boots with only the starting language loaded, with no fallback language', async () => {
  const instance = await freshInstance('cs')
  assert.equal(instance.language, 'cs')
  assert.deepEqual(loadedLanguages(instance), ['cs'])
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), catalogs.cs.shell.navigation.projects)
})

test('a language change loads that catalog before it applies', async () => {
  const instance = await freshInstance('en-GB')
  const switching = instance.changeLanguage('cs')
  assert.equal(instance.language, 'en-GB', 'the previous language stays on screen while Czech loads')
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), catalogs['en-GB'].shell.navigation.projects)
  await switching
  assert.equal(instance.language, 'cs')
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), 'Projekty')
  assert.deepEqual(loadedLanguages(instance), ['en-GB', 'cs'])
})

test('falls back to the interface primary language for scoped family namespaces absent from the active locale', async () => {
  const instance = await freshInstance('de')
  assert.equal(instance.hasResourceBundle('de', 'family-home'), false)
  await instance.loadNamespaces('family-home')
  assert.equal(instance.t('title', { ns: 'family-home' }), catalogs['en-GB']['family-home']?.title)
  assert.deepEqual(loadedLanguages(instance), ['de'])
})

test('memoizes parallel namespace reads into one HTTP fetch in browser mode', async () => {
  let fetches = 0
  const loader = createCatalogLoader({
    resolveUrl: (language) => `/admin-assets/locale-${language}-abc123.json`,
    readNodeCatalog: null,
    fetchImpl: async (url) => {
      assert.equal(url, '/admin-assets/locale-cs-abc123.json')
      fetches += 1
      await Promise.resolve()
      return {
        ok: true,
        status: 200,
        json: async () => catalogs.cs,
      }
    },
    targetWindow: null,
  })

  const results = await Promise.all(Array.from({ length: 80 }, () => loader('cs')))
  assert.equal(fetches, 1)
  assert.strictEqual(results[0], results[79])
  assert.equal((results[0].shell as { navigation: { projects: string } }).navigation.projects, 'Projekty')
})

test('dispatches vite:preloadError and evicts rejected fetches so stale releases recover and retries succeed', async () => {
  const windowTarget = new EventTarget()
  const preloadEvents: Event[] = []
  windowTarget.addEventListener('vite:preloadError', (event) => preloadEvents.push(event))

  let attempt = 0
  const loader = createCatalogLoader({
    resolveUrl: (language) => `/admin-assets/locale-${language}-abc123.json`,
    readNodeCatalog: null,
    targetWindow: windowTarget,
    fetchImpl: async () => {
      attempt += 1
      if (attempt === 1) {
        return { ok: false, status: 404, json: async () => ({}) }
      }
      if (attempt === 2) {
        return { ok: false, status: 503, json: async () => ({}) }
      }
      if (attempt === 3) {
        throw new TypeError('Failed to fetch')
      }
      return { ok: true, status: 200, json: async () => catalogs.fr }
    },
  })

  await assert.rejects(loader('fr'), /Unable to preload locale catalog fr: HTTP 404/)
  await assert.rejects(loader('fr'), /Unable to preload locale catalog fr: HTTP 503/)
  await assert.rejects(loader('fr'), /Unable to preload locale catalog fr: Failed to fetch/)
  assert.equal(preloadEvents.length, 3)
  for (const event of preloadEvents) {
    assert.ok(event instanceof CustomEvent)
    const payload = (event as CustomEvent & { payload?: unknown }).payload
    assert.equal(event.detail, payload)
    assert.equal(isStaleBuildError(payload), true)
  }

  const recovered = await loader('fr')
  assert.equal(attempt, 4)
  assert.equal(
    (recovered.shell as { navigation: { projects: string } }).navigation.projects,
    catalogs.fr.shell.navigation.projects,
  )
})

test('rejects invalid JSON payloads and non-catalog objects while evicting failed promises', async () => {
  const windowTarget = new EventTarget()
  const preloadEvents: Event[] = []
  windowTarget.addEventListener('vite:preloadError', (event) => preloadEvents.push(event))

  const responses: Array<() => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>> = [
    async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>404</html>') }),
    async () => ({ ok: true, status: 200, json: async () => null }),
    async () => ({ ok: true, status: 200, json: async () => [] }),
    async () => ({ ok: true, status: 200, json: async () => ({}) }),
    async () => ({ ok: true, status: 200, json: async () => ({ error: 'Not found' }) }),
    async () => ({ ok: true, status: 200, json: async () => catalogs.de }),
  ]

  let index = 0
  const loader = createCatalogLoader({
    resolveUrl: (language) => `/admin-assets/locale-${language}-abc123.json`,
    readNodeCatalog: null,
    targetWindow: windowTarget,
    fetchImpl: async () => responses[index++]!(),
  })

  for (let failure = 0; failure < 5; failure += 1) {
    await assert.rejects(loader('de'), /Unable to preload locale catalog de:/)
  }
  assert.equal(preloadEvents.length, 5)
  assert.ok(preloadEvents.every((event) => isStaleBuildError((event as { payload?: unknown }).payload)))

  const recovered = await loader('de')
  assert.equal(index, 6)
  assert.equal(
    (recovered.shell as { navigation: { projects: string } }).navigation.projects,
    catalogs.de.shell.navigation.projects,
  )
})
