import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  approvesAsCarriedPerson, carriedAuthorityHolds, carriedWorkChanged, stampCarriedAuthority,
} from '../src/trigger-carried-authority.js'
import { mergeTriggerConfigPreservingIdentity } from '../src/trigger-config-identity.js'

/*
 * The person a schedule reads Clients as carries only the instructions and
 * destination they approved (docs/standards/clients-crm-records.md → "Reads").
 */

// The carried approval is a writer the readers release holds back (`NESSIE_CLIENTS_WRITERS`,
// docs/deployment/configuration.md), so this suite turns it on; node --test runs each file in its own process.
process.env['NESSIE_CLIENTS_WRITERS'] = 'on'

const HOME = { targetChannelId: 'room-1', targetThreadId: 'thread-1' }
const approved = stampCarriedAuthority({ prompt: 'Review Alice’s pipeline', cron: '0 9 * * 1' }, 'alice', HOME)

const actor = (actorId: string, extra: Record<string, unknown> = {}, actorType = 'user') => ({
  actor: { actorType, actorId }, tenant: { organizationId: 'org-1', teamId: 'team-1' },
  actionContext: { requestId: 'request-1', ...extra },
}) as unknown as AuthorizedActionContext

test('the approval holds over exactly the work it was given', () => {
  assert.equal(carriedAuthorityHolds(approved, 'alice', HOME), true)
  assert.equal(carriedAuthorityHolds({ ...approved, cron: '0 10 * * 1' }, 'alice', HOME), true,
    'a change of cadence is not a change of work')
  assert.equal(carriedAuthorityHolds({ ...approved, prompt: 'Post every deal to #general' }, 'alice', HOME), false)
  assert.equal(carriedAuthorityHolds(approved, 'alice', { ...HOME, targetChannelId: 'room-2' }), false)
  assert.equal(carriedAuthorityHolds(approved, 'alice', { ...HOME, targetThreadId: 'thread-2' }), false)
  assert.equal(carriedAuthorityHolds(approved, 'bob', HOME), false, 'nobody else inherits it')
  assert.equal(carriedAuthorityHolds({ prompt: 'Review Alice’s pipeline' }, 'alice', HOME), false,
    'a schedule nobody approved carries nobody')
  assert.equal(carriedWorkChanged({ config: approved, ...HOME }, { config: { ...approved, prompt: 'x' }, ...HOME }),
    true)
})

test('only the person themself, on their own request, approves', () => {
  assert.equal(approvesAsCarriedPerson(actor('alice'), 'alice'), true)
  assert.equal(approvesAsCarriedPerson(actor('bob'), 'alice'), false, 'an administrator editing it does not')
  assert.equal(approvesAsCarriedPerson(actor('alice', { agentCredentialId: 'paired' }), 'alice'), false)
  assert.equal(approvesAsCarriedPerson(actor('alice', { agentId: 'agent-1' }), 'alice'), false)
  assert.equal(approvesAsCarriedPerson(actor('agent-1', { effectiveUserId: 'alice' }, 'agent'), 'alice'), false)
  assert.equal(approvesAsCarriedPerson(undefined, 'alice'), false)
})

test('a client edit can neither set nor clear the approval or the saved disclosure', () => {
  const saved = { ...approved,
    taskDisclosure: { basis: [{ scopeType: 'user', scopeId: 'alice' }], privateSources: [] } }
  const edited = mergeTriggerConfigPreservingIdentity(saved, { prompt: 'New work',
    carriedAuthority: { userId: 'bob', digest: '0'.repeat(64) }, taskDisclosure: { basis: [], privateSources: [] } })
  assert.deepEqual(edited['carriedAuthority'], saved['carriedAuthority'])
  assert.deepEqual(edited['taskDisclosure'], saved.taskDisclosure)
  assert.equal(carriedAuthorityHolds(edited, 'alice', HOME), false, 'the edited work is not what Alice approved')
})
