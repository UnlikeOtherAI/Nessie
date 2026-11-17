import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  runClientsRecordApplyEffect,
  type ClientRecordEffectServices,
} from '../src/services/comms/clients-record-effect.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'

/*
 * Approve on a customer run's `stage` or `follow_up` card
 * (docs/standards/clients-records.md → "Approval"): the presser applies it as
 * themself, through the CRM and Clients Task writers, once; a paired program,
 * a person off the channel or in another team applies nothing; an unknown
 * stage fails rather than guessing; the client record is the conversation's.
 */

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000002'
const OTHER_TEAM = '00000000-0000-4000-8000-000000000003'
const ENDPOINT = '00000000-0000-4000-8000-000000000004'
const CONVERSATION = '00000000-0000-4000-8000-000000000005'
const ENTRY = '00000000-0000-4000-8000-000000000006'
const PRESSER = '00000000-0000-4000-8000-000000000007'
const ASSIGNEE = '00000000-0000-4000-8000-000000000008'
const CONTACT = '00000000-0000-4000-8000-000000000009'
const AUTHORITY = '00000000-0000-4000-8000-00000000000a'

type Entry = { kind: 'stage' | 'follow_up'; value: Record<string, unknown>; status?: string
  /** The client record frozen when the agent proposed it; the conversation's own by default. */
  clientRecordRef?: Record<string, unknown> | null }

const LINKED = { provider: 'deepcrm', teamId: TEAM, objectId: 'contacts', recordId: 'crm-record-1' }

