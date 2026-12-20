import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('NumberWizard renders Add number once in the Dialog title without duplicating it in the body', () => {
  const wizard = readSource('../src/components/features/sms/NumberWizard.tsx')
  assert.match(wizard, /<Dialog\s[^>]*title=\{t\('addNumber'\)\}/)
  assert.doesNotMatch(wizard, /country\s*\?\s*smsCountryName\(country,\s*locale\)\s*:\s*t\('addNumber'\)/)
  const occurrences = wizard.match(/t\('addNumber'\)/g) ?? []
  assert.equal(occurrences.length, 1)
})
