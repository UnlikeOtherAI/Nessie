import assert from 'node:assert/strict'
import test from 'node:test'
import { LearningConfigurationBodySchema, LearningConfigurationQuerySchema } from '../learning-configuration.js'

const teamId = '00000000-0000-4000-8000-000000000001'

test('personal and shared memory configuration both require an explicit team', () => {
  for (const scope of ['personal', 'shared'] as const) {
    assert.equal(LearningConfigurationQuerySchema.safeParse({ scope, teamId }).success, true)
    assert.equal(LearningConfigurationQuerySchema.safeParse({ scope }).success, false)
    const configuration = { scope, teamId, mode: 'remember', processorId: null }
    assert.equal(LearningConfigurationBodySchema.safeParse(configuration).success, true)
    assert.equal(LearningConfigurationBodySchema.safeParse({ ...configuration, teamId: null }).success, false)
    assert.equal(LearningConfigurationBodySchema.safeParse({ ...configuration, subject: 'someone-else' }).success, false)
  }
})
