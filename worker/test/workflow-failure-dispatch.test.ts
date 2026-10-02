import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { installPersonalSettingsRelay } from '@nessie/runtime'
import { getPrismaClient } from '@nessie/db'

import type { WorkflowRunFailureDispatchJobPayload } from '@nessie/schemas'
import { createOriginalAuthorityFixture, installOriginalAuthorityEnvironment,
  withOriginalAuthorityControlResponder } from '../src/run/original-authority.test-support.js'
import { originalWorkflowFailureNotificationFixture,
  withOriginalWorkflowFailureNotificationFixture } from '../src/run/original-mcp-execution.test-support.js'
import { readWorkerNotificationPreferences } from '../src/authority/notification-recipients.js'
import {
  handleWorkflowRunFailureDispatch,
  resolveWorkflowFailureRecipientIds,
  type WorkflowFailureDispatchPrisma,
} from '../src/control/workflow-failure-dispatch.js'

// W23 — recipients are resolved from live team authority at delivery time:
// the installation creator (still an active team member) and the channel's
// owners. A departed creator and a non-owner channel member drop out.

const PAYLOAD: WorkflowRunFailureDispatchJobPayload = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  workflowInstallationId: '00000000-0000-4000-8000-000000000002',
  workflowRunId: '00000000-0000-4000-8000-000000000003',
}
const TEAM_ID = '00000000-0000-4000-8000-000000000011'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000021'
const CREATOR_ID = '00000000-0000-4000-8000-000000000013'
const MANAGER_ID = '00000000-0000-4000-8000-000000000014'
const MEMBER_ID = '00000000-0000-4000-8000-000000000015'
const QUEUE_AUTHOR_ID = '00000000-0000-4000-8000-000000000019'

installOriginalAuthorityEnvironment()
installPersonalSettingsRelay({ settings: null,
  keyRing: { activeVersion: 'fixture', keys: { fixture: 'test-at-rest-encryption-root' } } })

type State = {
  channelMembers: Array<{ channelId: string; role: string; userId: string }>
  installation: {
    channelId: string | null
    createdByActorId: string
    createdByActorType: string
  } | null
  teamDirectoryUsers: string[]
}

const makeFakePrisma = (state: State): WorkflowFailureDispatchPrisma =>
  ({
    workflowInstallation: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => {
        assert.deepEqual(where, { id: PAYLOAD.workflowInstallationId, organizationId: PAYLOAD.organizationId })
        return state.installation
      },
    },
    channelMember: {
      findMany: async ({ where }: { where: { channelId: string; role: string } }) => {
        assert.deepEqual(where, { channelId: CHANNEL_ID, role: 'owner' })
        return state.channelMembers.filter(
          (member) => member.channelId === where.channelId && member.role === where.role,
        )
      },
    },
  }) as unknown as WorkflowFailureDispatchPrisma

const runWithWorkflowFailureAuthority = async <T>(state: State, body: () => Promise<T>): Promise<T> => {
  const recipients = new Set(state.teamDirectoryUsers)
  const receipts = new Map<string, { userId: string; sessionId: string; scopeGeneration: string }>()
  const undeclaredOperations: string[] = []
  const authority = await createOriginalAuthorityFixture({
    organizationId: PAYLOAD.organizationId, teamId: TEAM_ID,
    principalKind: 'user', principalId: QUEUE_AUTHOR_ID,
  })
  const source = originalWorkflowFailureNotificationFixture({
    authorUserId: QUEUE_AUTHOR_ID,
    claimId: authority.admission.scope.authorityRef,
    claimFence: authority.admission.scope.authorityFence,
    organizationId: PAYLOAD.organizationId,
    payload: PAYLOAD,
    topic: 'workflow.run.failure-dispatch',
    teamId: TEAM_ID,
  })
  return withOriginalAuthorityControlResponder((operation, input) => {
    if (operation === 'auth_get_local_directory_profile' && input['purpose'] === 'current_team_roster') {
      return { members: [...recipients].map((userId) => ({ userId, displayName: userId,
        teamRole: 'member', organizationRole: 'member', email: null })) }
    }
    if (operation === 'auth_get_local_directory_profile' && input['purpose'] === 'current_team_descriptor') {
      return { name: 'Fixture Team' }
    }
    if (operation === 'auth_begin_purpose_capability' && input['purpose'] === 'local_notification_recipient') {
      const userId = input['userId']
      if (typeof userId !== 'string' || !recipients.has(userId)) return null
      const id = randomUUID()
      const sessionId = randomUUID()
      const scopeGeneration = '1'
      receipts.set(id, { userId, sessionId, scopeGeneration })
      return { id, fence: 'a'.repeat(64), expiresAt: Date.now() + 60_000, userId, sessionId,
        scopeGeneration, organizationId: PAYLOAD.organizationId, teamId: TEAM_ID, preferences: {} }
    }
    if (operation === 'auth_begin_purpose_capability' && input['purpose'] === 'admit_local_notification_recipient') {
      const receipt = typeof input['receiptId'] === 'string' ? receipts.get(input['receiptId']) : undefined
      if (!receipt || input['receiptFence'] !== 'a'.repeat(64)) return null
      return { organizationId: PAYLOAD.organizationId, teamId: TEAM_ID, principalKind: 'user',
        principalId: receipt.userId, subjectVersion: '1', authorityKind: 'human_session',
        authorityRef: receipt.sessionId, authorityFence: receipt.scopeGeneration,
        evidenceDigest: 'b'.repeat(64), externalOrganizationId: null, externalTeamId: null,
        uoaSubject: null, uoaTokenVersion: null, localOrganizationRole: 'member', localTeamRole: 'member',
        sourceMode: 'interactive', expiresAt: Date.now() + 60_000 }
    }
    undeclaredOperations.push(`${operation}:${String(input['purpose'] ?? '')}`)
    return undefined
  }, async () => {
    const result = await withOriginalWorkflowFailureNotificationFixture(source, () => authority.run(body))
    assert.deepEqual(undeclaredOperations, [], 'workflow notification control fixture must declare every operation')
    return result
  })
}

