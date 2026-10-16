import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { liveBoundProjectLabel } from '../src/services/uoa-project-label.js'
import type { UoaDirectoryReader } from '../src/services/uoa-project-label.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound anchor labels resolve through the current UOA directory on a cold cache', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = `org_${randomUUID()}`
  const projectId = randomUUID()
  const localTeamId = randomUUID()
  const externalTeamId = `team_${randomUUID()}`
  const userId = randomUUID()
  const identity = {
    organizationId: externalOrgId,
    subject: `subject_${randomUUID()}`,
    teamId: externalTeamId,
    tokenVersion: 4,
  }
  try {
    await prisma.organization.create({
      data: { id: organizationId, name: null, externalOrgId },
    })
    await prisma.project.create({
      data: { id: projectId, organizationId, name: null },
    })
    await prisma.team.create({
      data: {
        id: localTeamId,
        projectId,
        name: null,
        externalOrgId,
        externalTeamId,
      },
    })

    let directoryReads = 0
    const readDirectory: UoaDirectoryReader = async (_prisma: PrismaClient, _userId: string, session: {
      providerType: string
      organizationId: string
      identity: typeof identity
    }) => {
      directoryReads += 1
      assert.equal(session.providerType, 'uoa')
      assert.equal(session.organizationId, organizationId)
      assert.equal(session.identity.teamId, externalTeamId)
      return {
        uoaPendingInvites: undefined,
        uoaTeams: [{
          organizationId: externalOrgId,
          teamId: externalTeamId,
          label: 'Live UOA name',
          active: true,
        }],
      }
    }
    const input = {
      organizationId,
      projectId,
      userId,
      selectedTeamId: localTeamId,
      verifiedLocalTeamIds: [localTeamId],
      uoaIdentity: identity,
    }

    assert.notEqual(localTeamId, externalTeamId)
    assert.equal(await liveBoundProjectLabel(prisma, input, readDirectory), 'Live UOA name')
    assert.equal(directoryReads, 1)

    const unavailableDirectory = async () => ({
      uoaPendingInvites: undefined,
      uoaTeams: undefined,
    })
    assert.equal(await liveBoundProjectLabel(prisma, input, unavailableDirectory), null)
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
