import type { PrismaClient } from '@prisma/client'
import type { MeMembership, MeResponse, TeamInterface } from '@nessie/schemas'

import { appsArePartitioned } from '../lib/app-interface.js'
import { pickAppTeam, readUoaTeamAppInterfaces } from './uoa-team-app.js'

type MeLists = Pick<MeResponse, 'uoaTeams' | 'uoaPendingInvites' | 'appTeam'> & { memberships: MeMembership[] }

/**
 * A `/me` answer names only teams of the session's app
 * (docs/standards/team-hosts.md, "Two apps, one sign-in"): its memberships,
 * its sign-in service directory and the invitations waiting in it. An
 * organisation or project left with no team of the app goes with them. While
 * the session's own team is of the other app it also names the team of its
 * app the server picks for it (`appTeam`). Without two apps it is unchanged.
 */
export const scopeMeToApp = async (
  prisma: PrismaClient,
  input: MeLists & { app: TeamInterface; userId: string; teamInterface: TeamInterface },
): Promise<MeLists> => {
  const { app } = input
  if (!appsArePartitioned()) {
    return { memberships: input.memberships, uoaTeams: input.uoaTeams, uoaPendingInvites: input.uoaPendingInvites }
  }
  // A project that belongs to no team is in no app and stays; one whose teams
  // are all of the other app goes, and so does an organisation left with none.
  const memberships = input.memberships.flatMap((membership) => {
    const hadTeams = membership.projects.some((project) => project.teams.length > 0)
    const projects = membership.projects.flatMap((project) => {
      if (project.teams.length === 0) return [project]
      const teams = project.teams.filter((team) => team.interface === app)
      return teams.length > 0 ? [{ ...project, teams }] : []
    })
    return hadTeams && !projects.some((project) => project.teams.length > 0) ? [] : [{ ...membership, projects }]
  })
  const uoaTeams = input.uoaTeams?.filter((team) => team.interface === app)
  const invites = input.uoaPendingInvites
  const inviteInterface = invites?.length
    ? await readUoaTeamAppInterfaces(prisma, invites, input.userId) : null
  const uoaPendingInvites = invites && inviteInterface
    ? invites.filter((invite) => inviteInterface(invite) === app) : invites
  const pick = input.teamInterface !== app && uoaTeams?.length
    ? await pickAppTeam(prisma, { userId: input.userId, app, candidates: uoaTeams }) : null
  return {
    memberships,
    uoaTeams,
    uoaPendingInvites,
    ...(pick ? { appTeam: { organizationId: pick.organizationId, teamId: pick.teamId } } : {}),
  }
}
