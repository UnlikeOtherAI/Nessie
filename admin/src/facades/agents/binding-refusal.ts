import { ApiClientError } from '@nessie/client-core'

const bindingRefusals = {
  AGENT_VISIBILITY_PRIVATE: 'overhaul.agentBindingPrivate',
  AGENT_BINDING_CROSS_TEAM: 'overhaul.agentBindingDifferentTeam',
  AGENT_BINDING_READ_ONLY_CHANNEL: 'overhaul.agentBindingReadOnly',
} as const

/** Typed server refusals are translated; unknown failures keep the form fallback. */
export const agentBindingRefusalKey = (error: unknown) =>
  error instanceof ApiClientError && error.status === 403 && typeof error.code === 'string'
    && Object.hasOwn(bindingRefusals, error.code)
    ? bindingRefusals[error.code as keyof typeof bindingRefusals]
    : undefined
