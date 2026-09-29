import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { RuleCheckInputSchema, ruleCheckSummary, splitRuleText } from '../index.js'

// Rules are split structurally — list items, numbered items, blank-line
// paragraphs — never by meaning: Czech, slang and misspelled English land the
// same way, and the code never reads what a rule says (AGENTS.md → intent).
describe('splitRuleText', () => {
  it('takes list items, numbered items and paragraphs, joining continuation lines', () => {
    const rules = splitRuleText([
      '- Nikdy nezveřejňuj heslo ani token v odpovědi.',
      '- Každá breaking change musí být',
      '  jmenovaná první.',
      '',
      '1. dont ship w/o a changelog entry, srsly',
      '2) Name the component in the title.',
      '',
      'Recieve every complaint with a reproduction',
      'before closing it.',
      '',
      '• Keep it short.',
    ].join('\n'))
    assert.deepEqual(rules, [
      'Nikdy nezveřejňuj heslo ani token v odpovědi.',
      'Každá breaking change musí být jmenovaná první.',
      'dont ship w/o a changelog entry, srsly',
      'Name the component in the title.',
      'Recieve every complaint with a reproduction before closing it.',
      'Keep it short.',
    ])
  })

  it('drops blank lines and Windows line endings', () => {
    assert.deepEqual(splitRuleText('\r\n\r\n- one\r\n\r\n\r\ntwo\r\n'), ['one', 'two'])
    assert.deepEqual(splitRuleText('   '), [])
  })
})

describe('RuleCheckInputSchema', () => {
  const text = { kind: 'text' as const, text: 'draft' }
  it('needs at least one rule source and at most ten resources', () => {
    assert.equal(RuleCheckInputSchema.safeParse({ resources: [text], rules: {} }).success, false)
    assert.equal(RuleCheckInputSchema.safeParse({ resources: [text], rules: { text: '  ' } }).success, false)
    assert.equal(RuleCheckInputSchema.safeParse({ resources: [text], rules: { room: true } }).success, true)
    const eleven = Array.from({ length: 11 }, () => text)
    assert.equal(RuleCheckInputSchema.safeParse({ resources: eleven, rules: { room: true } }).success, false)
  })

  it('bounds the minimum and refuses a resource of an unknown kind', () => {
    assert.equal(RuleCheckInputSchema.safeParse({ minimum: 0.5, resources: [text], rules: { agent: true } }).success, false)
    assert.equal(RuleCheckInputSchema.safeParse({ minimum: 0.9, resources: [text], rules: { agent: true } }).success, true)
    assert.equal(RuleCheckInputSchema.safeParse({ resources: [{ kind: 'mail_draft' }], rules: { agent: true } }).success, false)
  })
})

describe('ruleCheckSummary', () => {
  it('names the one word a surface shows', () => {
    assert.equal(ruleCheckSummary({ breaks: 1, keeps: 3, rules: 5, unavailable: 0, unsure: 1 }), 'broken')
    assert.equal(ruleCheckSummary({ breaks: 0, keeps: 4, rules: 5, unavailable: 0, unsure: 1 }), 'unsure')
    assert.equal(ruleCheckSummary({ breaks: 0, keeps: 5, rules: 5, unavailable: 0, unsure: 0 }), 'kept')
    assert.equal(ruleCheckSummary({ breaks: 0, keeps: 0, rules: 5, unavailable: 5, unsure: 0 }), 'unavailable')
  })
})
