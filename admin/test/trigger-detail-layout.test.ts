import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

// An auto grid column grows to its widest unbroken child, so a webhook address
// pushed the trigger page past a phone's edge. Every grid between the page and
// the copyable value keeps a `minmax(0, 1fr)` column, and the value truncates.
test('a copyable value truncates inside the trigger page instead of widening it', () => {
  const detail = readSource('../src/components/features/triggers/TriggerDetail.tsx')
  const field = readSource('../src/components/shared/CopyField.tsx')
  assert.match(detail, /className="grid max-w-3xl grid-cols-1 gap-5"/u)
  assert.match(detail, /className="mt-3 grid grid-cols-1 gap-3 rounded-xl/u)
  assert.match(field, /'grid grid-cols-1 gap-1\.5'/u)
  assert.match(field, /min-w-0 flex-1 truncate/u)
})
