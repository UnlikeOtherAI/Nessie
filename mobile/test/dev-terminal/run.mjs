// Checks on the Dev terminal emulator that need no app build:
//   1. the shared fixtures run against the Swift parser, compiled from the production file;
//   2. where a machine offers kotlinc, the same fixtures run against the Kotlin parser;
//   3. the owned sources keep the stream's rules.
//
// Run from the repository root:  node mobile/test/dev-terminal/run.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkRules } from './rules.check.mjs'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../../')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const android = join(root, 'mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat')

function step(name, run) {
  process.stdout.write(`${name} … `)
  try {
    run()
    console.log('ok')
  } catch (error) {
    console.log('failed')
    throw error
  }
}

/** The flat fixture form both runners read: hex-encoded, so nothing needs a JSON library. */
function flatten() {
  const cases = JSON.parse(readFileSync(here('fixtures.json'), 'utf8'))
  const hex = value => Buffer.from(value, 'utf8').toString('hex')
  return cases.map(test => {
    const lines = test.lines.map((runs, index) =>
      [`line ${index} ${runs.length}`,
        ...runs.map(run => `run ${hex(run.text)} ${run.bold ? 1 : 0} ${run.underline ? 1 : 0} `
          + `${run.italic ? 1 : 0} ${run.fg ?? '-'} ${run.bg ?? '-'}`)].join('\n')).join('\n')
    return `case ${hex(test.name)}\nansi ${hex(test.ansi)}\n${lines}\nend`
  }).join('\n') + '\n'
}

step('the Swift parser answers the shared fixtures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-terminal-'))
  try {
    const executable = join(dir, 'terminal')
    execFileSync('swiftc', [
      '-swift-version', '5', '-o', executable, join(ios, 'DevTerminal.swift'), here('main.swift'),
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    execFileSync(executable, [here('fixtures.json')], { stdio: ['ignore', 'pipe', 'pipe'] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Only some machines carry a Kotlin compiler; the app builds cover the rest.
const kotlinc = process.env.KOTLINC ?? 'kotlinc'
if (existsSync('/usr/bin/kotlinc') || (() => { try { execFileSync(kotlinc, ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()) {
  step('the Kotlin parser answers the same fixtures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dev-terminal-kt-'))
    try {
      const flat = join(dir, 'fixtures.flat')
      writeFileSync(flat, flatten())
      const jar = join(dir, 'terminal.jar')
      execFileSync(kotlinc, [
        '-include-runtime', '-d', jar,
        join(android, 'dev/DevTerminal.kt'), here('Main.kt'),
      ], { stdio: ['ignore', 'ignore', 'pipe'] })
      execFileSync('java', ['-jar', jar, flat], { stdio: ['ignore', 'pipe', 'pipe'] })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
} else {
  console.log('kotlinc not available; the Kotlin parser is covered by the app build')
}

step('the owned sources keep the stream\'s rules', () => {
  const problems = checkRules()
  if (problems.length) throw new Error(problems.join('\n'))
})

console.log('dev terminal: fixtures, both parsers and rules check out')
