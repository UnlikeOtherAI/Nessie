import { CommsAgentModeSchema, EmailCommsAgentModeSchema, type CommsAgentMode, type CommsEndpoint } from '@nessie/schemas'

type Provider = CommsEndpoint['provider']
const EMAIL_MODES = EmailCommsAgentModeSchema.options

/** Ordinary email prepares drafts; Share answer authorizes only its exact customer reply. */
export const commsAgentModeOptions = (provider: Provider): readonly CommsAgentMode[] =>
  provider === 'apple_business' ? ['read', 'on_request'] : provider === 'email' ? EMAIL_MODES : CommsAgentModeSchema.options

/** A legacy value is presented honestly without changing its stored row. */
export const presentedCommsAgentMode = (provider: Provider, mode: CommsAgentMode): CommsAgentMode =>
  provider === 'email' && mode === 'auto' ? 'draft' : mode

/** The `comms` keys for a role's name and its help, in the words this kind of channel uses. */
export const commsAgentModeKeys = (provider: Provider, mode: CommsAgentMode): { label: string; help: string } => {
  const presented = presentedCommsAgentMode(provider, mode)
  return provider === 'email'
    ? { label: `agents.emailModes.${presented}`, help: `agents.emailModeHelp.${presented}` }
    : { label: `agents.modes.${presented}`, help: `agents.modeHelp.${presented}` }
}

/** The roles a customer's message wakes, and so the ones the channel's instructions are for. */
export const isCommsAgentResponder = (mode: CommsAgentMode): boolean => mode === 'draft' || mode === 'auto'
