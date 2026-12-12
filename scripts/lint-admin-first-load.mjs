#!/usr/bin/env node

// First-load gate (docs/standards/admin/first-load.md): what a browser must
// download before the admin renders stays small because feature code is
// reached only through `import()`.
//
// Two rules, both over *static* imports (`import x from`, `export … from`,
// `import './x'`). `import type`, a clause of only `type` specifiers and
// `import()` are not static imports and are never reported.
//
//   shell     Following static imports from `main.tsx`, no module outside the
//             feature zone may import a module inside it. The feature zone is
//             `components/features/`, `pages/` and each family section.
//   doorway   Following static imports from the landing screen
//             (`pages/ChannelsPage.tsx`), nothing may import a feature module
//             named `…Dialog`, `…Drawer`, `…Sheet` or `…Modal` (or their plural):
//             a surface a person opens with a press loads when it is opened.
//             A `use…` hook is not a surface; what it imports is checked.
//
// The allowlist is every offending edge on the day the gate landed. It only
// shrinks: an entry whose edge is gone fails the run until its line is deleted.
//
//   node scripts/lint-admin-first-load.mjs            the gate
//   node scripts/lint-admin-first-load.mjs --list     every current edge, allowlisted or not
//   node scripts/lint-admin-first-load.mjs --why <admin/src/path>   the import chain that loads a module first

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWLIST } from './admin-first-load-allowlist.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = 'admin/src'
const ENTRY = `${SRC}/main.tsx`
const LANDING = `${SRC}/pages/ChannelsPage.tsx`

// The auth gate (sign-in included), the catch-all and the error screen render
// before, or instead of, any lazy screen: the error screen is what a failed
// `import()` shows.
const BOOT_PAGES = new Set([
  'BootstrapPage.tsx', 'LoginPage.tsx', 'LoginRoute.tsx', 'NotFoundPage.tsx', 'RouteErrorPage.tsx',
])
// A family section's route table and surface rows are registries of lazy
// screens, gathered by the shell; they are held to the shell rule themselves.
const FAMILY_REGISTRY = /^family\/[^/]+\/(?:routes\.tsx|surfaces\.ts)$/
const DOORWAY_NAME = /\/(?!use[A-Z])[^/]*(?:Dialog|Drawer|Sheet|Modal)s?\.tsx$/

export const isFeatureModule = (file) => {
  const rel = file.slice(SRC.length + 1)
  if (rel.startsWith('components/features/')) return true
  if (rel.startsWith('pages/login/')) return false
  if (rel.startsWith('pages/')) return !(rel.split('/').length === 2 && BOOT_PAGES.has(rel.slice('pages/'.length)))
  if (rel.startsWith('family/')) return !rel.startsWith('family/shell/') && !FAMILY_REGISTRY.test(rel)
  return false
}
export const isDoorwayModule = (file) => file.startsWith(`${SRC}/components/features/`) && DOORWAY_NAME.test(file)

