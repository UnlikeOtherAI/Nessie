import { sendApiError } from '../lib/api.js'
import {
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
} from '../services/agents.js'
import { AgentEditAuthorityError } from '../services/agent-management.js'
import {
  AgentAvatarGenerationError,
  AgentModelSelectionError,
  LedgerAgentModelCatalogError,
} from '@nessie/team-admin'
import {
  AGENT_TOOL_POLICY_ERROR_CODES,
  AgentToolPolicyError,
} from '../services/agent-tool-policy.js'
import { sendPreparedLiveTeamPeopleError, sendUoaAuthorityError } from '../lib/uoa-authority-errors.js'

export const sendAgentOwnerAuthorityError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => sendPreparedLiveTeamPeopleError(reply, error, {
  missingCode: 'AGENT_TEAM_NOT_FOUND',
  missingMessage: 'The selected team is no longer available.',
  staleCode: 'AGENT_OWNER_AUTHORITY_STALE',
  staleMessage: 'Team membership changed. Refresh and try again.',
}) || sendUoaAuthorityError(reply, error)

export const sendAgentAvatarGenerationError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof AgentAvatarGenerationError)) return false
  sendApiError(reply, 503, 'AGENT_AVATAR_GENERATION_UNAVAILABLE', error.message)
  return true
}

/**
 * An edit refusal is a 403, not a 404: the caller has already been shown this
 * agent by the entitlement check, so hiding it now would only be confusing. The
 * refusal names the state — who owns it, or that nobody may edit a
 * blueprint-managed agent — so the person knows what to ask for.
 */
export const sendAgentEditAuthorityError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof AgentEditAuthorityError)) return false
  sendApiError(reply, 403, error.code, error.message)
  return true
}

export const sendProtectedPolicyError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
) => {
  if (
    error instanceof AgentToolPolicyError
    && error.code === AGENT_TOOL_POLICY_ERROR_CODES.PROTECTED_INPUT
  ) {
    sendApiError(reply, 400, error.code, error.message)
    return true
  }
  return false
}

export const sendAgentManagementError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER
  ) {
    sendApiError(reply, 403, error.code, error.message)
    return true
  }
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND
  ) {
    sendApiError(reply, 404, error.code, error.message)
    return true
  }
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_TRANSFER_UNSUPPORTED
  ) {
    sendApiError(reply, 400, error.code, error.message)
    return true
  }
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.TODOS_IN_USE
  ) {
    sendApiError(reply, 409, error.code, error.message)
    return true
  }
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT
  ) {
    sendApiError(reply, 409, error.code, error.message)
    return true
  }
  if (
    error instanceof AgentManagementError
    && error.code === AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_REPLACEMENT_REQUIRED
  ) {
    sendApiError(reply, 400, error.code, error.message)
    return true
  }
  return false
}

export const sendAgentModelCatalogError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof LedgerAgentModelCatalogError)) {
    return false
  }

  const status = error.code === 'LEDGER_AGENT_MODEL_NOT_AVAILABLE' ? 400 : 503
  sendApiError(reply, status, error.code, error.message)
  return true
}

/**
 * A personal-subscription selection this person cannot make: the plan is not
 * linked, the provider is unknown to the deployment, the model is not one that
 * provider offers, or the agent's owner is not the person spending.
 *
 * Mapped HERE because `assertAgentModelSelection` throws on the same `model` /
 * `provider` write that `LedgerAgentModelCatalogError` does, and only the
 * Ledger arm had a mapper: every subscription refusal reached the generic
 * handler and came back as a 500 "An unexpected error occurred", which is what
 * saving an agent onto a second linked plan looked like from the form.
 *
 * A 400, not a 403: the caller may edit this agent, and the refusal is about
 * the selection they sent. The validator's own message names what to do.
 */
export const sendAgentModelSelectionError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof AgentModelSelectionError)) return false
  sendApiError(reply, 400, error.code, error.message)
  return true
}
