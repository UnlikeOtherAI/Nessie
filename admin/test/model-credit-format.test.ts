import assert from 'node:assert/strict'
import test from 'node:test'
import { modelCreditFigure } from '../src/facades/inference-models/price-format'

test('formats exact credit rates without losing microcredits or inventing precision', () => {
  assert.equal(modelCreditFigure('130000000000.000001', 'en-GB'), '130,000,000,000.000001')
  assert.equal(modelCreditFigure('0.000001', 'cs'), '0,000001')
  assert.equal(modelCreditFigure('0', 'en-US'), '0')
  assert.equal(modelCreditFigure('293.75', 'de'), '293,75')
})