const IMPORT_FROM = /(?:^|[\n;])[ \t]*import\s+([^'";]*?)\s*from\s*['"]([^'"\n]+)['"]/g
const IMPORT_SIDE_EFFECT = /(?:^|[\n;])[ \t]*import\s*['"]([^'"\n]+)['"]/g
const EXPORT_FROM = /(?:^|[\n;])[ \t]*export\s+([^'";]*?)\s*from\s*['"]([^'"\n]+)['"]/g

const onlyTypes = (clause) => {
  const trimmed = clause.trim()
  if (/^type[\s{]/.test(trimmed)) return true
  const braces = /^\{([\s\S]*)\}$/.exec(trimmed)
  if (!braces) return false
  const names = braces[1].split(',').map((name) => name.trim()).filter(Boolean)
  return names.length > 0 && names.every((name) => name.startsWith('type '))
}

/** Relative specifiers a module imports statically, as written. */
export const staticSpecifiers = (source) => {
  const found = []
  for (const [, clause, specifier] of source.matchAll(IMPORT_FROM)) if (!onlyTypes(clause)) found.push(specifier)
  for (const [, specifier] of source.matchAll(IMPORT_SIDE_EFFECT)) found.push(specifier)
  for (const [, clause, specifier] of source.matchAll(EXPORT_FROM)) if (!onlyTypes(clause)) found.push(specifier)
  return found.filter((specifier) => specifier.startsWith('.'))
}

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
const resolveSpecifier = (from, specifier) => {
  const bare = specifier.replace(/\?.*$/, '').replace(/\.js$/, '')
  const base = path.resolve(ROOT, path.dirname(from), bare)
  for (const extension of EXTENSIONS) {
    const candidate = base + extension
    if (/\.tsx?$/.test(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.relative(ROOT, candidate).split(path.sep).join('/')
    }
  }
  return null
}

const importsOf = new Map()
const staticImports = (file) => {
  if (!importsOf.has(file)) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    const targets = staticSpecifiers(source).map((specifier) => resolveSpecifier(file, specifier))
    importsOf.set(file, [...new Set(targets.filter((target) => target?.startsWith(`${SRC}/`)))])
  }
  return importsOf.get(file)
}

/** Every module reached from `root` through static imports, with the module that first reached it. */
const staticClosure = (root) => {
  const reachedFrom = new Map([[root, null]])
  const queue = [root]
  for (let index = 0; index < queue.length; index += 1) {
    for (const target of staticImports(queue[index])) {
      if (reachedFrom.has(target)) continue
      reachedFrom.set(target, queue[index])
      queue.push(target)
    }
  }
  return reachedFrom
}

const chain = (reachedFrom, file) => {
  const steps = []
  for (let step = file; step; step = reachedFrom.get(step)) steps.unshift(step)
  return steps
}

export const collectEdges = () => {
  const edges = { shell: [], doorway: [] }
  const first = staticClosure(ENTRY)
  for (const from of first.keys()) {
    if (isFeatureModule(from)) continue
    for (const to of staticImports(from)) if (isFeatureModule(to)) edges.shell.push(`${from} -> ${to}`)
  }
  const landing = staticClosure(LANDING)
  for (const from of landing.keys()) {
    if (isDoorwayModule(from)) continue
    for (const to of staticImports(from)) if (isDoorwayModule(to)) edges.doorway.push(`${from} -> ${to}`)
  }
  edges.shell.sort()
  edges.doorway.sort()
  return { edges, first, landing }
}

const HELP = {
  shell: [
    'The shell statically imports feature code, which puts that code in the first download of every screen.',
    'Load it with lazyDoorway()/lazy(), or move a small pure helper down to components/shared, facades or lib.',
  ],
  doorway: [
    'The landing screen statically imports a surface a person opens with a press.',
    'Load it with lazyDoorway() where it is opened, and preload it from its trigger.',
  ],
}

const main = () => {
  const args = process.argv.slice(2)
  const { edges, first, landing } = collectEdges()

  if (args[0] === '--why') {
    const file = args[1]?.split(path.sep).join('/')
    for (const [label, reached] of [['first download', first], ['landing screen', landing]]) {
      console.log(reached.has(file)
        ? `${label}:\n  ${chain(reached, file).join('\n  -> ')}`
        : `${label}: not loaded by static imports`)
    }
    return
  }
  if (args[0] === '--list') {
    for (const rule of ['shell', 'doorway']) {
      console.log(`# ${rule}: ${edges[rule].length} edges`)
      for (const edge of edges[rule]) console.log(`${ALLOWLIST[rule].has(edge) ? '  allowlisted' : '  NEW        '}  ${edge}`)
    }
    return
  }

  let failed = false
  for (const rule of ['shell', 'doorway']) {
    const current = new Set(edges[rule])
    const offending = edges[rule].filter((edge) => !ALLOWLIST[rule].has(edge))
    const stale = [...ALLOWLIST[rule].keys()].filter((edge) => !current.has(edge))
    if (offending.length > 0) {
      failed = true
      console.error([...HELP[rule], 'See docs/standards/admin/first-load.md.', '', ...offending, ''].join('\n'))
    }
    if (stale.length > 0) {
      failed = true
      console.error([
        `These allowlisted ${rule} edges no longer exist. Delete their lines from`,
        'scripts/admin-first-load-allowlist.mjs — the list only shrinks.',
        '',
        ...stale,
        '',
      ].join('\n'))
    }
  }
  if (failed) process.exit(1)
  console.log(`lint-admin-first-load: ${first.size} modules load first, ${landing.size} with the landing screen`
    + ` (${ALLOWLIST.shell.size} shell and ${ALLOWLIST.doorway.size} doorway edges allowlisted)`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
