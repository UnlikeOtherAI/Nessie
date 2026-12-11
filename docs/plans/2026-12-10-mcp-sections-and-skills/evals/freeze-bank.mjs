// Freeze the pilot's task bank against a seeded fixture (README "The bank").
//
//   node freeze-bank.mjs --seed <integer> --out <folder outside every checkout>
//       The held-out bank, for the custodian: tasks in the clear, the answer key sealed with
//       MCP_P6_KEY_PASSPHRASE, and commitment.json with the two SHA-256 values that go on the epic.
//
//   node freeze-bank.mjs --development --seed <integer> --out <folder>
//       The development bank: the same generator, the key in the clear, marked so the scorer never
//       issues a verdict from it. For writing skills and for the dry run.
//
// The fixture comes from MCP_P6_FIXTURE_FILE, or <out>/fixture.json. Nothing here touches a server.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { generateBank } from './bank.mjs'
import { COMMITMENT_FILE, seal } from './key.mjs'
import { PROTOCOL, SAMPLE_PER_LANE, assertOutsideCheckout, env, fail, outDir, readJson, runHeader, sha256 } from './lib.mjs'

const SCRIPT = 'freeze-bank'
const args = process.argv.slice(2)
const value = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}
const development = args.includes('--development')
const seed = Number(value('--seed'))
const out = value('--out')

if (!Number.isInteger(seed) || seed < 1) fail(SCRIPT, 'pass --seed <integer>: the custodian\'s seed')
if (!out) fail(SCRIPT, 'pass --out <folder>: an absolute folder outside every git checkout')

const folder = assertOutsideCheckout(SCRIPT, '--out', out)
const fixturePath = env('MCP_P6_FIXTURE_FILE', existsSync(join(folder, 'fixture.json'))
  ? join(folder, 'fixture.json') : join(outDir(SCRIPT), 'fixture.json'))
if (!existsSync(fixturePath)) fail(SCRIPT, `fixture file not found: ${fixturePath} (run seed-fixture.ts first)`)
const fixture = readJson(fixturePath)
if (fixture.protocol !== PROTOCOL) fail(SCRIPT, `the fixture file is not one the seed wrote: ${fixturePath}`)
mkdirSync(folder, { recursive: true })

const { bank, key } = generateBank(fixture, { seed, perLane: SAMPLE_PER_LANE, development })
const bankBytes = `${JSON.stringify(bank, null, 2)}\n`
const keyBytes = `${JSON.stringify(key, null, 2)}\n`

if (development) {
  writeFileSync(join(out, 'development.key.json'), keyBytes)
} else {
  const passphrase = process.env.MCP_P6_KEY_PASSPHRASE?.trim()
  if (!passphrase) fail(SCRIPT, 'MCP_P6_KEY_PASSPHRASE is not set. It seals the key; the custodian holds it.', 4)
  if (passphrase.length < 16) fail(SCRIPT, 'MCP_P6_KEY_PASSPHRASE is shorter than 16 characters', 4)
  writeFileSync(join(out, 'key.sealed.json'), `${JSON.stringify({
    protocol: key.protocol, keySha256: sha256(keyBytes), sealed: seal(keyBytes, passphrase),
  }, null, 2)}\n`)
}
writeFileSync(join(out, 'bank.json'), bankBytes)
const commitment = {
  ...runHeader(import.meta.url, { script: SCRIPT }),
  development,
  seed,
  fingerprint: fixture.fingerprint,
  bank: sha256(bankBytes),
  key: sha256(keyBytes),
  items: bank.items.length,
  perLane: bank.perLane,
}
writeFileSync(join(out, COMMITMENT_FILE), `${JSON.stringify(commitment, null, 2)}\n`)
console.log(JSON.stringify({
  out, development, items: bank.items.length,
  groups: Object.fromEntries(['workflow', 'handover', 'scope'].map(group =>
    [group, bank.items.filter(item => (item.credential === 'no-documents' ? 'scope' : item.group) === group).length])),
  languages: Object.fromEntries(['en', 'cs', 'de'].map(language =>
    [language, bank.items.filter(item => item.language === language).length])),
  ...commitment,
}, null, 2))
