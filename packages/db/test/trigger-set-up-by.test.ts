import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { triggerSetUpBy } from '../src/trigger-visibility.js'

/**
 * Who set a team trigger up is asked of its live authority first: the stored
 * author goes stale when somebody takes the trigger over
 * (`trigger-visibility-change.ts`, `trigger-reauthorize.ts`), and would show
 * the new owner's name for it to the previous author.
 */

const team = (config: Record<string, unknown>) => ({ agentId: randomUUID(), type: 'scheduled' as const, config })

test('a team trigger answers launch origin, then authorizer, then installer, then the stored author', () => {
  const [author, launcher, authorizer, installer] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const authored = { authorUserId: author }
  const installed = { ...authored, installedByUserId: installer }
  const authorized = { ...installed, authorizerOrigin: { userId: authorizer } }
  const launched = { ...authorized, launchOrigin: { userId: launcher } }
  assert.equal(triggerSetUpBy(team(launched)), launcher, 'taken over: the launch origin, not the old author')
  assert.equal(triggerSetUpBy(team(authorized)), authorizer)
  assert.equal(triggerSetUpBy(team(installed)), installer)
  assert.equal(triggerSetUpBy(team(authored)), author)
  assert.equal(triggerSetUpBy(team({})), null)
})

test('a private trigger answers its current owner only', () => {
  const [owner, launcher] = [randomUUID(), randomUUID()]
  assert.equal(triggerSetUpBy(team({ createdByUserId: owner, launchOrigin: { userId: launcher } })), owner)
})
