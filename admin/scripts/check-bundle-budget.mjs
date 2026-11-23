// Fail the admin build when the JavaScript a browser must download before the
// first render outgrows its budget, or when a locale chunk imports the entry
// (which awaits the starting language, so the page would never render). Runs
// as the last step of
// `pnpm --filter @nessie/admin build`, so CI's Build check and the admin
// Production Image enforce it wherever the admin bundle is built.
//
// "Entry" is the module script index.html loads; "initial" adds every chunk
// index.html preloads beside it (the vendor chunk and any shared chunk the
// entry imports statically). Lazy pages and the per-language catalog chunks
// are not counted: they load on demand.
//
// Raise a budget deliberately, in the change that needs the room and with the
// reason in its description, never to make a build pass unseen. The admin
// entry once reached 10.5 MB because every language's catalog rode in it.
//
//   node scripts/check-bundle-budget.mjs [distDir]
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASSETS_DIR, precompressedPath } from './precompress-dist.mjs'

export const BUDGETS = {
  // 2026-11-03: entry 3,733,264 raw / 1,127,992 gzip; initial 4,383,987 raw / 1,328,824 gzip.
  // 2026-11-16: the hosted image measured initial 4,790,056 raw / 1,458,956 gzip on main, 1 kB under the
  // budget. Customer-run records, the alerts they raise and the schemas behind them add 11 kB raw / 2.8 kB
  // gzip to what every screen loads (the shared schemas, the alert row and the approval card), so the
  // initial budget moves by about one per cent. The entry budget is unchanged.
  // 2026-11-18: main's entry measured 4,191,169 raw in a like-for-like build, 9 kB under its budget. The family
  // interface adds 16.7 kB raw to it, measured file by file: its sections' routes and navigation surfaces (the
  // router and the surface registry are static), the lazy-page table for its screens, two alert kinds with
  // their bell rows, and schemas the index holds because a lazy page uses them (member rules, supervision
  // outcomes: 3.4 kB that subpath exports would take out). The hosted image measured entry 4,210,241 raw /
  // 1,279,490 gzip and initial 4,876,973 raw / 1,486,180 gzip, so every budget moves by about 1.2 per cent.
  // 2026-11-22: rich email (PR 1848). Every screen that can write or show an email reaches the shared editor and
  // composer statically, so their picture, video and document controls, the live media check, the signature
  // design renderer the composer previews with, the Share dialog's link section and the schemas behind them
  // (email media, document links, signature design) join what every screen loads. The insert dialogs and the
  // shared-document page are lazy. The hosted image measured entry 4,260,486 raw / 1,297,139 gzip and initial
  // 4,935,129 raw / 1,504,349 gzip, 0.1 per cent over, so every budget moves by about 1.2 per cent.
  // 2026-11-23: main went over at PR 1865 (Personal or Team Clients channels: the audience picker and channel
  // sharing reach the Inbox's static Add channel flow), entry 4,303,980 → 4,325,445 raw / 1,311,197 → 1,317,684
  // gzip, and every main image since has failed this check. PR 1871 then adds 29.4 kB raw / 9.3 kB gzip, from
  // each source PR's own measured build: the Team calendar (1867) about 8.6 kB raw, the agent mailbox (1869)
  // about 0.5 kB, and the newsletter designs, store and brand (1870) the remaining 20 kB or so. The hosted image
  // measured entry 4,354,833 raw / 1,326,972 gzip and initial 5,029,985 raw / 1,534,303 gzip, so every budget
  // moves by about 1 per cent past those, as before.
  entry: { raw: 4_400_000, gzip: 1_341_000 },
  initial: { raw: 5_080_000, gzip: 1_550_000 },
}

const assetPaths = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1])

/** The entry script and the modules preloaded beside it, as dist-relative paths. */
export const initialScripts = (html) => {
  const [entry, ...extra] = assetPaths(html, /<script\b[^>]*type="module"[^>]*\ssrc="\/([^"]+)"/g)
  if (!entry || extra.length) throw new Error('index.html must load exactly one module entry script')
  return { entry, preloads: assetPaths(html, /<link\b[^>]*rel="modulepreload"[^>]*\shref="\/([^"]+)"/g) }
}

const sizeOf = async (distDir, path) => {
  const file = join(distDir, path)
  const copies = [file, precompressedPath(file, 'gz'), precompressedPath(file, 'br')]
  const [raw, gzip, brotli] = await Promise.all(copies.map(async (candidate) => {
    try {
      return (await stat(candidate)).size
    } catch {
      throw new Error(`${candidate} is missing; run scripts/precompress-dist.mjs first`)
    }
  }))
  return { raw, gzip, brotli }
}

const sum = (sizes) => sizes.reduce((total, size) => ({
  raw: total.raw + size.raw, gzip: total.gzip + size.gzip, brotli: total.brotli + size.brotli,
}), { raw: 0, gzip: 0, brotli: 0 })

/**
 * main.tsx awaits the starting language's chunk before it renders, so a
 * locale chunk that imports the entry waits on the entry forever: a blank page.
 */
const localeChunksImportingEntry = async (distDir, entry) => {
  const assets = join(distDir, ASSETS_DIR)
  const locales = (await readdir(assets)).filter((name) => /^locale-.+\.js$/.test(name) && !/\.(br|gz)\.js$/.test(name))
  if (!locales.length) return ['no locale-<code> chunks found; the per-language catalog split is missing']
  const entryImport = `./${basename(entry)}`
  const failures = []
  for (const name of locales) {
    if ((await readFile(join(assets, name), 'utf8')).includes(entryImport)) {
      failures.push(`${name} imports the entry ${basename(entry)}, which awaits it before rendering`)
    }
  }
  return failures
}

export const checkBundleBudget = async (distDir, budgets = BUDGETS) => {
  const { entry, preloads } = initialScripts(await readFile(join(distDir, 'index.html'), 'utf8'))
  const entrySize = await sizeOf(distDir, entry)
  const measured = {
    entry: entrySize,
    initial: sum([entrySize, ...await Promise.all(preloads.map((path) => sizeOf(distDir, path)))]),
  }
  const failures = await localeChunksImportingEntry(distDir, entry)
  for (const [name, size] of Object.entries(measured)) {
    for (const kind of ['raw', 'gzip']) {
      if (size[kind] > budgets[name][kind]) {
        failures.push(`${name} ${kind} ${size[kind]} bytes exceeds its budget of ${budgets[name][kind]}`)
      }
    }
  }
  return { entry, preloads, measured, failures }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const distDir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  const { entry, preloads, measured, failures } = await checkBundleBudget(distDir)
  console.log(`admin entry ${entry}; preloaded ${preloads.join(', ') || 'nothing'}`)
  for (const [name, size] of Object.entries(measured)) {
    console.log(`  ${name}: ${size.raw} raw, ${size.gzip} gzip, ${size.brotli} br`
      + ` (budget ${BUDGETS[name].raw} raw, ${BUDGETS[name].gzip} gzip)`)
  }
  if (failures.length) {
    console.error(`Admin bundle check failed:\n  ${failures.join('\n  ')}`)
    process.exit(1)
  }
}
