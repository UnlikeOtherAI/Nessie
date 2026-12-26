import assert from 'node:assert/strict'
import test from 'node:test'

import { isSafeRegexPattern } from '../src/regex-safety.js'
import { compileQuery } from '../src/find.js'
import { SpreadsheetEngineError } from '../src/engine.js'

test('regex safety refuses exponential and polynomial backtracking bypass patterns', () => {
  const unsafePatterns = [
    '(a|a)+$',
    '(a|aa)+$',
    '((a+)b)+$',
    '(a{1,2})+$',
    '([a-z]{1,50}){1,50}$',
    '(a?)+$',
    '.*.*.*.*x',
    'a?'.repeat(20) + 'a'.repeat(20),
    '(a)\\1',
    '(?<x>a)\\k<x>',
    '(?=a)a',
    '(?<=a)a',
  ]
  for (const query of unsafePatterns) {
    assert.equal(isSafeRegexPattern(query), false, `expected unsafe: ${query}`)
    assert.throws(
      () => compileQuery({ query, regex: true }),
      (error: unknown) => error instanceof SpreadsheetEngineError && error.code === 'SPREADSHEET_UNSUPPORTED_FEATURE',
      `expected compileQuery refusal for: ${query}`,
    )
  }
})

test('regex safety allows ordinary spreadsheet search patterns', () => {
  const safePatterns = [
    '^North\\w*$',
    '(foo|bar)',
    '(foo|bar)?',
    '^INV-\\d{4,8}$',
    '^[A-Z]{2,3}-\\d+$',
    'total.*usd',
  ]
  for (const query of safePatterns) {
    assert.equal(isSafeRegexPattern(query), true, `expected safe: ${query}`)
    assert.equal(typeof compileQuery({ query, regex: true }), 'function')
  }
})
