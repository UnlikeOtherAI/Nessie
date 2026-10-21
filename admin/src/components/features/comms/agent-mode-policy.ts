import { CommsAgentModeSchema, EmailCommsAgentModeSchema, type CommsAgentMode, type CommsEndpoint } from '@nessie/schemas'

type Provider = CommsEndpoint['provider']
const EMAIL_MODES = EmailCommsAgentModeSchema.options

/** Ordinary email prepares drafts; Share answer authorizes only its exact customer reply. */
export const commsAgentModeOptions = (provider: Provider): readonly CommsAgentMode[] =>
  provider === 'email' ? EMAIL_MODES : CommsAgentModeSchema.options

/** A legacy value is presented honestly without changing its stored row. */
export const presentedCommsAgentMode = (provider: Provider, mode: CommsAgentMode): CommsAgentMode =>
  provider === 'email' && mode === 'auto' ? 'draft' : mode
