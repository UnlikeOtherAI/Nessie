const PRIVATE_AGENT_HOME_DM_KEY_PREFIX = 'agent:'

/**
 * The key a private agent's home DM is found by: one per agent, with its
 * owner, provisioned with it (`ensurePrivateAgentHome`).
 *
 * It lives apart from the provisioner because the channel record mapper has to
 * recognise the key too, and the provisioner imports the mapper's module.
 */
export const privateAgentHomeDmKey = (input: {
  agentId: string
  organizationId: string
  ownerUserId: string
}): string =>
  `${PRIVATE_AGENT_HOME_DM_KEY_PREFIX}${input.organizationId}:${input.ownerUserId}:${input.agentId}`

/**
 * Whether a DM key is a private agent's home. Its last two ids are its owner's
 * and its agent's, which is the shape of two people's DM key once that key's
 * organisation and team are dropped — so a reader after "the person on the
 * other side" must ask this first.
 */
export const isPrivateAgentHomeDmKey = (dmKey: string): boolean =>
  dmKey.startsWith(PRIVATE_AGENT_HOME_DM_KEY_PREFIX)
