import {
  createMetaGraphClient,
  readMetaAppConfig,
  type MetaAppConfig,
  type MetaGraphClient,
} from '@nessie/comms-meta'

/** The deployment's Meta app and the one Graph client built for it. */
export type CommsMetaRuntime = { config: MetaAppConfig; client: MetaGraphClient }

/**
 * Read the Meta configuration once, where the routes are registered. Some but
 * not all of the required variables is logged by name — never by value — and
 * leaves the feature off, exactly as none of them does.
 */
export const resolveCommsMetaRuntime = (
  env: Record<string, string | undefined>,
  log: { warn: (message: string) => void },
): CommsMetaRuntime | null => {
  const state = readMetaAppConfig(env)
  if (state.status === 'partial') {
    log.warn(`Facebook and Instagram channels are off: ${state.missing.join(', ')} missing or invalid`)
  }
  return state.status === 'configured'
    ? { config: state.config, client: createMetaGraphClient({ config: state.config }) }
    : null
}
