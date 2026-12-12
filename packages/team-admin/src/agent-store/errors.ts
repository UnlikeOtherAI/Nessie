import type { AgentStoreErrorCode } from '@nessie/schemas'

/**
 * The code an agent the caller cannot reach answers with on the store's
 * `/api/v1/agents/:agentId/store…` routes — the same 404 `/api/v1/agents/:agentId`
 * itself answers, so an agent of another team, or another person's private
 * agent, reads exactly as a missing one wherever it is asked about. The
 * contract's codes name a listing, a version and an item, never an agent.
 */
export const AGENT_STORE_AGENT_NOT_FOUND = 'AGENT_NOT_FOUND'

export type AgentStoreRefusalCode = AgentStoreErrorCode | typeof AGENT_STORE_AGENT_NOT_FOUND

/**
 * One status per code, so every route answers a refusal alike. Something the
 * caller may not see is a 404 — never a 403, which would confirm it exists.
 */
const STATUS_BY_CODE: Record<AgentStoreRefusalCode, number> = {
  AGENT_NOT_FOUND: 404,
  AGENT_STORE_LISTING_NOT_FOUND: 404,
  AGENT_STORE_VERSION_NOT_FOUND: 404,
  AGENT_STORE_ITEM_NOT_FOUND: 404,
  AGENT_STORE_NOT_PUBLISHABLE: 403,
  AGENT_STORE_AUDIENCE_NOT_ALLOWED: 403,
  AGENT_STORE_VERSION_OPEN: 409,
  AGENT_STORE_VERSION_NOT_EDITABLE: 409,
  AGENT_STORE_ITEM_REQUIRED: 400,
  AGENT_STORE_ITEM_SHAPE: 400,
  AGENT_STORE_GATE_NOT_PASSED: 409,
  AGENT_STORE_OVER_LIMIT: 400,
  AGENT_STORE_SELECTION_INVALID: 400,
  AGENT_STORE_CHANGE_NOTE_REQUIRED: 400,
  AGENT_STORE_PICTURE_NOT_AFFIRMED: 400,
  AGENT_STORE_ALREADY_DECIDED: 409,
  AGENT_STORE_INSTALL_REFUSED: 403,
  AGENT_STORE_INSTALL_CHOICE_INVALID: 400,
  AGENT_STORE_REVIEWER_REQUIRED: 403,
}

/**
 * A refusal from an Agent Store service. Routes map it as the package's other
 * coded errors are mapped:
 * `sendApiError(reply, error.statusCode, error.code, error.message, undefined, error.details)`.
 * `details` carries what a screen needs to say why — a not-publishable reason,
 * the gate's blockers — and never text from a version.
 */
export class AgentStoreError extends Error {
  readonly statusCode: number

  constructor(
    readonly code: AgentStoreRefusalCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AgentStoreError'
    this.statusCode = STATUS_BY_CODE[code]
  }
}
