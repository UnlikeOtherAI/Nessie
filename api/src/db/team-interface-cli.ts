import { parseArgs } from 'node:util'

import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { readTeamInterface, writeTeamInterface } from '@nessie/team-admin'
import { TeamInterfaceSchema } from '@nessie/schemas'

/**
 * Read or set a local team's interface, for development and tests only.
 *
 *   pnpm --filter @nessie/api team:interface --team <team id>
 *   pnpm --filter @nessie/api team:interface --team <team id> --set family
 *
 * Export `DATABASE_URL` first. It calls the same `writeTeamInterface` team
 * creation uses; no product route changes an existing team's interface. The
 * write is recorded as the team organisation's oldest active owner unless
 * `--by <user id>` names someone. Sign in again (or wait for the next `/me`
 * poll) to see the shell follow.
 */

const usage = 'Usage: team:interface --team <team id> [--set work|family] [--by <user id>]'

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: { team: { type: 'string' }, set: { type: 'string' }, by: { type: 'string' } },
  })
  if (!values.team) throw new Error(usage)
  const teamId = values.team
  const prisma = getPrismaClient()
  try {
    if (values.set === undefined) {
      console.log(`${teamId}: ${await readTeamInterface(prisma, teamId)}`)
      return
    }
    const next = TeamInterfaceSchema.safeParse(values.set)
    if (!next.success) throw new Error(usage)
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { project: { select: { organizationId: true } } },
    })
    if (!team) throw new Error(`Team ${teamId} does not exist.`)
    const updatedByUserId = values.by ?? (await prisma.organizationMember.findFirst({
      where: { organizationId: team.project.organizationId, role: 'owner', deactivatedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { userId: true },
    }))?.userId
    if (!updatedByUserId) throw new Error('The team has no active owner; pass --by <user id>.')
    await writeTeamInterface(prisma, { interface: next.data, teamId, updatedByUserId })
    console.log(`${teamId}: ${await readTeamInterface(prisma, teamId)}`)
  } finally {
    await disconnectPrismaClient()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
