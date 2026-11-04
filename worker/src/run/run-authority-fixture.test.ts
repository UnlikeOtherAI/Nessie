import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { captureRunAuthorityOrigin } from '@nessie/db'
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
