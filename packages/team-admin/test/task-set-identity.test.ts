import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { taskSetIdentityOptions } from '../src/task-set-authority.js'

test('task-set model reads use only the matching human identity or explicit agent background mode', () => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  const identity = { subject: 'stable-subject', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }
  const human = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId, teamId: randomUUID() },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  })
  assert.deepEqual(taskSetIdentityOptions(human, userId), { uoaIdentity: identity })

  const foreignEffectiveUser = AuthorizedActionContextSchema.parse({
    ...human,
    actionContext: { ...human.actionContext, effectiveUserId: randomUUID() },
  })
  const effectiveUserId = foreignEffectiveUser.actionContext.effectiveUserId!
  assert.deepEqual(taskSetIdentityOptions(foreignEffectiveUser, effectiveUserId), {})

  const agentRun = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: randomUUID() },
    tenant: { organizationId, teamId: randomUUID() },
    actionContext: { requestId: randomUUID(), effectiveUserId: userId },
  })
  assert.deepEqual(taskSetIdentityOptions(agentRun, userId), { allowStoredIdentity: true })
})
