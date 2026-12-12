/**
 * How a resolved UOA proof travels in a subject assertion. A session proof is a UOA reference
 * (base64url, never containing `:`); an agent connection grant resolves to `agent_grant:<handle>`
 * (uoa-agent-grant.ts). No imports, so the signer and the custody resolver can both use it.
 */
export const AGENT_GRANT_REFERENCE_PREFIX = 'agent_grant:'

export const agentGrantReference = (handle: string): string => `${AGENT_GRANT_REFERENCE_PREFIX}${handle}`

export const isAgentGrantReference = (reference: string): boolean =>
  reference.startsWith(AGENT_GRANT_REFERENCE_PREFIX)

/** The subject-assertion claim for a resolved proof: a session's reference or a grant's handle. */
export const uoaProofClaims = (reference: string | undefined): Record<string, string> => {
  if (!reference) return {}
  return isAgentGrantReference(reference)
    ? { agent_grant: reference.slice(AGENT_GRANT_REFERENCE_PREFIX.length) }
    : { assurance_ref: reference }
}

