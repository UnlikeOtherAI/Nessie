import type { AuthorizedActionContext } from '@nessie/schemas'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'

type Person = { userId: string; name: string | null; uoaSub?: string; email?: string | null }
const binding = (actor: AuthorizedActionContext) => JSON.stringify([
  actor.actor.actorType, actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId,
  actor.actionContext.effectiveUserId, actor.actionContext.uoaIdentity,
])

class SharingPeopleSnapshot {
  readonly #binding: string
  readonly #expiresAt: number
  readonly #people: readonly Person[]
  constructor(actor: AuthorizedActionContext, people: readonly Person[], startedAt: number) {
    this.#binding = binding(actor)
    this.#expiresAt = startedAt + 30_000
    this.#people = people.map(person => ({ ...person }))
  }
  read(actor: AuthorizedActionContext): Person[] {
    if (binding(actor) !== this.#binding || this.#expiresAt <= Date.now()) throw unavailable()
    return this.#people.map(person => ({ ...person }))
  }
}
const unavailable = () => new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
  'Refresh the current team directory before changing computer access.')

export type PreparedExecutorSharingPeople = SharingPeopleSnapshot

/** The API supplies its fresh exact-team authoritative roster, outside effect locks.
 * This receipt carries neither a human admission nor permission to manage a machine. */
export const prepareExecutorSharingPeople = async (
  actor: AuthorizedActionContext, loadCurrentTeamPeople: () => Promise<readonly Person[]>,
): Promise<PreparedExecutorSharingPeople> => {
  const startedAt = Date.now()
  const people = await loadCurrentTeamPeople()
  return new SharingPeopleSnapshot(actor, people, startedAt)
}

export const readExecutorSharingPeople = (
  prepared: PreparedExecutorSharingPeople | undefined, actor: AuthorizedActionContext,
): Person[] => {
  if (!(prepared instanceof SharingPeopleSnapshot)) throw unavailable()
  return prepared.read(actor)
}
