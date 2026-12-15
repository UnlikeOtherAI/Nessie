import type { FastifyReply, FastifyRequest } from 'fastify'
import { isSelectedTeam } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { teamDatabaseRefusal, type TableViewer, type TeamDataDeps } from '@nessie/team-data'

import { publishTableChanged } from '../../services/tables/realtime.js'
import { tableViewerFor } from '../../services/tables/viewer.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'
import { failTable } from './respond.js'

// What every `/api/v1/tables` route starts with: Tables are on in this
// deployment, a signed-in person, their selected team, and their viewer in
// it. A mutation is also a person's from a permitted browser origin.

/**
 * The zone relative time reads in. Neither a team nor an organisation has a
 * time zone in the product today, so every query reads UTC, as the plan says
 * a team without one does.
 */
export const TABLES_TIME_ZONE = 'UTC'

export type TablesCall = {
  actor: AuthorizedActionContext
  teamId: string
  viewer: TableViewer
  teamData: TeamDataDeps
  /** `table.changed` after a write that appended history; a failed hint is logged, never the write's failure. */
  changed: (change: { tableId: string; seq: number | null }) => Promise<void>
}

export const createTablesCalls = (deps: RouteDeps) => {
  const teamData: TeamDataDeps = { teamData: deps.teamData, prisma: deps.prisma }

  const open = async (
    request: FastifyRequest, reply: FastifyReply, mutation: false | { emptyBody: boolean },
  ): Promise<TablesCall | null> => {
    // `NESSIE_TEAM_DATA=off`: the section does not exist, so nothing in it does.
    if (!deps.teamData.settings.enabled) {
      failTable(reply, teamDatabaseRefusal('not_available'))
      return null
    }
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (mutation && !requireMailMutationRequest(request, reply, deps, mutation)) return null
    const teamId = actor.tenant.teamId
    if (!isSelectedTeam(teamId)) {
      failTable(reply, teamDatabaseRefusal('not_available'))
      return null
    }
    const viewer = await tableViewerFor(deps.prisma, actor, teamId)
    const changed = async (change: { tableId: string; seq: number | null }): Promise<void> => {
      await publishTableChanged(deps.realtimeHub, { organizationId: actor.tenant.organizationId, teamId }, change)
        .catch((error: unknown) => request.log.warn({ err: error }, 'table.changed broadcast failed'))
    }
    return { actor, teamId, viewer, teamData, changed }
  }

  return {
    /** A read: a signed-in member of the selected team. */
    reader: (request: FastifyRequest, reply: FastifyReply) => open(request, reply, false),
    /** A change with a JSON body, from a permitted browser origin. */
    mutator: (request: FastifyRequest, reply: FastifyReply) => open(request, reply, { emptyBody: false }),
    /** A change that carries no input (a delete, a restore), from a permitted browser origin. */
    action: (request: FastifyRequest, reply: FastifyReply) => open(request, reply, { emptyBody: true }),
  }
}

export type TablesCalls = ReturnType<typeof createTablesCalls>
