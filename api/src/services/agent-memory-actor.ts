import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

export class AgentMemoryError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'AgentMemoryError'
  }
}

/** A person in their selected team. */
export type MemoryActor = {
  actor: AuthorizedActionContext
  organizationId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

