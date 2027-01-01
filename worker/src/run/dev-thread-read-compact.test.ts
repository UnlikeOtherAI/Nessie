import assert from 'node:assert/strict'
import test from 'node:test'

import { compactLogEntries } from './dev-thread-read-compact.js'

test('compactLogEntries trims raw tool JSON status blobs and deduplicates tool.output by default', () => {
  const hugePrBody = 'x'.repeat(12_000)
  const rawStatus = JSON.stringify({
    toolName: 't3-code.pull_request_read',
    input: { repository: 'ImagePrintCz/ERP', number: 45 },
    output: { number: 45, state: 'open', headSha: 'abc123', mergeability: 'mergeable', body: hugePrBody },
  })
  const entries = [
    { id: '1', at: '2027-01-01T22:00:00Z', kind: 'status' as const, text: rawStatus, truncated: false, tool: null },
    {
      id: '2', at: '2027-01-01T22:00:01Z', kind: 'tool' as const, text: '$ git status\n' + 'y'.repeat(1000),
      truncated: false, tool: { name: 'command_execution', output: '$ git status\n' + 'y'.repeat(1000), status: 'succeeded' as const },
    },
    { id: '3', at: '2027-01-01T22:00:02Z', kind: 'assistant' as const, text: 'Final verdict: all checks pass.', truncated: false, tool: null },
  ]

  const compact = compactLogEntries(entries, false)
  assert.match(compact[0]!.text, /tool=t3-code\.pull_request_read/)
  assert.match(compact[0]!.text, /number=45/)
  assert.match(compact[0]!.text, /headSha=abc123/)
  assert.ok(compact[0]!.text.length < 500)
  assert.equal(compact[0]!.truncated, true)

  assert.ok(compact[1]!.text.length <= 405)
  assert.equal(compact[1]!.tool?.output, null)
  assert.equal(compact[1]!.truncated, true)

  assert.equal(compact[2]!.text, 'Final verdict: all checks pass.')
  assert.equal(compact[2]!.truncated, false)

  const verbose = compactLogEntries(entries, true)
  assert.equal(verbose[0]!.text, rawStatus)
  assert.equal(verbose[1]!.tool?.output, entries[1]!.tool!.output)
})
