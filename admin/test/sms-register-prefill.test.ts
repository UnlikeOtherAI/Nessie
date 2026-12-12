import assert from 'node:assert/strict'
import test from 'node:test'
import { smsRegisterLegalFormChoice } from '../src/facades/sms/requirement-prefill.js'

const requirement = (key: string, values: string[], type: 'select' | 'text' = 'select') => ({
  key, label: key, hint: '', type, required: true, alternatives: [], documentTypes: [], internal: false,
  value: null, options: values.map((value) => ({ value, label: value })),
})

test('a register legal form chooses the matching provider value of a legal-form question', () => {
  const de = requirement('business_entity_type', ['SOLE_TRADER', 'PARTNERSHIP', 'COMPANY'])
  assert.equal(smsRegisterLegalFormChoice(de, 'company'), 'COMPANY')
  assert.equal(smsRegisterLegalFormChoice(de, 'partnership'), 'PARTNERSHIP')
  assert.equal(smsRegisterLegalFormChoice(de, 'sole_trader'), 'SOLE_TRADER')
  const us = requirement('business_type', ['CORPORATION', 'PARTNERSHIP', 'SOLE_PROPRIETOR'])
  assert.equal(smsRegisterLegalFormChoice(us, 'company'), 'CORPORATION')
  assert.equal(smsRegisterLegalFormChoice(us, 'sole_trader'), 'SOLE_PROPRIETOR')
})

test('no legal form, another question, free text or no matching value decides nothing', () => {
  const de = requirement('business_entity_type', ['SOLE_TRADER', 'PARTNERSHIP', 'COMPANY'])
  assert.equal(smsRegisterLegalFormChoice(de, null), undefined)
  assert.equal(smsRegisterLegalFormChoice(requirement('business_industry', ['COMPANY']), 'company'), undefined)
  assert.equal(smsRegisterLegalFormChoice(requirement('business_type', [], 'text'), 'company'), undefined)
  assert.equal(smsRegisterLegalFormChoice(requirement('business_type', ['NON_PROFIT', 'GOVERNMENT']), 'company'),
    undefined)
})
