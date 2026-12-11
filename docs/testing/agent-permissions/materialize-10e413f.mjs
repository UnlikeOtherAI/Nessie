import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const manifest = JSON.parse(readFileSync(new URL('./candidate-10e413f-source.json', import.meta.url)))
const [priorPath, mode = '--inventory', preparedPath, preparedHash, ...extra] = process.argv.slice(2)
if (!priorPath || !['--inventory', '--diff'].includes(mode) || extra.length ||
    Boolean(preparedPath) !== Boolean(preparedHash) || preparedPath && mode !== '--diff') {
  throw new Error('Usage: node materialize-10e413f.mjs PRIOR_INVENTORY [--inventory|--diff [PREPARED_REGISTER SHA256]]')
}
const root = git('rev-parse', '--show-toplevel')
if (resolve(root) !== process.cwd() || git('rev-parse', 'HEAD') !== manifest.revision ||
    git('rev-parse', 'HEAD^{tree}') !== manifest.tree ||
    git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none')) {
  throw new Error('Expected the named clean candidate checkout')
}
const bytes = readFileSync(priorPath)
if (hash(bytes) !== manifest.previousInventorySha256) throw new Error('Prior inventory digest differs')
const prior = JSON.parse(bytes)
if (prior.sourceRevision !== manifest.previousRevision) throw new Error('Prior inventory product revision differs')
const { caseKey } = await import(pathToFileURL(join(root, 'scripts/agent-permissions/score.mjs')))
const dimensionNames = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const keyValue = values => Object.fromEntries(dimensionNames.map((name, index) => [name, values[index]]))
const sourceCache = new Map()
function sourceCheck(source) {
  const [file, anchor] = source.split('#')
  if (!sourceCache.has(file)) sourceCache.set(file, readFileSync(join(root, file), 'utf8'))
  if (anchor && !sourceCache.get(file).includes(anchor)) throw new Error('Missing candidate source anchor ' + source)
}
function index(rows, label) {
  if (!Array.isArray(rows)) throw new Error('Missing ' + label + ' cases')
  const entries = new Map()
  for (const row of rows) {
    const key = caseKey(row)
    if (entries.has(key)) throw new Error('Duplicate ' + label + ' full key ' + key)
    entries.set(key, row)
  }
  return entries
}

const groups = new Map()
const cases = index(prior.cases, 'prior')
const priorKeys = new Set(cases.keys())
for (const group of manifest.groups) {
  sourceCheck(group.evidence)
  for (const entry of group.affected) {
    if (groups.has(entry)) throw new Error('Entry belongs to more than one evidence group: ' + entry)
    groups.set(entry, group)
  }
}
function observations(row, group, comparator) {
  const noStart = row.stage === 'control' && /^(hold|withhold|refuse|reconcile-existing)/.test(row.operation)
  return {
    status: 'open-on-exact-revision',
    priorEvidenceStatus: group.status,
    priorEvidence: group.evidence,
    apiComparator: comparator ?? 'same-principal-not-yet-mapped-at-full-key',
    required: [
      { side: 'api', arm: 'allow', observation: 'Authenticate the matched principal and read or commit the expected fixture effect.', state: 'uncollected-for-key' },
      { side: 'api', arm: 'deny', observation: 'Exercise the exact restricted resource, grant or target under the same API principal.', state: 'uncollected-for-key' },
      { side: 'agent', arm: 'allow', observation: 'Use the real entry operation to observe the permitted effect, or the scoped zero-start control.', state: 'uncollected-for-key' },
      { side: 'agent', arm: 'deny', observation: 'Observe the refusal or withheld effect and verify zero forbidden delivery.', state: 'uncollected-for-key' },
    ],
    ...(noStart ? { expectedNewStarts: 0 } : {}),
  }
}
const affected = []
for (const [key, row] of cases) {
  const group = groups.get(row.entry)
  if (!group) continue
  sourceCheck(row.source)
  const runtime = observations(row, group, row.apiComparator?.status)
  cases.set(key, { ...row, owner: group.owner, runtime })
  affected.push({ key: JSON.parse(key), owner: group.owner, source: row.source, runtime })
}
const added = []
for (const group of manifest.groups) {
  for (const row of group.rows) {
    if (row.length !== 8) throw new Error('Malformed source row')
    const dimensions = keyValue(row)
    const source = row[6]
    sourceCheck(source)
    const key = caseKey(dimensions)
    if (cases.has(key)) throw new Error('Full-key collision in candidate additions: ' + key)
    const runtime = observations(dimensions, group, row[7])
    const entry = { ...dimensions, source, owner: group.owner, runtime }
    cases.set(key, entry)
    added.push({ key: JSON.parse(key), owner: group.owner, source, runtime })
  }
}
const unsupported = [...prior.unsupported, ...manifest.unsupported.map(([entry, source, reason]) => {
  sourceCheck(source)
  return { entry, source, reason, owner: groups.get(entry)?.owner }
})]
const touched = [...affected, ...added]
const inventory = {
  ...prior,
  sourceRevision: manifest.revision,
  sourceTree: manifest.tree,
  cases: [...cases.values()],
  unsupported,
  candidateReconciliation: { previousRevision: manifest.previousRevision, previousDigest: manifest.previousInventorySha256 },
}
const serialized = JSON.stringify(inventory) + '\n'
let prepared = { status: 'no-revision-matched-prepared-full-key-register-supplied', missing: null, extra: null }
if (preparedPath) {
  const preparedBytes = readFileSync(preparedPath)
  if (hash(preparedBytes) !== preparedHash) throw new Error('Prepared register digest differs')
  const register = JSON.parse(preparedBytes)
  if ((register.build ?? register.sourceRevision) !== manifest.revision) throw new Error('Prepared register revision differs')
  const keys = index(register.cases, 'prepared')
  prepared = {
    status: 'compared-by-full-key',
    missing: [...cases.keys()].filter(key => !keys.has(key)).map(JSON.parse),
    extra: [...keys.keys()].filter(key => !cases.has(key)).map(JSON.parse),
  }
}
const delta = {
  sourceRevision: manifest.revision,
  sourceTree: manifest.tree,
  sha256: hash(serialized),
  caseCount: inventory.cases.length,
  openedDispositions: inventory.unclassified.length,
  affectedPreviouslyFrozen: affected.length,
  newlyAdded: added.length,
  missingFromPrior: [...cases.keys()].filter(key => !priorKeys.has(key)).map(JSON.parse),
  extraInPrior: [...priorKeys].filter(key => !cases.has(key)).map(JSON.parse),
  prepared,
  touched,
}
process.stdout.write(mode === '--diff' ? JSON.stringify(delta) + '\n' : serialized)
