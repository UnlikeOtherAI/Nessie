import assert from 'node:assert/strict'
import test from 'node:test'
import { siteAgentPresentation } from '../src/presentation.js'

test('host branding is preserved in visible and accessible labels across locales', () => {
  for (const language of ['en', 'cs-CZ', 'de', 'es', 'fr', 'it', 'vi']) {
    const labels = siteAgentPresentation('Your Guy', language)
    assert.equal(labels.title, 'Your Guy')
    assert.ok(labels.open.includes('Your Guy'))
    assert.ok(labels.close.includes('Your Guy'))
    assert.ok(labels.unavailable.includes('Your Guy'))
    assert.ok(!Object.values(labels).some((label) => label.includes('Nessie')))
  }
})

test('invalid explicit names refuse admission to the shell instead of exposing provider branding', () => {
  for (const name of ['', '  ', 'x'.repeat(81), 'Your\nGuy']) {
    assert.throws(() => siteAgentPresentation(name, 'en'), /invalid_assistant_name/u)
  }
  assert.equal(siteAgentPresentation(undefined, 'en').title, 'Nessie')
})
