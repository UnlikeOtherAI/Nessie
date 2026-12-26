#!/usr/bin/env node

// Fails when the family library and its catalogue disagree:
//  - a public component is in one half of the library and not in catalogue/components.json;
//  - an entry names a component a half does not have;
//  - an entry leaves a half out and does not say why.
// Run with `pnpm lint:family-ui` from the repository, or `node scripts/check-catalogue.mjs` here.

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
const sources = (dir, extension) => readdirSync(join(root, dir), { recursive: true })
  .map((file) => String(file).replaceAll('\\', '/'))
  .filter((file) => file.endsWith(extension) && !file.includes('.generated.'))
  .map((file) => read(`${dir}/${file}`)).join('\n')
const names = (source, pattern) => new Set([...source.matchAll(pattern)].map((match) => match[1]))

/** What each half gives the apps to draw with. Types that carry data are not components. */
export const components = {
  web: names(sources('src', '.tsx'), /^export const (Fam[A-Z]\w*) = \(/gm),
  swift: names(sources('ios/Sources', '.swift'), /^public struct (Fam\w+)(?:<[^{]*?>)?: (?:View|ButtonStyle)\b/gm),
  kotlin: names(sources('android/nessie-family-ui/src/main', '.kt'),
    /^(?:@[\w.]+(?:\([^)\n]*\))?\n)*@Composable\n(?:@[\w.]+(?:\([^)\n]*\))?\n)*fun (?:<[^>]+> )?(Fam\w+)\(/gm),
}
const halves = Object.keys(components)

export function problemsIn(catalogue, declared = components) {
  const problems = []
  const listed = Object.fromEntries(halves.map((half) => [half, new Set()]))
  for (const entry of catalogue.components) {
    const label = entry.web ?? entry.swift ?? entry.kotlin ?? '(no name)'
    if (!entry.use) problems.push(`${label}: "use" is missing`)
    if (!['proposed', 'approved'].includes(entry.status)) {
      problems.push(`${label}: status is "${entry.status}", not proposed or approved`)
    }
    for (const half of halves) {
      const name = entry[half]
      if (name === null && entry.note) continue
      if (typeof name !== 'string') problems.push(`${label}: no ${half} component, and no note saying why`)
      else if (!declared[half].has(name)) problems.push(`${label}: the ${half} half has no ${name}`)
      else if (listed[half].has(name)) problems.push(`${label}: ${name} is listed twice for ${half}`)
      else listed[half].add(name)
    }
  }
  for (const half of halves) {
    for (const name of declared[half]) {
      if (!listed[half].has(name)) problems.push(`${name} is in the ${half} half and not in catalogue/components.json`)
    }
  }
  return problems
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const catalogue = JSON.parse(read('catalogue/components.json'))
  const problems = problemsIn(catalogue)
  if (problems.length > 0) {
    console.error(`The family design system and its catalogue disagree (${problems.length}):`)
    for (const problem of problems) console.error(`  - ${problem}`)
    console.error('Fix the library or packages/family-ui/catalogue/components.json.')
    process.exit(1)
  }
  const approved = catalogue.components.filter((entry) => entry.status === 'approved').length
  console.log(`Family design system: ${catalogue.components.length} components, ${approved} approved.`)
}
