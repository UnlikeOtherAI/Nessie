import assert from 'node:assert/strict'
import test from 'node:test'
import { emailTextParts } from '../src/components/features/mailbox/email-text-links'

test('plain mail exposes web and email addresses while preserving exact text', () => {
  const text = 'Ahoj!\n\nSee https://example.com/report_(final). Write hello@example.com, or www.example.org.\n  Díky!'
  const parts = emailTextParts(text)
  assert.equal(parts.map((part) => part.text).join(''), text)
  assert.deepEqual(parts.filter((part) => part.href).map((part) => part.href), [
    'https://example.com/report_(final)', 'mailto:hello@example.com', 'https://www.example.org',
  ])
})

test('unsafe schemes and markup remain text rather than executable links', () => {
  const text = '<script>alert(1)</script> javascript:alert(2) data:text/html,hi file:///tmp/a'
  assert.deepEqual(emailTextParts(text), [{ text }])
})

test('sentence brackets stay outside the link while URL punctuation remains intact', () => {
  const text = '(https://example.com/a?q=one&b=two). https://example.com/a_(b)!'
  const parts = emailTextParts(text)
  assert.equal(parts.map((part) => part.text).join(''), text)
  assert.deepEqual(parts.filter((part) => part.href).map((part) => part.text), [
    'https://example.com/a?q=one&b=two', 'https://example.com/a_(b)',
  ])
})
