// Measure the JavaScript a browser must download before the admin shows
// anything, write the measurement down, and decide whether this build may
// carry it. The last step of `pnpm --filter @nessie/admin build`, and a step
// of its own in CI's Build check.
//
// Three sizes, each the files as they are served (raw, gzip, Brotli):
//   entry    the module script index.html loads;
//   initial  the entry and every chunk index.html preloads beside it (the
//            vendor chunk and any shared chunk the entry imports statically);
//   landing  everything a conversation needs to appear: `initial`, and the
//            chunk that holds src/pages/ChannelsPage.tsx with everything that
//            chunk imports statically, read from Vite's manifest. While that
//            screen is part of the entry, landing equals initial.
// Lazy pages and the per-language static JSON catalogs load on demand and are
// not counted.
//
// Two checks:
//   1. Every supported language must ship as a precompressed static
//      `admin-assets/locale-<code>-<hash>.json` resource, with zero compiled
//      `locale-*.js` JS chunks.
//   2. Size. A build fails for weight it adds, never for weight it found:
//        - under budget: passes;
//        - over budget, with a measurement of main to compare with
//          (--baseline): fails only when it is also larger than main by more
//          than BASELINE_TOLERANCE. Over budget but no larger than main
//          passes, and says main is over;
//        - over budget, with nothing to compare with: fails. This is what a
//          local build gets.
//      --report measures and prints and never fails on size: the production
//      image and CI's runs on main use it, so a size can never stop a deploy.
//      Under CI the build's own run reports too, because the workflow decides
//      in a step of its own, with main's measurement in hand (--enforce).
//
// Raise a budget deliberately, in the change that needs the room and with the
// reason in its description, never to make a build pass unseen. The admin
// entry once reached 10.5 MB because every language's catalog rode in it.
//
//   node scripts/check-bundle-budget.mjs [distDir] [--report | --enforce]
//     [--baseline <file>] [--out <file>] [--manifest <file>]
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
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
  // 2026-11-24: the shell stopped importing feature code (docs/standards/admin/first-load.md): the
  // conversation screen became a chunk of its own, dialogs, panels and cards load when they open, and the
  // schema packages ride with the code that uses them. A build of that tree measured entry 1,509,390 raw /
  // 462,836 gzip, initial 1,986,283 raw / 610,431 gzip and landing 3,111,871 raw / 1,005,950 gzip (130 files),
  // against 4,325,445 / 1,317,672 and 5,000,432 / 1,525,009 the day before, when landing was the same as
  // initial. Each budget is set about ten per cent above its measurement.
  entry: { raw: 1_660_000, gzip: 510_000 },
  initial: { raw: 2_185_000, gzip: 672_000 },
  landing: { raw: 3_425_000, gzip: 1_107_000 },
}

/**
 * How much larger than main an over-budget build may be before it counts as
 * adding weight. Raw sizes of the same source are identical; gzip moves by a
 * few bytes when chunk names change, and a new lazy page adds its route and
 * its chunk's name (about 200 bytes) to the entry.
 */
export const BASELINE_TOLERANCE = { raw: 1_024, gzip: 512 }

/** Supported admin locales whose static JSON assets must be emitted in `admin-assets/`. */
export const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']

/** The screen a person lands on. Its chunk and that chunk's static imports are the `landing` size. */
export const LANDING_SCREEN = 'src/pages/ChannelsPage.tsx'

const SIZES = ['entry', 'initial', 'landing']
const BUDGETED_KINDS = ['raw', 'gzip']
const number = (value) => value.toLocaleString('en-US')

/**
 * Where a build's records live: beside the output directory, never in it.
 * Everything in `dist` is served and enters the native release inventory.
 * vite.config.ts moves Vite's manifest here by the same rule.
 */
export const recordDirectory = (distDir) => join(dirname(resolve(distDir)), 'build', basename(resolve(distDir)))

const assetPaths = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1])

/** The entry script and the modules preloaded beside it, as dist-relative paths. */
export const initialScripts = (html) => {
  const [entry, ...extra] = assetPaths(html, /<script\b[^>]*type="module"[^>]*\ssrc="\/([^"]+)"/g)
  if (!entry || extra.length) throw new Error('index.html must load exactly one module entry script')
  return { entry, preloads: assetPaths(html, /<link\b[^>]*rel="modulepreload"[^>]*\shref="\/([^"]+)"/g) }
}

/**
 * The chunk that holds the landing screen, and that chunk with everything it
 * imports statically. Vite can list a merged conversation chunk under the
 * source path of another module. Its emitted name still identifies it.
 */
