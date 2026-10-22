import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { spreadsheetActorFor, spreadsheetReadServiceFor } from '../src/routes/knowledge-spreadsheets-context.js'

const actor = { actor: { actorType: 'user', actorId: 'person' },
  tenant: { organizationId: 'org', teamId: 'team' },
  actionContext: { uoaIdentity: { sub: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 } },
} as unknown as AuthorizedActionContext

test('spreadsheet reads and presence carry the original selected-team UOA display reader', async () => {
  const inputs: unknown[] = []
  const deps = { prisma: {}, personDisplays: { resolve: async (_db: unknown,input: unknown) => {
    inputs.push(input)
    return [{ userId: 'person', displayName: 'Current name' }]
  } } } as unknown as Parameters<typeof spreadsheetActorFor>[0]
  const writer = await spreadsheetActorFor(deps,actor)
  assert.equal(writer.displayName,'Current name')
  const original = {} as Parameters<typeof spreadsheetReadServiceFor>[1]
  const scoped = spreadsheetReadServiceFor(deps,original,actor)
  assert.notEqual(scoped,original)
  assert.deepEqual(await scoped.personNames?.(['person']),new Map([['person','Current name']]))
  assert.equal(original.personNames,undefined,'request authority never mutates the process-owned service')
  assert.deepEqual(inputs,[1,2].map(() => ({ organizationId: 'org', teamId: 'team',
    identity: actor.actionContext.uoaIdentity, userIds: ['person'] })))
})
