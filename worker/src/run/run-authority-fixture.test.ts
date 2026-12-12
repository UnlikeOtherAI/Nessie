import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { assertRunAdmission, captureRunAuthorityOrigin } from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createRunAuthorityFixture } from './run-authority.fixture.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const runId = '00000000-0000-4000-8000-000000000002'
const actor = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: '00000000-0000-4000-8000-000000000003' },
  tenant: { organizationId, teamId: '00000000-0000-4000-8000-000000000004' },
  actionContext: { requestId: 'fixture-original' },
})

test('run fixture captures only registered new work and refuses source or tenant substitution', async () => {
  const authority = createRunAuthorityFixture(organizationId, null, { teamId: actor.tenant.teamId!, projectId: null })
  const prisma = { $executeRaw: async (...args: unknown[]) => authority.execute(...args),
    $queryRaw: async (...args: unknown[]) => authority.query(...args) } as unknown as PrismaClient
  await assert.rejects(captureRunAuthorityOrigin(prisma, runId, actor), /RUN_ORIGINAL_AUTHORITY_MISSING/u)
  authority.register(runId)
  await captureRunAuthorityOrigin(prisma, runId, actor)
  await captureRunAuthorityOrigin(prisma, runId, structuredClone(actor))
  await assert.rejects(captureRunAuthorityOrigin(prisma, runId, { ...actor,
    actor: { ...actor.actor, actorId: '00000000-0000-4000-8000-000000000005' } }),
  /RUN_ORIGINAL_AUTHORITY_MISMATCH/u)
  await assert.rejects(captureRunAuthorityOrigin(prisma, runId, { ...actor,
    tenant: { ...actor.tenant, organizationId: '00000000-0000-4000-8000-000000000006' as never } }),
  /RUN_ORIGINAL_AUTHORITY_MISSING/u)
  await captureRunAuthorityOrigin(prisma, runId, actor)
})

test('run fixture requires matching persisted ingress or a verified parent before writing admission', async () => {
  const authority = createRunAuthorityFixture(organizationId)
  const prisma = { $queryRaw: async (...args: unknown[]) => authority.query(...args) } as unknown as PrismaClient
  const scope = {
    agentId: '00000000-0000-4000-8000-0000000000a1', threadId: '00000000-0000-4000-8000-0000000000a2',
    channelId: '00000000-0000-4000-8000-0000000000a3', principalUserId: null, replyPlacement: null,
  }
  const messageId = '00000000-0000-4000-8000-0000000000a4'
  const child = '00000000-0000-4000-8000-0000000000a5'
  authority.register(runId, scope, { triggerMessageId: messageId })
  authority.register(child, scope, { continuationOfRunId: runId })
  await assert.rejects(assertRunAdmission(prisma, { runId: child, ...scope }), /INDEPENDENT_RUN_ADMISSION_REQUIRED/u)

  authority.seedIngress({ ...scope, messageId, userId: actor.actor.actorId })
  await assert.rejects(assertRunAdmission(prisma, { runId, ...scope, threadId: child }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/u)
  await assertRunAdmission(prisma, { runId, ...scope })
  await assertRunAdmission(prisma, { runId: child, ...scope })
})
