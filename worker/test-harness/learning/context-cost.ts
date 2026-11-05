// One-call memory-budget probe: actual base/final renderers, identical pre-authorized recall.
// This measures rendering cost and retained evidence, not retrieval or workflow learning.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, writeFile, appendFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { LearnedRecall } from '../../src/run/learned-memory.js'

const { values } = parseArgs({ options: { baseline: { type: 'string' }, output: { type: 'string' },
  model: { type: 'string' }, url: { type: 'string' } } })
process.argv = process.argv.slice(0, 2)
if (!values.baseline || !values.output || !values.model || !values.url) throw new Error('baseline, output, model and url required')
const url = new URL(values.url)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Only loopback inference is allowed')
const output = resolve(values.output)
const root = resolve(import.meta.dirname, '../../..')
if (output.startsWith(root)) throw new Error('Write evidence outside the checkout')
await mkdir(output, { recursive: true })
const git = (cwd: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()
const sourceRevision = git(root)
const baseline = resolve(values.baseline)
const before = await import(pathToFileURL(join(baseline, 'worker/src/run/learned-memory.ts')).href) as {
  buildLearnedContext: (input: LearnedRecall) => string | null }
const { buildLearnedContext } = await import('../../src/run/learned-memory.js')
const { packMemorySection } = await import('../../src/run/execute/memory-budget.js')
const source = { epoch: 1, id: 'cost-probe-source', kind: 'message' as const, revision: '1', rootId: 'cost-probe-thread',
  scopeKey: 'user:cost-probe-person' }
const recall: LearnedRecall = { slots: [], descriptors: [], scopes: [], unavailable: false,
  entries: Array.from({ length: 20 }, (_, index) => ({ recordId: `cost-record-${index}`,
    revisionId: `cost-revision-${index}`, role: 'constraint', slot: null, agentSpecific: false, sources: [source],
    text: index === 0 ? 'For the current weekly report, use report code K7.'
      : `Archived review preference ${index}: ${'Keep historical meeting notes with the project records and retain original dates. '.repeat(5)}`.slice(0, 320) })) }
const learned = buildLearnedContext(recall)!
const packed = packMemorySection({ budgetTokens: 240, cards: learned.cards, learned: learned.learned,
  thoughts: [], procedures: [] })
const prompts = { before: before.buildLearnedContext(recall)!, after: packed.text! }
const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
await writeFile(join(output, 'plan.json'), JSON.stringify({ sourceRevision, baselineRevision: git(baseline),
  model: values.model, repeats: 3, fixture: '20 pre-authorized personal card entries; one relevant first, nineteen 320-char archival preferences',
  budgetTokens: 240, memoryCharacters: { before: prompts.before.length, after: prompts.after.length },
  retainedCode: prompts.after.includes('K7'), inputHash: hash(recall), promptHashes: { before: hash(prompts.before), after: hash(prompts.after) },
  scope: 'Direct one-call rendering/cost probe; excludes retrieval, tool execution and learning quality.' }, null, 2))
await writeFile(join(output, 'prompts.json'), JSON.stringify(prompts, null, 2))
for (let repeat = 1; repeat <= 3; repeat++) for (const arm of ['before', 'after'] as const) {
  const startedAt = Date.now()
  const response = await fetch(new URL('chat/completions', values.url.replace(/\/?$/, '/')), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local-eval-only' },
    body: JSON.stringify({ model: values.model, temperature: 0, max_tokens: 1200, stream: false,
      messages: [{ role: 'system', content: 'Use the saved evidence to answer the question. Return only the requested code.' },
        { role: 'system', content: prompts[arm] }, { role: 'user', content: 'What report code do I use for the current weekly report?' }] }) })
  if (!response.ok) throw new Error(`Local inference answered ${response.status}`)
  const data = await response.json() as { choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } }
  const answer = data.choices?.[0]?.message?.content?.trim() ?? null
  const row = { arm, repeat, model: values.model, passed: answer === 'K7', answer,
    inputTokens: data.usage?.prompt_tokens ?? null, outputTokens: data.usage?.completion_tokens ?? null,
    totalTokens: data.usage?.total_tokens ?? null, latencyMs: Date.now() - startedAt }
  await appendFile(join(output, 'results.jsonl'), JSON.stringify(row) + '\n')
  console.log(JSON.stringify(row))
}
