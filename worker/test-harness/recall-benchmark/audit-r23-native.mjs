import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createStrataTokenOffsets } from './strata-token-offsets.mjs'

const [dir, output] = process.argv.slice(2)
if (!dir || !output) throw new Error('Pass a native receipt directory and a new audit file')
const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8').replace(/^\uFEFF/u, ''))
const plan = read('r23-plan.json')
const finished = read('r23-terminal.json')
assert.equal(finished.turns, 10)
const baseline = read('strata-before.json')
const restored = read('strata-after.json')
assert.equal(plan.tokenizer, baseline.fingerprint.tokenizer)
assert.equal(restored.backendPid, baseline.backendPid)
assert.equal(restored.fingerprint.tokenizer, plan.tokenizer)
const count = createStrataTokenOffsets({ python: process.env.G4_PYTHON, source: process.env.G4_STRATA_TOKENIZER,
  pack: process.env.G4_TOKENIZER_PACK, tokenizer: plan.tokenizer })
const counts = new Map()
function contentTokens(text) {
  if (!counts.has(text)) counts.set(text, count(text).length)
  return counts.get(text)
}

const cases = []
for (const assignment of plan.cases) {
  const keys = [assignment.key]
  if (assignment.id === 'single/all-hands#1') keys.push(assignment.key + '-open')
  for (const key of keys) {
    const row = read(key + '-observed.json')
    assert.equal(row.roomId, assignment.roomId)
    assert.equal(row.threadId, assignment.threadId)
    const calls = row.wire.filter(event => event.phase === 'start')
    const accepted = new Set(row.wire.filter(event => event.phase === 'response' && event.status >= 200
      && event.status < 300 && event.runId === row.run.id).map(event => event.call))
    const main = row.wire.filter(event => event.role === 'main' && event.phase === 'body' && accepted.has(event.call))
    const first = main[0]
    const ids = first?.memories.flatMap(text => Array.from(text.matchAll(/\[memory ([\da-f-]{36})\]/gu), match => match[1]))
    const chat = row.ledger.filter(event => event.operationType === 'chat')
    const attemptLedger = row.stages?.attempts?.filter(event => event.purpose === 'main')
    const wireComplete = main.length === calls.filter(call => call.role === 'main').length
      && attemptLedger?.length === main.length
    const input = chat.every(event => Number.isSafeInteger(event.inputTokens)) ? chat.reduce((n, e) => n + e.inputTokens, 0) : null
    const generated = chat.every(event => Number.isSafeInteger(event.outputTokens)) ? chat.reduce((n,e) => n + e.outputTokens, 0) : null
    const requiredBodyRead = row.tools.some(tool => {
      if (!tool.success || tool.toolName !== 'memory_read') return false
      try {
        const input = JSON.parse(tool.inputSummary)
        const body = JSON.parse(tool.outputPreview)
        return assignment.relevant.some(source => input.id === source.id && body.id === source.id
          && body.content === source.body && body.nextOffset === null)
      } catch { return false }
    })
    const searchBodySources = assignment.relevant.filter(source => row.tools.some(tool => {
      if (!tool.success || tool.toolName !== 'memory_search' || typeof tool.outputPreview !== 'string') return false
      const lines = tool.outputPreview.split('\n')
      return lines.some((line, i) => /^\d+\. \[memoryId=/u.test(line) && line.includes('[memoryId=' + source.id + ';')
        && /; view=body(?:; [^\]]+)?\]$/u.test(line) && lines[i + 1] === source.body)
    })).map(source => source.id)
    const wireSearchBodies = main.every(call => Array.isArray(call.searchBodyLines))
      ? assignment.relevant.filter(source => !source.body.includes('\n') && main.some(call => call.searchBodyLines.some(
        row => row.id === source.id && row.sha256 === createHash('sha256').update(source.body).digest('hex')))).map(source => source.id)
      : null
    cases.push({ key, pass: assignment.pass, queryId: assignment.id, runId: row.run.id, replyId: row.reply?.id ?? null,
      status: row.run.status, reply: row.reply?.content ?? null, requestToReplyMs: row.requestToReplyMs,
      recallMs: row.stages?.memoryRecallLatencyMs ?? null, tier: attemptLedger?.[0]?.memoryBudgetTokens ?? null,
      matchedPhysical: calls.filter(call => call.runId === row.run.id).length, unassignedPhysical: calls.filter(call => !call.runId).length,
      modelInputTokens: input, modelOutputTokens: generated, embeddingCalls: row.ledger.filter(e => e.operationType === 'embedding').length,
      wireComplete, firstMemoryTokens: first ? first.memories.reduce((n, text) => n + contentTokens(text), 0) : null,
      acceptedMainMemoryTokens: wireComplete ? main.reduce((n, call) => n + call.memories.reduce((v, text) => v + contentTokens(text), 0), 0) : null,
      firstSourceCount: ids?.length ?? null, firstRequired: ids?.filter(id => row.bases.relevant.includes(id)) ?? null,
      firstHarmful: ids?.filter(id => row.bases.harmful.includes(id)) ?? null,
      tools: row.tools.map(tool => tool.toolName), requiredBodyRead, searchBodySources, wireSearchBodies,
      quotedFullSource: assignment.relevant.some(source => row.reply?.content?.includes(source.body)) })
  }
}
assert.equal(cases.length, 10)
const correctionObserved = readdirSync(dir).includes('correction-observed.json')
writeFileSync(resolve(output), JSON.stringify({ size: plan.size, store: plan.store, revision: plan.revision,
  model: plan.model, tokenizer: plan.tokenizer, physicalRows: plan.physicalRows, databaseCache: plan.databaseCache,
  modelTier: [...new Set(cases.map(row => row.tier).filter(Number.isFinite))], correctionObserved,
  consolidationSettled: finished.consolidationSettled ?? null, cases }, null, 2) + '\n', { flag: 'wx' })
