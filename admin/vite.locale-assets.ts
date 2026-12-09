import { readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

export const LOCALE_URLS_VIRTUAL_ID = 'virtual:nessie-locale-urls'
const RESOLVED_LOCALE_URLS_ID = `\0${LOCALE_URLS_VIRTUAL_ID}`
const DEV_LOCALE_PREFIX = '/__nessie_locales/'

const samePath = (left: string, right: string): boolean =>
  process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right

const isInside = (root: string, path: string): boolean => {
  const inner = relative(root, path)
  return inner !== '' && !inner.startsWith('..') && !isAbsolute(inner)
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Locale directories under `localesRoot` that carry at least one `.json` namespace catalog. */
export const discoverLocales = (localesRoot: string): string[] =>
  readdirSync(localesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((locale) => readdirSync(join(localesRoot, locale), { withFileTypes: true })
      .some((entry) => entry.isFile() && entry.name.endsWith('.json')))
    .sort()

/** Read and merge every `.json` namespace catalog present in a single locale directory. */
export const mergeLocaleNamespaces = (
  localesRoot: string,
  locale: string,
  watch?: (file: string) => void,
): Record<string, Record<string, unknown>> => {
  const localeDir = join(localesRoot, locale)
  const files = readdirSync(localeDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
  if (!files.length) throw new Error(`No locale JSON files found for ${locale}`)
  const entries = files.map((file) => {
    const filePath = join(localeDir, file)
    watch?.(filePath)
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!isPlainObject(parsed)) throw new Error(`Locale catalog ${locale}/${file} must be a JSON object`)
    return [file.slice(0, -'.json'.length), parsed] as const
  })
  return Object.fromEntries(entries)
}

/**
 * Emits one merged, fingerprinted `locale-<lang>-<hash>.json` asset per locale in
 * production builds, serves live merged JSON in Vite dev, and swaps the Node
 * test loader for the browser virtual URL map inside Vite module graphs.
 */
export const localeAssets = (adminRoot = resolve(dirname(fileURLToPath(import.meta.url)))): Plugin => {
  let command: 'build' | 'serve' = 'serve'
  let base = '/'
  const localesRoot = resolve(adminRoot, 'src/i18n/locales')
  const nodeLoaderBase = resolve(adminRoot, 'src/i18n/locale-catalog-loader')
  const browserLoaderPath = resolve(adminRoot, 'src/i18n/locale-catalog-loader.browser.ts')

  return {
    name: 'nessie-locale-assets',
    enforce: 'pre',
    configResolved(config) {
      command = config.command
      base = config.base
    },
    resolveId(source, importer) {
      if (source === LOCALE_URLS_VIRTUAL_ID) return RESOLVED_LOCALE_URLS_ID
      if (importer && source.startsWith('.')) {
        const cleanImporter = importer.split('?')[0]?.split('#')[0] ?? importer
        const cleanSource = source.split('?')[0]?.split('#')[0] ?? source
        const candidate = resolve(dirname(cleanImporter), cleanSource).replace(/\.(?:[cm]?js|[cm]?ts)$/, '')
        if (samePath(candidate, nodeLoaderBase)) return browserLoaderPath
      }
      return null
    },
    load(id) {
      if (id !== RESOLVED_LOCALE_URLS_ID) return null
      const locales = discoverLocales(localesRoot)
      if (command === 'build') {
        // Only Rollup watches folders. Vite dev treats a watched path as an import
        // of this module and cannot import a folder; `configureServer` covers dev.
        this.addWatchFile(localesRoot)
        for (const locale of locales) this.addWatchFile(join(localesRoot, locale))
        const lines = locales.map((locale) => {
          const payload = JSON.stringify(mergeLocaleNamespaces(localesRoot, locale, (file) => this.addWatchFile(file)))
          const refId = this.emitFile({ type: 'asset', name: `locale-${locale}.json`, source: payload })
          return `  ${JSON.stringify(locale)}: new URL(import.meta.ROLLUP_FILE_URL_${refId}, import.meta.url).href,`
        })
        return `export default {\n${lines.join('\n')}\n}\n`
      }
      const prefix = base.endsWith('/') ? base : `${base}/`
      const lines = locales.map((locale) =>
        `  ${JSON.stringify(locale)}: ${JSON.stringify(`${prefix}__nessie_locales/${encodeURIComponent(locale)}.json`)},`)
      return `export default {\n${lines.join('\n')}\n}\n`
    },
    configureServer(server) {
      // A locale or catalog added or removed changes the list, so reload it.
      // Edits need nothing: the middleware below reads the catalogs live.
      const reloadLocaleList = (path: string) => {
        if (!isInside(localesRoot, path)) return
        const module = server.moduleGraph.getModuleById(RESOLVED_LOCALE_URLS_ID)
        if (!module) return
        server.moduleGraph.invalidateModule(module)
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', reloadLocaleList).on('unlink', reloadLocaleList)
        .on('addDir', reloadLocaleList).on('unlinkDir', reloadLocaleList)
      const basePrefix = server.config.base.replace(/\/+$/, '')
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next()
        const rawPath = (request.url ?? '').split('?')[0] ?? ''
        const pathname = basePrefix && rawPath.startsWith(`${basePrefix}/`)
          ? rawPath.slice(basePrefix.length)
          : rawPath
        if (!pathname.startsWith(DEV_LOCALE_PREFIX) || !pathname.endsWith('.json')) return next()
        let locale: string
        try {
          locale = decodeURIComponent(pathname.slice(DEV_LOCALE_PREFIX.length, -'.json'.length))
        } catch {
          response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          if (request.method !== 'HEAD') response.end(JSON.stringify({ error: 'Unknown locale' }))
          else response.end()
          return
        }
        if (!discoverLocales(localesRoot).includes(locale)) {
          response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          if (request.method !== 'HEAD') response.end(JSON.stringify({ error: 'Unknown locale' }))
          else response.end()
          return
        }
        try {
          const payload = JSON.stringify(mergeLocaleNamespaces(localesRoot, locale))
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          if (request.method !== 'HEAD') response.end(payload)
          else response.end()
        } catch (error) {
          response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          if (request.method !== 'HEAD') {
            response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
          } else {
            response.end()
          }
        }
      })
    },
  }
}
