#!/usr/bin/env node

// A part of an iOS screen that loads what it shows has to exist before it has
// anything to show.
//
// SwiftUI gives a `Group`'s modifiers to its content. A `Group` that draws
// nothing at first therefore never starts its `.task`, nothing is read, and the
// part never appears. Nothing fails either: the control is simply missing. This
// check finds a `Group` with `.task` or `.onAppear` whose content can be empty.
//
// To pass, draw `LoadStandIn()` where there is nothing yet. Where the empty
// state has nothing to load, say so in a comment that starts with
// `// May draw nothing:` on the line above the `Group`.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const ROOTS = ['mobile/modules', 'mobile/ios-app', 'packages/mobile-ui/ios']
const STARTS = new Set(['task', 'onAppear'])

/** The same text with comments and the words inside strings blanked, so braces can be counted. */
const blanked = (source) => source.replace(
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/g,
  (found) => found.replace(/[^\n"]/g, ' '),
)

/** Where the bracket opened at `open` closes. */
const closing = (text, open) => {
  const [up, down] = text[open] === '{' ? ['{', '}'] : ['(', ')']
  let depth = 0
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === up) depth += 1
    if (text[at] === down && (depth -= 1) === 0) return at
  }
  return text.length
}

const matchAt = (pattern, text, at) => {
  const sticky = new RegExp(pattern.source, 'y')
  sticky.lastIndex = at
  return sticky.exec(text)
}

/** The modifiers written after a view that ends at `at`. */
const modifiersAfter = (text, start) => {
  const names = []
  let at = start
  for (;;) {
    const next = matchAt(/\s*\.(\w+)/, text, at)
    if (!next) return names
    names.push(next[1])
    at += next[0].length
    for (;;) {
      const open = matchAt(/ *[({]/, text, at)
      if (!open) break
      at = closing(text, at + open[0].length - 1) + 1
    }
  }
}

/** Whether a view builder's text can produce no view at all. */
export const mayBeEmpty = (body) => {
  let at = 0
  while (at < body.length) {
    const space = matchAt(/\s+/, body, at)
    if (space) at += space[0].length
    if (at >= body.length) return true
    if (matchAt(/let\b|var\b/, body, at)) {
      // A value for the views below; its expression ends where the next statement starts.
      const end = matchAt(/[^\n]*(?:\n\s*[.?:&|+][^\n]*)*/, body, at)
      at += end[0].length
    } else if (matchAt(/if\b/, body, at)) {
      const branches = []
      let otherwise = false
      for (;;) {
        const open = body.indexOf('{', at)
        const close = closing(body, open)
        branches.push(body.slice(open + 1, close))
        at = close + 1
        if (otherwise) break
        const next = matchAt(/\s*else\b(\s+if\b)?/, body, at)
        if (!next) break
        at += next[0].length
        otherwise = !next[1]
      }
      if (otherwise && !branches.some(mayBeEmpty)) return false
    } else if (matchAt(/switch\b/, body, at)) {
      const open = body.indexOf('{', at)
      const close = closing(body, open)
      const cases = body.slice(open + 1, close).split(/\n\s*(?:case\b[^\n]*:|default:)/).slice(1)
      if (cases.length > 0 && !cases.some(mayBeEmpty)) return false
      at = close + 1
    } else if (matchAt(/EmptyView\(\)/, body, at)) {
      at += 'EmptyView()'.length
    } else {
      return false
    }
  }
  return true
}

/** The lines of a Swift file on which a loader can never start. */
export const silentLoaders = (source) => {
  const text = blanked(source)
  const lines = source.split('\n')
  const found = []
  for (const match of text.matchAll(/\bGroup\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const close = closing(text, open)
    if (!modifiersAfter(text, close + 1).some((name) => STARTS.has(name))) continue
    if (!mayBeEmpty(text.slice(open + 1, close))) continue
    // One stand-in is enough where several parts may each be missing.
    if (text.slice(open, close).includes('LoadStandIn()')) continue
    const line = source.slice(0, match.index).split('\n').length
    if (/^\s*\/\/ May draw nothing: \S/.test(lines[line - 2] ?? '')) continue
    found.push(line)
  }
  return found
}

const swiftFiles = (folder) => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  const at = path.join(folder, entry.name)
  if (entry.isDirectory()) return ['node_modules', 'Pods', '.build', 'Generated'].includes(entry.name) ? [] : swiftFiles(at)
  return entry.name.endsWith('.swift') ? [at] : []
})

const main = () => {
  const problems = ROOTS.flatMap((root) => swiftFiles(path.join(REPO_ROOT, root))).flatMap((file) =>
    silentLoaders(fs.readFileSync(file, 'utf8')).map((line) => `${path.relative(REPO_ROOT, file)}:${line}`))
  if (problems.length === 0) return
  console.error('These views load what they show, but draw nothing at first, so SwiftUI never starts the load:')
  for (const problem of problems) console.error(`  ${problem}`)
  console.error('Draw `LoadStandIn()` where there is nothing yet (see the top of scripts/lint-swift-loaders.mjs).')
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
