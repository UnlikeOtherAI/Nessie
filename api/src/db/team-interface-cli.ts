import { parseArgs } from 'node:util'

import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { applyTeamInterface, readTeamInterface } from '@nessie/team-admin'
import { TeamInterfaceSchema } from '@nessie/schemas'

/**
 * Read or set a local team's interface, for development and tests only.
 *
 *   pnpm --filter @nessie/api team:interface --team <team id>
 *   pnpm --filter @nessie/api team:interface --team <team id> --set family [--name <family name>] [--language cs]
 *
 * Export `DATABASE_URL` first. It calls the same `applyTeamInterface` team
 * creation uses, so a local family gets the family's starting set (its chat,
 * lists, parents' project and notes) and a second run adds only what is
 * missing; no product route changes an existing team's interface. The write
 * is recorded as the team organisation's oldest active owner unless
 * `--by <user id>` names someone; the starting set's names are English unless
 * `--language cs`. Sign in again (or wait for the next `/me` poll) to see the
 * shell follow.
 */

const usage = 'Usage: team:interface --team <team id> [--set work|family] [--by <user id>]'
  + ' [--name <family name>] [--language en-GB|cs]'

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      team: { type: 'string' }, set: { type: 'string' }, by: { type: 'string' },
      name: { type: 'string' }, language: { type: 'string' },
    },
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
    await prisma.$transaction((tx) => applyTeamInterface(tx, {
      teamId, teamInterface: next.data, updatedByUserId, familyName: values.name, language: values.language,
    }))
    console.log(`${teamId}: ${await readTeamInterface(prisma, teamId)}`)
  } finally {
    await disconnectPrismaClient()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
