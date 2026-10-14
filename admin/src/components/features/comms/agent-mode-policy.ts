import { CommsAgentModeSchema, type CommsAgentMode, type CommsEndpoint } from '@nessie/schemas'

type Provider = CommsEndpoint['provider']
const EMAIL_MODES = ['on_request', 'draft'] as const satisfies readonly CommsAgentMode[]

/** Email agents prepare work; every email still needs a person's Send. */
export const commsAgentModeOptions = (provider: Provider): readonly CommsAgentMode[] =>
  provider === 'email' ? EMAIL_MODES : CommsAgentModeSchema.options

/** A legacy value is presented honestly without changing its stored row. */
export const presentedCommsAgentMode = (provider: Provider, mode: CommsAgentMode): CommsAgentMode =>
  provider === 'email' && mode === 'auto' ? 'draft' : mode
