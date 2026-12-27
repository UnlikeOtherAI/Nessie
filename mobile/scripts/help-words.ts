/**
 * Extracts only the translation keys actually read by mobile written help (`PAGE_HELP` + `FINANCE_HELP_PAGES`)
 * from `admin/src/i18n/locales` into compact per-locale catalogs under `mobile/src/core/services/help-words/`.
 *
 * Run:
 *   pnpm --filter @nessie/mobile exec tsx scripts/help-words.ts --write
 *   pnpm --filter @nessie/mobile exec tsx scripts/help-words.ts --check
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { financeHelpGuide, financeHelpModel } from '../../admin/src/facades/finance-help/model'
import { FINANCE_HELP_PAGES } from '../../admin/src/facades/finance-help/pages'
import { PAGE_HELP } from '../../admin/src/facades/page-help/content'
import type { HelpText } from '../../admin/src/facades/page-help/model'

export const ADMIN_LOCALES_DIR = fileURLToPath(new URL('../../admin/src/i18n/locales', import.meta.url).href)
export const HELP_WORDS_DIR = fileURLToPath(new URL('../src/core/services/help-words', import.meta.url).href)

/** Collects every `namespace:dot.path` key referenced by `PAGE_HELP` and `FINANCE_HELP_PAGES`. */
export const collectHelpKeys = (): Map<string, Set<string>> => {
  const byNamespace = new Map<string, Set<string>>()
  const record = (namespace: string, keyPath: string): string => {
    let paths = byNamespace.get(namespace)
    if (!paths) {
      paths = new Set<string>()
      byNamespace.set(namespace, paths)
    }
    paths.add(keyPath)
    return `${namespace}:${keyPath}`
  }

  for (const topic of Object.values(PAGE_HELP)) {
    const t: HelpText = (keyPath) => record(topic.words, keyPath)
    topic.write(t)
  }

  const financeT = (address: string): string => {
    const split = address.indexOf(':')
    if (split <= 0) throw new Error(`Expected namespace:path in finance help key, got ${address}`)
    return record(address.slice(0, split), address.slice(split + 1))
  }
  for (const pageId of FINANCE_HELP_PAGES) {
    financeHelpModel(pageId, financeT)
    financeHelpGuide(pageId, pageId, financeT)
  }

  return byNamespace
}

const readPath = (source: unknown, dotPath: string): string => {
  const value = dotPath.split('.').reduce<unknown>(
    (node, segment) => (typeof node === 'object' && node !== null
      ? (node as Record<string, unknown>)[segment] : undefined),
    source,
  )
  if (typeof value !== 'string') throw new Error(`Missing help string at ${dotPath}`)
  return value
}

const writePath = (target: Record<string, unknown>, dotPath: string, value: string): void => {
  const parts = dotPath.split('.')
  let cursor = target
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i]!
    const next = cursor[part]
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      const created: Record<string, unknown> = {}
      cursor[part] = created
      cursor = created
    } else {
      cursor = next as Record<string, unknown>
    }
  }
  cursor[parts[parts.length - 1]!] = value
}

/** Builds the minimal `{ [namespace]: nestedKeys }` catalog for one locale from Admin locale files. */
export const buildHelpCatalog = (locale: string, keys = collectHelpKeys()): Record<string, Record<string, unknown>> => {
  const catalog: Record<string, Record<string, unknown>> = {}
  const namespaces = [...keys.keys()].sort()
  for (const namespace of namespaces) {
    const raw = JSON.parse(readFileSync(join(ADMIN_LOCALES_DIR, locale, `${namespace}.json`), 'utf8')) as unknown
    const subset: Record<string, unknown> = {}
    for (const keyPath of [...keys.get(namespace)!].sort()) {
      writePath(subset, keyPath, readPath(raw, keyPath))
    }
    catalog[namespace] = subset
  }
  return catalog
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()
if (isMain) {
  const write = process.argv.includes('--write')
  const check = process.argv.includes('--check')
  if (!write && !check) throw new Error('Pass --write or --check.')
  const keys = collectHelpKeys()
  const locales = readdirSync(ADMIN_LOCALES_DIR).sort()
  if (write) mkdirSync(HELP_WORDS_DIR, { recursive: true })
  let totalBytes = 0
  for (const locale of locales) {
    const serialized = `${JSON.stringify(buildHelpCatalog(locale, keys))}\n`
    const file = join(HELP_WORDS_DIR, `${locale}.generated.json`)
    totalBytes += Buffer.byteLength(serialized, 'utf8')
    if (write) {
      writeFileSync(file, serialized, 'utf8')
    } else {
      const existing = readFileSync(file, 'utf8')
      if (existing !== serialized) {
        throw new Error(`${file} is stale; run pnpm --filter @nessie/mobile exec tsx scripts/help-words.ts --write`)
      }
    }
  }
  console.log(`help-words: ${locales.length} locales, ${(totalBytes / 1024).toFixed(1)} KB total`)
}
