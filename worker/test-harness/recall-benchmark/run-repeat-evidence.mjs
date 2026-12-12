import { readFileSync } from 'node:fs'

import { attributeRecordedRepeatedEvidence } from './repeat-evidence-native.mjs'
import { replayRepeatedEvidence } from './repeat-evidence-replay.mjs'
import { createStrataTokenOffsets } from './strata-token-offsets.mjs'

const frozen = JSON.parse(readFileSync(new URL('./repeat-evidence-freeze.json', import.meta.url), 'utf8'))
const [receiptRoot, python, source, pack, ...extra] = process.argv.slice(2)
if (!pack || extra.length) {
  throw new Error('Usage: node run-repeat-evidence.mjs <native-receipts> <python> <strata_tokenizer.py> <tokenizer-dir>')
}

const native = attributeRecordedRepeatedEvidence(receiptRoot, frozen)
const tokenize = createStrataTokenOffsets({ python, source, pack, tokenizer: frozen.native.tokenizer })
const stress = replayRepeatedEvidence(frozen, payload => tokenize(payload).length)
const dispositionsMatch = frozen.questions.every((question, index) => {
  const actual = stress.cases[index]
  return JSON.stringify(actual.kinds) === JSON.stringify(question.expected)
    && JSON.stringify(actual.prior) === JSON.stringify(question.initial)
})
const gatesPass = Object.entries(frozen.gates).every(([key, expected]) => stress.counters[key] === expected)
const savings = stress.cases.filter(row => row.mode === 'search' && row.savedTokens > 0).map(row => row.savedTokens)
console.log(JSON.stringify({ revision: frozen.revision, tokenizer: frozen.native.tokenizer, native,
  stress: { ...stress, smallestPositiveSearchSaving: savings.length ? Math.min(...savings) : null },
  dispositionsMatch, gatesPass }, null, 2))
if (!dispositionsMatch || !gatesPass) process.exitCode = 1
