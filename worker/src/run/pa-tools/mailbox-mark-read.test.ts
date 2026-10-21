import assert from 'node:assert/strict'
import test from 'node:test'
import type { ReachableMailbox } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { admitMailboxMarkRead, runMailboxMarkReadTool } from './mailbox-mark-read.js'
import { createMailboxReachDelegates } from './mailbox-reach.fixture.js'

const IDS = { agent: '00000000-0000-4000-8000-000000000001',
  organization: '00000000-0000-4000-8000-000000000002', connection: '00000000-0000-4000-8000-000000000003',
  owner: '00000000-0000-4000-8000-000000000004', team: '00000000-0000-4000-8000-000000000005' }

const fixture = (options: { private?: boolean; currentOwner?: string; revision?: number;
  grant?: boolean; issuer?: string; selectedTeam?: string } = {}) => {
  const privateMail = options.private !== false
  const captured = { id: IDS.connection, organizationId: IDS.organization, status: 'active',
    ownerUserId: privateMail ? IDS.owner : null, teamId: privateMail ? null : IDS.team, ownershipRevision: 0 }
  const current = { ...captured, ownershipRevision: options.revision ?? 0,
    ...(options.currentOwner ? { ownerUserId: options.currentOwner } : {}) }
  let locked = false
  const delegates = createMailboxReachDelegates({
    agent: { id: IDS.agent, organizationId: IDS.organization, systemManaged: privateMail,
      agentKind: privateMail ? 'personal_assistant' : 'shared', delegationMode: 'act_as_requesting_user' },
    connections: () => [current],
    grants: () => options.grant === false ? [] : [{ agentId: IDS.agent, connectionId: IDS.connection,
      grantedByUserId: options.issuer ?? IDS.owner }],
  })
  const tx = { ...delegates, $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
    assert.match(sql.join('?'), /FOR UPDATE/)
    assert.deepEqual(values, [IDS.connection, IDS.organization])
    locked = true
    return [{ id: IDS.connection }]
  } }
  const context = { agentId: IDS.agent,
    channel: { organizationId: IDS.organization, teamId: options.selectedTeam ?? IDS.team },
    actorContext: { actor: { actorId: IDS.agent, actorType: 'agent' }, actionContext: { effectiveUserId: IDS.owner },
      tenant: { teamId: options.selectedTeam ?? IDS.team } },
    prisma: { $transaction: async (work: (db: typeof tx) => Promise<unknown>) => {
      try { return await work(tx) } finally { locked = false }
    } },
  } as unknown as BuiltinToolRuntimeContext
  const mailbox = { connection: captured, scope: privateMail ? 'user' : 'team',
    basis: { scopeType: privateMail ? 'user' : 'team', scopeId: privateMail ? IDS.owner : IDS.team } } as ReachableMailbox
  return { context, mailbox, locked: () => locked }
}

test('private owner PA and same-selected-team grant admit STORE while the ownership lock is held', async () => {
  for (const privateMail of [true, false]) {
    const f = fixture({ private: privateMail })
    let writes = 0
    await admitMailboxMarkRead(f.context, f.mailbox, async () => {
      assert.equal(f.locked(), true)
      writes += 1
    })
    assert.equal(writes, 1)
    assert.equal(f.locked(), false)
  }
})

for (const scenario of [
  { name: 'missing explicit grant', grant: false },
  { name: 'another grant issuer', issuer: IDS.team },
  { name: 'transferred owner', currentOwner: IDS.team },
  { name: 'transfer away and back with new revision', revision: 2 },
  { name: 'another selected team', private: false, selectedTeam: IDS.owner },
]) test(`mark-read refuses ${scenario.name} at the write boundary`, async () => {
  const f = fixture(scenario)
  let writes = 0
  await assert.rejects(admitMailboxMarkRead(f.context, f.mailbox, async () => { writes += 1 }))
  assert.equal(writes, 0)
})

test('tool refuses invalid exact references before looking up credentials or opening a provider', async () => {
  for (const input of [{ uidValidity: 1, uids: [] }, { uidValidity: 1, uids: [2, 2] },
    { uidValidity: 0, uids: [2] }, { uidValidity: 1, uids: [0x100000000] }]) {
    await assert.rejects(runMailboxMarkReadTool({} as BuiltinToolRuntimeContext, input))
  }
})
