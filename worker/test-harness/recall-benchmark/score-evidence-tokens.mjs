import { readFileSync } from 'node:fs'

import { scoreEvidenceTokens } from './evidence-tokens.ts'

const [oracle, capture, ...extra] = process.argv.slice(2)
if (!oracle || !capture || extra.length > 0) {
  throw new Error('Usage: node score-evidence-tokens.mjs <frozen-oracle.json> <capture.json>')
}
const load = path => JSON.parse(readFileSync(path, 'utf8'))
process.stdout.write(JSON.stringify(scoreEvidenceTokens(load(oracle), load(capture)), null, 2) + '\n')
