import { pathToFileURL } from 'node:url'

import { scoreEvidenceTokens } from './evidence-tokens.ts'
import { createK08EvidenceCapture } from './k08-evidence-capture.mjs'
import { cases, sources } from './k08-evidence-fixture.mjs'
import { createStrataTokenOffsets } from './strata-token-offsets.mjs'

const [renderer, model, python, source, pack, tokenizer, ...extra] = process.argv.slice(2)
if (!tokenizer || extra.length) {
  throw new Error('Usage: node measure-k08-packed-fixture.mjs <built memory-budget.js> <model> <python> <strata_tokenizer.py> <tokenizer-dir> <pin>')
}
const { packMemorySection } = await import(pathToFileURL(renderer).href)
const ids = Object.fromEntries(Object.keys(sources).map((span, index) =>
  [span, `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`]))
const thoughts = Object.entries(sources).map(([span, text]) =>
  ({ id: ids[span], text, reference: `[memory ${ids[span]}]` }))
const capture = createK08EvidenceCapture({ model, tokenizer, ids,
  tokenize: createStrataTokenOffsets({ python, source, pack, tokenizer }) })
for (const [history, fixture] of Object.entries(cases)) {
  const turn = capture.start(history)
  const { text, selected, tokens } = packMemorySection({ budgetTokens: 240, thoughts, cards: [], procedures: [], learned: [] })
  if (selected.thoughts.length !== thoughts.length) throw new Error('Fixture did not exercise every planted span')
  turn.observe({ model, messages: [{ role: 'user', content: text }, { role: 'user', content: fixture.query }] })
  turn.finish({ completed: true, providerRequests: 1, firstPackedEstimate: tokens, memoryToolCalls: { memory_search: 0, memory_read: 0 } })
}
const result = capture.result()
const report = scoreEvidenceTokens(result.oracle, result.capture)
if (report.missingQueries > 0) throw new Error('Could not verify the rendered fixture or tokenizer')
console.log(JSON.stringify({ kind: 'rendered-packed-component-only', model, tokenizer, oracleRevision: result.oracle.revision,
  histories: report.histories.map(({ id, packed }) => ({ id, packed })), cohort: report.primary.packed }, null, 2))