export const landingScripts = (manifest, entry) => {
  if (!Object.values(manifest).some((chunk) => chunk.isEntry && chunk.file === entry)) {
    throw new Error(`Vite's manifest does not describe ${entry}: it was written by another build`)
  }
  const screenKey = manifest[LANDING_SCREEN] ? LANDING_SCREEN : Object.keys(manifest)
    .find((key) => /^admin-assets\/ChannelsPage-[\w-]+\.js$/.test(manifest[key].file))
  if (!screenKey) return { chunk: null, files: [] }
  const files = new Set()
  const visit = (key) => {
    const chunk = manifest[key]
    if (!chunk) throw new Error(`Vite's manifest names ${key} as an import and does not describe it`)
    if (files.has(chunk.file)) return
    files.add(chunk.file)
    for (const imported of chunk.imports ?? []) visit(imported)
  }
  visit(screenKey)
  return { chunk: manifest[screenKey].file, files: [...files] }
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

/** Every supported language must ship as a precompressed static JSON asset, with no compiled locale JS chunk. */
const localeAssetFailures = async (distDir) => {
  const assets = join(distDir, ASSETS_DIR)
  const names = await readdir(assets)
  const failures = []
  const compiled = names.filter((name) => /^locale-.+\.m?js$/.test(name) && !/\.(br|gz)\.m?js$/.test(name)).sort()
  for (const name of compiled) {
    failures.push(`unexpected compiled locale JS chunk ${name}; locale catalogs must ship as static JSON assets`)
  }
  const rawLocales = names.filter((name) => /^locale-.+-[^./]+\.json$/.test(name) && !/\.(br|gz)\.json$/.test(name))
  if (!rawLocales.length) {
    failures.push('no locale-<code>-<hash>.json assets found; the static per-language catalog emit is missing')
    return failures
  }
  const nameSet = new Set(names)
  for (const locale of LOCALES) {
    const pattern = new RegExp(`^locale-${locale}-[^./]+\\.json$`)
    const matches = rawLocales.filter((name) => pattern.test(name))
    if (!matches.length) {
      failures.push(`missing static locale asset for ${locale}`)
      continue
    }
    for (const file of matches) {
      const path = join(assets, file)
      try {
        const parsed = JSON.parse(await readFile(path, 'utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) {
          failures.push(`${file} is not a non-empty JSON catalog object`)
        }
      } catch (error) {
        failures.push(`${file} is not valid JSON (${error.message})`)
      }
      for (const encoding of ['gz', 'br']) {
        const compressedName = basename(precompressedPath(file, encoding))
        if (!nameSet.has(compressedName)) {
          failures.push(`${join(assets, compressedName)} is missing; run scripts/precompress-dist.mjs first`)
        }
      }
    }
  }
  return failures
}

const readManifest = async (distDir, manifestPath) => {
  const candidates = manifestPath ? [manifestPath]
    : [join(recordDirectory(distDir), 'vite-manifest.json'), join(distDir, '.vite', 'manifest.json')]
  for (const candidate of candidates) {
    try {
      return JSON.parse(await readFile(candidate, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`${candidate} is not a readable Vite manifest: ${error.message}`)
    }
  }
  throw new Error(`Vite's manifest is missing (looked for ${candidates.join(', ')}); build with admin/vite.config.ts`)
}

/** What a build weighs, and whether its static locale JSON assets are intact. */
export const measureBundle = async (distDir, { manifestPath } = {}) => {
  const { entry, preloads } = initialScripts(await readFile(join(distDir, 'index.html'), 'utf8'))
  const landing = landingScripts(await readManifest(distDir, manifestPath), entry)
  const initialFiles = [entry, ...preloads]
  const landingFiles = [...new Set([...initialFiles, ...landing.files])]
  const measured = new Map(await Promise.all(landingFiles.map(async (path) => [path, await sizeOf(distDir, path)])))
  const total = (files) => sum(files.map((path) => measured.get(path)))
  return {
    entry,
    preloads,
    landing: { screen: LANDING_SCREEN, chunk: landing.chunk, files: landingFiles },
    sizes: { entry: measured.get(entry), initial: total(initialFiles), landing: total(landingFiles) },
    localeFailures: await localeAssetFailures(distDir),
  }
}

/**
 * Every size over its budget. With a measurement of main, each says how much
 * of it this build added and whether that is within the tolerance.
 */
export const overBudget = ({ sizes, budgets = BUDGETS, baseline = null, tolerance = BASELINE_TOLERANCE }) => {
  const over = []
  for (const name of SIZES) {
    const budget = budgets[name]
    if (!budget || !sizes[name]) continue
    for (const kind of BUDGETED_KINDS) {
      const measured = sizes[name][kind]
      if (measured <= budget[kind]) continue
      const main = baseline?.sizes?.[name]?.[kind]
      over.push({
        name, kind, measured, budget: budget[kind], over: measured - budget[kind],
        ...(Number.isSafeInteger(main)
          ? { main, added: measured - main, tolerated: measured - main <= tolerance[kind] }
          : {}),
      })
    }
  }
  return over
}

const describeOverage = (size, { baseline, tolerance, enforce }) => {
  const what = `${size.name} ${size.kind} ${number(size.measured)} bytes is ${number(size.over)} over its budget of`
    + ` ${number(size.budget)}`
  if (size.main === undefined) {
    return enforce ? `${what}. There is no measurement of main to compare with, so the budget applies as it stands.`
      : `${what}.`
  }
  const main = `main's ${number(size.main)}${baseline?.commit ? ` at ${baseline.commit.slice(0, 10)}` : ''}`
  if (size.added <= 0) return `${what}. main is over: this build is no larger than ${main}.`
  const allowed = `${number(tolerance[size.kind])} bytes allowed`
  return size.tolerated
    ? `${what}. main is over: this build is ${number(size.added)} bytes larger than ${main}, within the ${allowed}.`
    : `${what}, and ${number(size.added)} bytes larger than ${main}: more than the ${allowed}.`
}

/**
 * The size decision, in words. A build that decides (`enforce`) fails on every
 * size that is over its budget and not excused by main's measurement; a build
 * that reports fails on none. `notes` are the overages that do not fail.
 */
export const judgeSizes = ({ sizes, budgets = BUDGETS, baseline = null, tolerance = BASELINE_TOLERANCE, enforce }) => {
  const over = overBudget({ sizes, budgets, baseline, tolerance })
  const failures = []
  const notes = []
  for (const size of over) {
    (enforce && !size.tolerated ? failures : notes).push(describeOverage(size, { baseline, tolerance, enforce }))
  }
  return { over, failures, notes }
}

/** A measurement another build wrote, or the reason there is none. */
export const readBaseline = async (path) => {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return { baseline: null, reason: `${path} does not exist` }
    throw error
  }
  let baseline
  try {
    baseline = JSON.parse(text)
  } catch {
    return { baseline: null, reason: `${path} is not JSON` }
  }
  const complete = baseline?.schema === 1 && SIZES.some((name) => BUDGETED_KINDS
    .every((kind) => Number.isSafeInteger(baseline.sizes?.[name]?.[kind])))
  return complete ? { baseline, reason: null } : { baseline: null, reason: `${path} is not a bundle measurement` }
}

/** The measurement as it is written to disk and saved by CI for later runs to compare with. */
export const measurementRecord = ({ measured, over, commit = null, budgets = BUDGETS, tolerance = BASELINE_TOLERANCE }) => ({
  schema: 1,
  commit,
  entry: measured.entry,
  preloads: measured.preloads,
  landing: measured.landing,
  sizes: measured.sizes,
  budgets,
  tolerance,
  over,
})

const parseArguments = (argv) => {
  const options = { distDir: null, report: false, enforce: false, baseline: null, out: null, manifest: null }
  const valued = { '--baseline': 'baseline', '--out': 'out', '--manifest': 'manifest' }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--report' || argument === '--enforce') options[argument.slice(2)] = true
    else if (valued[argument]) {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${argument} needs a file`)
      options[valued[argument]] = value
      index += 1
    } else if (argument.startsWith('--')) throw new Error(`Unknown option ${argument}`)
    else if (options.distDir) throw new Error(`Unexpected argument ${argument}`)
    else options.distDir = argument
  }
  if (options.report && options.enforce) throw new Error('--report and --enforce exclude each other')
  return options
}

const run = async () => {
  const options = parseArguments(process.argv.slice(2))
  const distDir = options.distDir ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  // Under CI the workflow decides in its own step, where main's measurement is known.
  const enforce = options.enforce || (!options.report && !process.env.CI)
  const measured = await measureBundle(distDir, { manifestPath: options.manifest })
  const { baseline, reason } = options.baseline ? await readBaseline(options.baseline) : { baseline: null, reason: null }
  const { over, failures: tooLarge, notes } = judgeSizes({ sizes: measured.sizes, baseline, enforce })
  const record = measurementRecord({ measured, over, commit: process.env.GITHUB_SHA || null })
  const out = options.out ?? join(recordDirectory(distDir), 'bundle-size.json')
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, `${JSON.stringify(record, null, 2)}\n`)

  console.log(`admin entry ${measured.entry}; preloaded ${measured.preloads.join(', ') || 'nothing'}`)
  console.log(measured.landing.chunk
    ? `  the conversation screen is ${measured.landing.chunk}; landing counts ${measured.landing.files.length} files`
    : '  the conversation screen is part of the entry, so landing equals initial')
  for (const name of SIZES) {
    const size = measured.sizes[name]
    const budget = BUDGETS[name]
    const main = baseline?.sizes?.[name]
    console.log(`  ${name}: ${number(size.raw)} raw, ${number(size.gzip)} gzip, ${number(size.brotli)} br (`
      + (budget ? `budget ${number(budget.raw)} raw, ${number(budget.gzip)} gzip` : 'no budget set')
      + (main ? `; main ${number(main.raw)} raw, ${number(main.gzip)} gzip` : '') + ')')
  }
  if (options.baseline && !baseline) console.log(`  no measurement of main: ${reason}`)
  console.log(`  measurement written to ${out}`)
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `state=${over.length ? 'over' : 'under'}\n`)

  for (const note of notes) console.log(`  ${note}`)
  if (over.length && !enforce) {
    console.log(options.report ? '  Over budget. This run reports and does not fail on size.'
      : '  Over budget. Under CI the workflow decides in a step of its own.')
  }
  const failures = [...measured.localeFailures, ...tooLarge]
  if (failures.length) {
    console.error(`Admin bundle check failed:\n  ${failures.join('\n  ')}`)
    process.exit(1)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run().catch((error) => {
    console.error(`Admin bundle check failed: ${error.message}`)
    process.exit(1)
  })
}
