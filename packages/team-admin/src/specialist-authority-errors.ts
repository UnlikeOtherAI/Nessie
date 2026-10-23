export class AgentSpecialistError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 403) {
    super(message)
    this.name = 'AgentSpecialistError'
  }
}

export class SpecialistAuthorityUnavailableError extends Error {
  readonly statusCode = 503
  readonly code = 'SPECIALIST_AUTHORITY_UNAVAILABLE'
  constructor() { super('Account authority is temporarily unavailable. Try again shortly.') }
}
