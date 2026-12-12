import assert from 'node:assert/strict'
import test from 'node:test'
import { canonicalFinanceNativeJson, financeNativeInputCommitment, freezeFinanceNativeIntent } from '../src/services/finance-native-core/commitment.js'
import { financeNativeAttribution } from '../src/services/finance-native-core/transaction.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
test('exact command commitments ignore object insertion order, retain arrays, versions, action and keys', () => {
  const first = { contractVersion: 1, key: id(1), ledgerId: id(2), expectedRevision: 4,
    nested: { b: '0.010', a: ['one', 'two'] } }
  const reordered = { nested: { a: ['one', 'two'], b: '0.010' }, expectedRevision: 4,
    ledgerId: id(2), key: id(1), contractVersion: 1 }
  const hash = financeNativeInputCommitment('invoice.issue', first)
  assert.equal(hash, financeNativeInputCommitment('invoice.issue', reordered))
  for (const changed of [{ ...first, expectedRevision: 5 }, { ...first, key: id(3) },
    { ...first, nested: { a: ['two', 'one'], b: '0.010' } },
    { ...first, nested: { a: ['one', 'two'], b: '0.01' } }])
    assert.notEqual(hash, financeNativeInputCommitment('invoice.issue', changed))
  assert.notEqual(hash, financeNativeInputCommitment('credit.issue', first))
})
test('commitment refuses values that cannot preserve exact JSON intent', () => {
  for (const value of [undefined, NaN, Infinity, 1n, new Date(), { missing: undefined }, [undefined]])
    assert.throws(() => canonicalFinanceNativeJson(value), TypeError)
})
test('operation attribution keeps stable subject and delegated agent, never copied role/profile fields', () => {
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id(1), roles: ['owner'] },
    tenant: { organizationId: id(2), teamId: id(3) }, actionContext: { requestId: id(5),
      uoaIdentity: { subject: 'uoa-stable-subject', organizationId: 'org', teamId: 'team', tokenVersion: 1 }, agentId: id(4) } })
  assert.deepEqual(financeNativeAttribution(actor), { humanSubject: 'uoa-stable-subject', agentId: id(4) })
  const local = { ...actor, actionContext: { requestId: actor.actionContext.requestId } }
  assert.deepEqual(financeNativeAttribution(local), { humanSubject: id(1), agentId: null })
})

test('parsed intent cannot change after its exact commitment while a writer waits', () => {
  const command = freezeFinanceNativeIntent({ key: id(1), lines: [{ net: '10.00' }] })
  assert.throws(() => { command.lines[0]!.net = '100.00' }, TypeError)
  assert.throws(() => { command.lines.push({ net: '1.00' }) }, TypeError)
})
