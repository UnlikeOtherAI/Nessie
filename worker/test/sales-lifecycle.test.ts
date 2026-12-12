import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecisionAnswer } from '@nessie/runtime'
import { DEFAULT_SALES_STAGES } from '@nessie/schemas'
import { confirmedStage, stageQuestion } from '../src/control/sales-lifecycle/decision.js'

test('a change requires an active choice, strong probability and a primary customer message', () => {
  const question = stageQuestion(DEFAULT_SALES_STAGES)
  const probabilities = Object.fromEntries(Object.keys(question.criteria).map(key => [key, key === 'prospect' ? 1 : 0]))
  const answer: DecisionAnswer = { type: 'choice', choice: 'prospect', probabilities }
  assert.equal(confirmedStage(question, answer, true), 'prospect')
  assert.equal(confirmedStage(question, answer, false), null)
  for (const choice of ['_abstain', 'inactive', 'uncontacted']) {
    assert.equal(confirmedStage(question, { ...answer, choice }, true), null)
  }
  for (const distribution of [{ prospect: 1 }, { ...probabilities, prospect: NaN },
    { ...probabilities, client: 0.5 }, { ...probabilities, prospect: 0.65, cold: 0.35 }]) {
    assert.equal(confirmedStage(question, { ...answer, probabilities: distribution }, true), null)
  }
})