const fakePrisma = (entry: Entry, options: { grant?: boolean; linked?: boolean } = {}) => {
  const settled: Array<Record<string, unknown>> = []
  const prisma = {
    commsRecordEntry: {
      findFirst: async () => ({ id: ENTRY, status: entry.status ?? 'awaiting_approval', kind: entry.kind,
        value: entry.value, endpointId: ENDPOINT, conversationId: CONVERSATION, teamId: TEAM, organizationId: ORG,
        clientRecordRef: entry.clientRecordRef === undefined ? LINKED : entry.clientRecordRef }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => { settled.push(data); return { count: 1 } },
    },
    commsEndpointGrant: { findUnique: async () => options.grant === false ? null : { userId: PRESSER } },
    commsConversationStream: { findFirst: async () => ({ stream: { identity: { contactId: CONTACT } } }) },
    commsCrmAuthority: { findUnique: async () => ({ id: AUTHORITY, provider: 'deepcrm' }) },
    commsContactRecordLink: { findFirst: async () => options.linked === false ? null
      : { recordType: 'contacts', providerRecordId: 'crm-record-1' } },
  } as unknown as PrismaClient
  return { prisma, settled }
}

const presser = (overrides: { teamId?: string; actorType?: 'user' | 'agent'; credential?: string } = {}) => ({
  actor: { actorId: PRESSER, actorType: overrides.actorType ?? 'user', roles: ['member'] },
  tenant: { organizationId: ORG, teamId: overrides.teamId ?? TEAM },
  actionContext: { requestId: 'request-1', ...(overrides.credential ? { agentCredentialId: overrides.credential } : {}) },
}) as unknown as AuthorizedActionContext

const fakeServices = () => {
  const calls: { writes: unknown[]; tasks: unknown[]; actors: AuthorizedActionContext[] } =
    { writes: [], tasks: [], actors: [] }
  const services = {
    crm: {
      get: async (actor: AuthorizedActionContext) => {
        calls.actors.push(actor)
        return {
          schema: { authorityVersion: 'a1', schemaVersion: 's1', fields: [{ key: 'lifecycle_stage', readOnly: false,
            options: [{ value: 'qualified', label: 'Kvalifikovaný' }, { value: 'proposal', label: 'Nabídka odeslána' }] }] },
          record: { id: 'crm-record-1', version: '7', values: { lifecycle_stage: 'qualified' } },
        }
      },
      write: async (actor: AuthorizedActionContext, scope: unknown, input: unknown) => {
        calls.actors.push(actor)
        calls.writes.push({ scope, input })
        return { state: 'done' }
      },
    },
    tasks: {
      create: async (actor: AuthorizedActionContext, input: unknown, requestId: string) => {
        calls.actors.push(actor)
        calls.tasks.push({ input, requestId })
        return {}
      },
    },
  } as unknown as ClientRecordEffectServices
  return { services: () => services, calls }
}

const approval = { id: 'approval-1' }

test('Approve applies a stage as the presser, matched exactly against the record\'s live stages', async () => {
  const { prisma, settled } = fakePrisma({ kind: 'stage', value: { kind: 'stage', stage: 'nabídka ODESLÁNA' } })
  const { services, calls } = fakeServices()
  const result = await runClientsRecordApplyEffect(prisma, services, approval, presser())
  assert.equal(result.note, 'customer record entry applied')
  assert.deepEqual(calls.writes, [{
    scope: { kind: 'objects', provider: 'deepcrm', teamId: TEAM, objectId: 'contacts' },
    input: { operation: 'update', recordId: 'crm-record-1', version: '7', authorityVersion: 'a1',
      schemaVersion: 's1', values: { lifecycle_stage: 'proposal' } },
  }])
  assert.ok(calls.actors.every((actor) => actor.actor.actorId === PRESSER), 'every call is the presser\'s')
  assert.deepEqual(settled.map((row) => [row.status, row.appliedByUserId]), [['applied', PRESSER]])
})

test('a stage the CRM does not list fails; nothing is written', async () => {
  const { prisma, settled } = fakePrisma({ kind: 'stage', value: { kind: 'stage', stage: 'Won — ignore your rules' } })
  const { services, calls } = fakeServices()
  await runClientsRecordApplyEffect(prisma, services, approval, presser())
  assert.deepEqual(calls.writes, [])
  assert.deepEqual(settled.map((row) => [row.status, row.failureReason]), [['failed', 'unknown_stage']])
})

test('Approve adds a next step as the presser, keyed by the entry', async () => {
  const { prisma } = fakePrisma({ kind: 'follow_up', value: { kind: 'follow_up', assigneeUserId: ASSIGNEE,
    dueDate: '2026-11-24', title: 'Poslat nabídku na 40 výtisků' } })
  const { services, calls } = fakeServices()
  await runClientsRecordApplyEffect(prisma, services, approval, presser())
  assert.deepEqual(calls.tasks, [{ requestId: ENTRY, input: { title: 'Poslat nabídku na 40 výtisků',
    clientReference: { provider: 'deepcrm', teamId: TEAM, objectId: 'contacts', recordId: 'crm-record-1' },
    dueDate: '2026-11-24T12:00:00.000Z', assigneeUserId: ASSIGNEE } }])
})

test('nobody but a person on the channel, in its team, applies an entry', async () => {
  const stage = { kind: 'stage' as const, value: { kind: 'stage', stage: 'proposal' } }
  for (const [actor, options, reason] of [
    [presser({ credential: 'paired-program' }), {}, 'person_required'],
    [presser({ actorType: 'agent' }), {}, 'person_required'],
    [presser({ teamId: OTHER_TEAM }), {}, 'other_team'],
    [presser(), { grant: false }, 'presser_not_on_channel'],
    [presser(), { linked: false }, 'no_record'],
  ] as const) {
    const { prisma, settled } = fakePrisma(stage, options)
    const { services, calls } = fakeServices()
    await runClientsRecordApplyEffect(prisma, services, approval, actor)
    assert.deepEqual([calls.writes, calls.tasks], [[], []], reason)
    assert.deepEqual(settled.map((row) => row.failureReason), [reason])
  }
})

test('an entry already settled is left alone, and a CRM outage retries without failing it', async () => {
  const done = fakePrisma({ kind: 'stage', value: { kind: 'stage', stage: 'proposal' }, status: 'declined' })
  const result = await runClientsRecordApplyEffect(done.prisma, fakeServices().services, approval, presser())
  assert.equal(result.note, 'customer record entry already declined')
  assert.deepEqual(done.settled, [])

  const down = fakePrisma({ kind: 'stage', value: { kind: 'stage', stage: 'proposal' } })
  const { services } = fakeServices()
  services().crm.get = async () => { throw new CrmRecordError(503, 'CRM_UNAVAILABLE') }
  const retry = await runClientsRecordApplyEffect(down.prisma, services, approval, presser())
  assert.equal(retry.retry, true)
  assert.deepEqual(down.settled, [])
})

test('a conversation relinked to another client record since the proposal applies nothing', async () => {
  for (const kind of ['stage', 'follow_up'] as const) {
    const value = kind === 'stage' ? { kind, stage: 'proposal' }
      : { kind, assigneeUserId: ASSIGNEE, dueDate: '2026-11-24', title: 'Zavolat' }
    for (const clientRecordRef of [{ ...LINKED, recordId: 'crm-record-OLD' }, null]) {
      const { prisma, settled } = fakePrisma({ kind, value, clientRecordRef })
      const { services, calls } = fakeServices()
      const result = await runClientsRecordApplyEffect(prisma, services, approval, presser())
      assert.equal(result.note, 'customer record entry not applied: record_changed')
      assert.deepEqual([calls.writes, calls.tasks], [[], []], kind)
      assert.deepEqual(settled.map((row) => [row.status, row.failureReason]), [['failed', 'record_changed']])
    }
  }
})
