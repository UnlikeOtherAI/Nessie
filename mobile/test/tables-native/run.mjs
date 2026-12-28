// Checks on the native tables and dashboards screens that need no app build:
//   1. every wire fixture parses with the schema it claims to be;
//   2. the iOS logic, compiled from the production files, answers the fixtures;
//   3. both string catalogues hold what the screens name, in every language;
//   4. the owned sources keep the stream's rules.
// The screens themselves are type-checked and built by the app builds.
//
// Run from the repository root:  node mobile/test/tables-native/run.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCatalogue, serialize } from './catalogue.mjs'
import { checkRules } from './rules.check.mjs'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../../')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const areas = ['Tables', 'Dashboards']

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

/** The production files the logic is compiled from: the models and rules, nothing that draws. */
const LOGIC = [
  'Tables/TablesModels.swift', 'Tables/TablesQueryModel.swift', 'Tables/TablesQueryDocument.swift',
  'Tables/TablesConditions.swift', 'Tables/TableCellFormat.swift', 'Tables/TablesWriteModels.swift', 'Tables/TablesDecode.swift',
  'Tables/TableRowEdit.swift', 'Tables/TableClipboard.swift', 'Tables/TableCellOverlay.swift', 'Tables/TableGridShape.swift',
  'Tables/TableImportDirectory.swift', 'Tables/TableRowTargets.swift',
]

// A Mac that only has Xcode leaves this one to the portable mobile check.
if (!process.argv.includes('--no-fixtures')) step('every fixture parses with its schema', () => {
  execFileSync('pnpm', ['exec', 'tsx', here('fixtures.check.mjs')], {
    cwd: join(root, 'mobile'), stdio: ['ignore', 'ignore', 'pipe'],
  })
})

step('the iOS logic answers the fixtures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tables-native-'))
  try {
    const executable = join(dir, 'tables')
    execFileSync('swiftc', [
      '-swift-version', '5', '-o', executable, join(ios, 'ChatWire.swift'), ...LOGIC.map(name => join(ios, name)),
      here('grid.swift'), here('import-directory.swift'), here('main.swift'),
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    execFileSync(executable, [here('fixtures')], { stdio: 'inherit' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

step('both string catalogues hold what the screens name', () => {
  for (const area of areas) {
    const path = join(ios, `${area}.xcstrings`)
    if (readFileSync(path, 'utf8') !== serialize(buildCatalogue(area))) {
      throw new Error(`${area}.xcstrings is out of date: run node mobile/test/tables-native/catalogue.mjs`)
    }
  }
})

step('the owned sources keep the stream\'s rules', () => {
  const problems = areas.flatMap(checkRules)
  if (problems.length) throw new Error(problems.join('\n'))
})

console.log('native tables and dashboards: fixtures, logic, catalogues and rules check out')
