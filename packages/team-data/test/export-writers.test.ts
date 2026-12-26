import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { csvWriter } from '../src/transfer/export-writers.js'

test('EGRESS-10: team-data csvWriter neutralizes formula-leading text/enum/header cells and preserves numbers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-team-csv-'))
  try {
    const outPath = join(dir, 'out.csv')
    const writer = csvWriter(outPath)
    await writer.header(['Name', '=Header', 'Delta', 'Stage'])
    await writer.row([
      { kind: 'text', value: '=HYPERLINK("https://evil.example")' },
      { kind: 'text', value: '  +cmd' },
      { kind: 'integer', value: -42 },
      { kind: 'enum', value: '@alert' },
    ])
    await writer.row([
      { kind: 'text', value: '\t=1+1' },
      { kind: 'text', value: 'plain' },
      { kind: 'decimal', value: '-3.14' },
      { kind: 'boolean', value: false },
    ])
    await writer.end()

    const text = readFileSync(outPath, 'utf8').replace(/^\uFEFF/, '')
    const lines = text.trimEnd().split('\r\n')
    assert.equal(lines[0], "Name,'=Header,Delta,Stage")
    assert.equal(lines[1], "\"'=HYPERLINK(\"\"https://evil.example\"\")\",'  +cmd,-42,'@alert")
    assert.equal(lines[2], "'\t=1+1,plain,-3.14,false")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
