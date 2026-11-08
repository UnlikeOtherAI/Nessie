import { readExecutorAudience } from '@nessie/executor-manage'
import {
  EXECUTOR_AUDIENCE_NAMED_MAXIMUM, ExecutorDaemonAudienceResponseSchema, UoaSessionIdentitySchema,
  type ExecutorDaemonAudienceRequest, type ExecutorDaemonAudienceResponse,
} from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { RouteDeps } from '../routes/types.js'

const NAME_MAXIMUM = 160

const shown = (name: string | null | undefined): string | null => {
  const trimmed = name?.trim()
  return trimmed ? trimmed.slice(0, NAME_MAXIMUM) : null
}

/**
 * "Who can send work here" for the computer's own app
 * (`POST /api/executor-daemon/audience`). The grants come from the signed
 * read; people's names are resolved now, through the same exact-team roster
 * every Nessie screen uses, as the computer's owner (their captured proof).
 * Nothing is stored: the computer keeps the answer in memory as a view.
 *
 * Without a usable owner proof — a computer paired before proofs were
 * captured, or one whose proof is spent until its owner confirms it in Nessie
 * — the people are counted and not named. A directory that is unavailable is
 * an error the app retries.
 */
export const answerExecutorAudience = async (
  deps: Pick<RouteDeps, 'personDisplays' | 'prisma'>,
  request: ExecutorDaemonAudienceRequest,
): Promise<ExecutorDaemonAudienceResponse> => {
  const facts = await readExecutorAudience(deps.prisma, request)
  const identity = UoaSessionIdentitySchema.safeParse(facts.pairingUoaIdentity)
  let names = new Map<string, string | null>()
  try {
    const people = await deps.personDisplays.resolve(deps.prisma, {
      organizationId: facts.organizationId, teamId: facts.teamId, userIds: facts.people.map((person) => person.userId),
      ...(identity.success ? { identity: identity.data } : {}),
    })
    names = new Map(people.map((person) => [person.userId, person.displayName]))
  } catch (error) {
    if (!(error instanceof UoaRosterIdentityError)) throw error
  }
  const people = facts.people.flatMap((person) => {
    const name = shown(names.get(person.userId))
    return name ? [{ isOwner: person.isOwner, name }] : []
  })
  return ExecutorDaemonAudienceResponseSchema.parse({
    agents: facts.agents.flatMap((agent) => {
      const name = shown(agent.name)
      return name ? [{ id: agent.id, name }] : []
    }),
    everyoneInTeam: facts.everyoneInTeam,
    observedAt: new Date().toISOString(),
    people: people.slice(0, EXECUTOR_AUDIENCE_NAMED_MAXIMUM),
    peopleCount: facts.people.length,
    projects: facts.projects.flatMap((project) => {
      const name = shown(project.name)
      return name ? [{ id: project.id, name }] : []
    }),
  })
}
