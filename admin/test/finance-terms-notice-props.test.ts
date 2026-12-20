import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('FinanceTermsGate top summary uses valid Notice props and links aria-describedby to the summary paragraph', () => {
  const source = readFileSync(
    new URL('../src/components/features/finance/terms/FinanceTermsGate.tsx', import.meta.url),
    'utf8',
  )
  assert.match(source, /aria-describedby="finance-terms-top-summary"/)
  assert.doesNotMatch(source, /<Notice[\s\S]*?role="note"/)
  assert.doesNotMatch(source, /<Notice\b[^>]*\bid="finance-terms-top-summary"/)
  assert.match(source, /<p[\s\S]*?id="finance-terms-top-summary"/)
})
