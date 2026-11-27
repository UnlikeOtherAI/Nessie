import assert from 'node:assert/strict'
import test from 'node:test'
import type { Attachment, PrismaClient } from '@prisma/client'

import { emailPictureAuthorityForAgent } from '../src/services/email-picture-access.js'

const scope = { agentId: 'agent', channelId: 'room', teamId: 'team-a', organizationId: 'org' }

test('an agent cannot reuse a private upload or a rendition from another team', async () => {
  let uploaderId: string | null = 'person-who-sent-before'
  const db = {
    attachment: { findFirst: async () => ({
      id: 'picture', organizationId: 'org', uploaderId,
    } as Attachment) },
    toolImageAttachment: { count: async () => 0 },
    personalAssistantPortrait: { count: async () => 0 },
    financeNativeArtifactOutput: { count: async () => 0 },
    financeCashReceipt: { count: async () => 0 },
    financeCashStatement: { count: async () => 0 },
    dashboardDataset: { count: async () => 0 },
    dashboardSourceMaterial: { count: async () => 0 },
    storageUsageEvent: { findFirst: async ({ where }: { where: { teamId: string } }) =>
      where.teamId === 'team-a' ? { id: 'agent-export-receipt' } : null },
  } as unknown as PrismaClient

  assert.equal(await emailPictureAuthorityForAgent(db, scope)('picture'), false)
  uploaderId = null
  assert.equal(await emailPictureAuthorityForAgent(db, { ...scope, teamId: 'team-b' })('picture'), false)
  assert.equal(await emailPictureAuthorityForAgent(db, scope)('picture'), true)
})
