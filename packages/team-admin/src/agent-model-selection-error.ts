/** Every refusal of an agent's model choice, mapped to HTTP 400 by the routes and returned to agent tools as is. */
export class AgentModelSelectionError extends Error {
  override readonly name = 'AgentModelSelectionError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}
