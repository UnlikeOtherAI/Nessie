import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { inspectWire, plan, revision } from './g5-study.mjs'

// Can the compiled renderer deliver the complete control body even when its target ranks first?
const [checkout, expectedRevision] = process.argv.slice(2)
assert.ok(checkout && /^[a-f0-9]{40}$/u.test(expectedRevision), 'Supply the compiled app checkout and full revision.')
const appRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim()
assert.equal(appRevision, expectedRevision)
assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: checkout, encoding: 'utf8' }).trim(), '')
const renderer = resolve(checkout, 'worker/dist/run/execute/memory-budget.js')
const { packMemorySection, renderMemoryBlocks } = await import(pathToFileURL(renderer).href)
const id = '00000000-0000-4000-8000-000000000001'
const reference = `[memory ${id}]`
const rows = plan.map(pair => {
  const target = pair.memories.find(memory => memory.key === pair.target)
  const input = { cards: [], learned: [], procedures: [], thoughts: [{ id, reference, text: target.text }] }
  const active = { query: pair.positive, target: target.key, memories: [{ ...target, id }] }
  const packed = packMemorySection({ ...input, budgetTokens: 240 })
  const representations = [renderMemoryBlocks(packed.selected)[0].text, packed.text]
  const outcomes = representations.map(content => {
    const messages = [
      { role: 'user', content },
      { role: 'user', content: '[#000001 Fri 2026-12-11 09:54] ' + pair.positive },
    ]
    const observed = inspectWire({ model: 'fixture', messages }, active, 'main', 'fixture')
    const complete = content.includes(target.text + ' ' + reference)
    assert.equal(observed.valid && observed.positiveEvidence, complete, 'Unexpected control shape for ' + pair.id)
    return complete
  })
  assert.equal(outcomes[0], outcomes[1], 'Renderers disagree on ' + pair.id)
  return { id: pair.id, target: target.key, sourceLength: target.text.length, completeTargetFits: outcomes[0] }
})
console.log(JSON.stringify({ appRevision, planHash: revision,
  rendererSha256: createHash('sha256').update(readFileSync(renderer)).digest('hex'), rows }, null, 2))
