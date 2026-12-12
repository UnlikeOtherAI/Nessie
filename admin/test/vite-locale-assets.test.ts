import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ResolvedConfig, ViteDevServer } from 'vite'
import { LOCALE_URLS_VIRTUAL_ID, discoverLocales, localeAssets, mergeLocaleNamespaces } from '../vite.locale-assets.js'

const adminRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const localesRoot = join(adminRoot, 'src/i18n/locales')

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void

const startMiddlewareServer = async (t: test.TestContext, middleware: Middleware): Promise<string> => {
  const server = createServer((req, res) => {
    middleware(req, res, () => {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('fell through')
    })
  })
  t.after(() => new Promise<void>((resolveClose) => server.close(() => resolveClose())))
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}`
}

// The parts of Vite's dev server the plugin uses: base, middlewares, the file
// watcher, the module graph and the HMR socket.
const fakeDevServer = (base: string) => {
  const watcher = new EventEmitter()
  const localeList = { id: `\0${LOCALE_URLS_VIRTUAL_ID}` }
  const invalidated: unknown[] = []
  const sent: unknown[] = []
  let middleware: Middleware | undefined
  const server = {
    config: { base },
    middlewares: { use: (fn: Middleware) => { middleware = fn } },
    watcher,
    moduleGraph: {
      getModuleById: (id: string) => (id === localeList.id ? localeList : undefined),
      invalidateModule: (module: unknown) => { invalidated.push(module) },
    },
    ws: { send: (payload: unknown) => { sent.push(payload) } },
  } as unknown as ViteDevServer
  return { invalidated, localeList, middleware: () => middleware, sent, server, watcher }
}

test('discovers supported locales and merges present JSON namespaces including hyphenated family keys', () => {
  const locales = discoverLocales(localesRoot)
  assert.deepEqual(locales, ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it'])

  const czech = mergeLocaleNamespaces(localesRoot, 'cs')
  assert.ok('family-shell' in czech)
  assert.ok('family-home' in czech)
  assert.equal('sign-in-headlines' in czech, false, '.jsonc editorial sources are excluded')

  const german = mergeLocaleNamespaces(localesRoot, 'de')
  assert.ok('shell' in german)
  assert.equal('family-shell' in german, false)
})

test('build mode emits one JSON asset per locale and wraps ROLLUP_FILE_URL in new URL(..., import.meta.url).href', () => {
  const plugin = localeAssets(adminRoot)
  const configResolved = plugin.configResolved as (config: ResolvedConfig) => void
  configResolved({ command: 'build', base: '/' } as ResolvedConfig)

  const resolvedVirtual = (plugin.resolveId as (id: string, importer?: string) => string | null)(LOCALE_URLS_VIRTUAL_ID)
  assert.equal(resolvedVirtual, `\0${LOCALE_URLS_VIRTUAL_ID}`)

  const resolvedLoader = (plugin.resolveId as (id: string, importer?: string) => string | null)(
    './locale-catalog-loader',
    join(adminRoot, 'src/i18n/catalogs.ts'),
  )
  assert.equal(resolvedLoader, resolve(adminRoot, 'src/i18n/locale-catalog-loader.browser.ts'))

  const emitted: Array<{ type: string; name: string; source: string }> = []
  const watched: string[] = []
  const code = (plugin.load as (this: {
    addWatchFile: (id: string) => void
    emitFile: (file: { type: string; name: string; source: string }) => string
  }, id: string) => string | null).call({
    addWatchFile: (id) => watched.push(id),
    emitFile: (file) => {
      emitted.push(file)
      return `ref_${emitted.length}`
    },
  }, resolvedVirtual!)

  assert.ok(code)
  assert.equal(emitted.length, 7)
  assert.deepEqual(emitted.map((item) => item.name), [
    'locale-cs.json', 'locale-de.json', 'locale-en-GB.json', 'locale-en-US.json',
    'locale-es.json', 'locale-fr.json', 'locale-it.json',
  ])
  for (let index = 0; index < emitted.length; index += 1) {
    const parsed = JSON.parse(emitted[index]!.source) as Record<string, unknown>
    assert.ok('shell' in parsed)
    assert.ok(code.includes(`new URL(import.meta.ROLLUP_FILE_URL_ref_${index + 1}, import.meta.url).href`))
  }
  assert.ok(watched.some((path) => path.endsWith('shell.json')))
})

test('dev middleware serves live merged JSON with Cache-Control: no-store and 404s unknown locales', async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'nessie-locale-plugin-'))
  t.after(() => rm(tempRoot, { recursive: true, force: true }))
  const czechDir = join(tempRoot, 'src/i18n/locales/cs')
  await mkdir(czechDir, { recursive: true })
  await writeFile(join(czechDir, 'shell.json'), JSON.stringify({ title: 'Start' }))
  await writeFile(join(czechDir, 'family-home.json'), JSON.stringify({ title: 'Domů' }))

  const plugin = localeAssets(tempRoot)
  ;(plugin.configResolved as (config: ResolvedConfig) => void)({ command: 'serve', base: '/app/' } as ResolvedConfig)
  const devWatched: string[] = []
  const devCode = (plugin.load as (this: { addWatchFile: (id: string) => void }, id: string) => string | null).call(
    { addWatchFile: (id) => devWatched.push(id) },
    `\0${LOCALE_URLS_VIRTUAL_ID}`,
  )
  assert.equal(devCode, 'export default {\n  "cs": "/app/__nessie_locales/cs.json",\n}\n')
  // Vite dev resolves every watched path as an import of the module, and a folder cannot resolve.
  assert.deepEqual(devWatched, [])

  const dev = fakeDevServer('/app/')
  await (plugin.configureServer as (server: ViteDevServer) => void)(dev.server)
  const registered = dev.middleware()
  assert.ok(registered)

  const origin = await startMiddlewareServer(t, registered)
  const first = await fetch(`${origin}/app/__nessie_locales/cs.json?t=1`)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await first.json(), { 'family-home': { title: 'Domů' }, shell: { title: 'Start' } })

  await writeFile(join(czechDir, 'shell.json'), JSON.stringify({ title: 'Upraveno' }))
  const updated = await fetch(`${origin}/app/__nessie_locales/cs.json`)
  assert.equal(updated.status, 200)
  assert.equal(updated.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await updated.json(), { 'family-home': { title: 'Domů' }, shell: { title: 'Upraveno' } })

  const missing = await fetch(`${origin}/app/__nessie_locales/xx.json`)
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('cache-control'), 'no-store')

  const other = await fetch(`${origin}/app/index.html`)
  assert.equal(other.status, 404)
  assert.equal(await other.text(), 'fell through')
})

test('dev reloads the locale list when a locale or catalog is added or removed, and only then', async () => {
  const tempRoot = join(tmpdir(), 'nessie-locale-watch')
  const locales = join(tempRoot, 'src/i18n/locales')
  const plugin = localeAssets(tempRoot)
  ;(plugin.configResolved as (config: ResolvedConfig) => void)({ command: 'serve', base: '/' } as ResolvedConfig)
  const dev = fakeDevServer('/')
  await (plugin.configureServer as (server: ViteDevServer) => void)(dev.server)

  dev.watcher.emit('change', join(locales, 'cs', 'shell.json'))
  dev.watcher.emit('add', join(tempRoot, 'src', 'main.tsx'))
  dev.watcher.emit('addDir', locales)
  assert.equal(dev.sent.length, 0, 'an edit, a file elsewhere or the folder itself changes no list')

  dev.watcher.emit('addDir', join(locales, 'pl'))
  dev.watcher.emit('add', join(locales, 'pl', 'shell.json'))
  dev.watcher.emit('unlink', join(locales, 'cs', 'shell.json'))
  dev.watcher.emit('unlinkDir', join(locales, 'cs'))
  assert.deepEqual(dev.invalidated, Array(4).fill(dev.localeList))
  assert.deepEqual(dev.sent, Array(4).fill({ type: 'full-reload' }))
})
