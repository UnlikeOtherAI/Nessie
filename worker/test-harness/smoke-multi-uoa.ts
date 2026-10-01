import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createPipelineSession } from './pipeline-session.js'

/** The parent authenticates through the same original confidential exchange as an API login. */
export const createSmokeUoaFixture = async (config: {
  authSecret: string; repoRoot: string; encryption: { activeVersion: string; keys: Record<string, string> }
}) => {
  const original = await createPipelineSession(config)
  const preloadUrl = pathToFileURL(resolve(config.repoRoot, 'worker/test-harness/uoa-issuer-transport.mjs')).href
  const environment = {
    ...original.env,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${preloadUrl}`.trim(),
    NESSIE_AUTH_PROVIDERS: JSON.stringify([original.provider]),
    DEEPSIGNAL_API_KEY_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    SMOKE_UOA_BASE_URL: original.settings.authBaseUrl,
  }
  return { ...original, environment, identity: original.session.claims.uoaIdentity! }
}