test('W23: creator + channel owners are the recipients', async () => {
  const state: State = {
    channelMembers: [
      { channelId: CHANNEL_ID, role: 'owner', userId: MANAGER_ID },
      { channelId: CHANNEL_ID, role: 'member', userId: MEMBER_ID },
    ],
    installation: {
      channelId: CHANNEL_ID,
      createdByActorId: CREATOR_ID,
      createdByActorType: 'user',
    },
    teamDirectoryUsers: [CREATOR_ID, MANAGER_ID],
  }

  const recipients = await runWithWorkflowFailureAuthority(state, () =>
    resolveWorkflowFailureRecipientIds(makeFakePrisma(state), PAYLOAD))
  assert.deepEqual([...recipients].sort(), [CREATOR_ID, MANAGER_ID])
})

test('W23: a deactivated creator and non-owner channel members drop out', async () => {
  const state: State = {
    channelMembers: [{ channelId: CHANNEL_ID, role: 'member', userId: MEMBER_ID }],
    installation: {
      channelId: CHANNEL_ID,
      createdByActorId: CREATOR_ID,
      createdByActorType: 'user',
    },
    teamDirectoryUsers: [],
  }

  const recipients = await runWithWorkflowFailureAuthority(state, () =>
    resolveWorkflowFailureRecipientIds(makeFakePrisma(state), PAYLOAD))
  assert.deepEqual(recipients, [])
})

test('W23: a missing installation notifies nobody', async () => {
  const state: State = {
    channelMembers: [],
    installation: null,
    teamDirectoryUsers: [],
  }

  const recipients = await runWithWorkflowFailureAuthority(state, () =>
    resolveWorkflowFailureRecipientIds(makeFakePrisma(state), PAYLOAD))
  assert.deepEqual(recipients, [])
})

test('finding 13: failure writes one durable alert per entitled recipient without devices', async () => {
  const eventKeys = new Set<string>()
  const written: Array<{ eventKey: string; userId: string; workflowRunId: string }> = []
  const state: State = {
      channelMembers: [],
      installation: { channelId: null, createdByActorId: CREATOR_ID, createdByActorType: 'user' },
      teamDirectoryUsers: [CREATOR_ID],
  }
  const prisma = {
    ...makeFakePrisma(state),
    workflowRun: {
      findFirst: async () => ({
        id: PAYLOAD.workflowRunId,
        installation: { channelId: null, workflowTemplate: { name: 'Daily briefing' } },
      }),
    },
    user: {
      findMany: async () => [{ id: CREATOR_ID, preferences: {} }],
    },
    userAlert: {
      createMany: async ({ data }: { data: Array<{ eventKey: string; userId: string; workflowRunId: string }> }) => {
        for (const row of data) {
          if (!eventKeys.has(`${row.userId}:${row.eventKey}`)) {
            eventKeys.add(`${row.userId}:${row.eventKey}`)
            written.push(row)
          }
        }
        return { count: written.length }
      },
    },
    pushCredential: { findMany: async () => [] },
  } as unknown as WorkflowFailureDispatchPrisma

  await runWithWorkflowFailureAuthority(state, async () => {
    const captured = await getPrismaClient().$queryRaw<Array<{ captured: boolean }>>`
      SELECT security.capture_original_notification_execution_origin() AS captured
    `
    assert.deepEqual(captured, [{ captured: true }])
    assert.deepEqual(await readWorkerNotificationPreferences(CREATOR_ID), {})
    await handleWorkflowRunFailureDispatch({ encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture' } }, prisma }, PAYLOAD)
    await handleWorkflowRunFailureDispatch({ encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture' } }, prisma }, PAYLOAD)
  })

  assert.deepEqual(written, [{
    channelId: null,
    eventKey: `workflow-run-failure:${PAYLOAD.workflowRunId}`,
    kind: 'workflow_run_failed',
    organizationId: PAYLOAD.organizationId,
    userId: CREATOR_ID,
    workflowRunId: PAYLOAD.workflowRunId,
  }])
})

test('finding 13: revocation before delivery writes no workflow-failure alert', async () => {
  let wrote = false
  const state: State = {
      channelMembers: [],
      installation: { channelId: null, createdByActorId: CREATOR_ID, createdByActorType: 'user' },
      teamDirectoryUsers: [],
  }
  const prisma = {
    ...makeFakePrisma(state),
    workflowRun: {
      findFirst: async () => ({
        id: PAYLOAD.workflowRunId,
        installation: { channelId: null, workflowTemplate: { name: 'Daily briefing' } },
      }),
    },
    userAlert: { createMany: async () => { wrote = true; return { count: 1 } } },
    user: { findMany: async () => [] },
  } as unknown as WorkflowFailureDispatchPrisma

  await runWithWorkflowFailureAuthority(state, () =>
    handleWorkflowRunFailureDispatch({ encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture' } }, prisma }, PAYLOAD))

  assert.equal(wrote, false)
})
