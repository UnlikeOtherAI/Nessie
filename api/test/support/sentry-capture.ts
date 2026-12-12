import * as Sentry from '@sentry/node'

import { apiSentryOptions } from '../../src/lib/sentry-options.js'

/**
 * Starts the API's own Sentry client with a transport that keeps every
 * envelope it would have sent, so a test reads exactly what error reporting
 * would carry off the machine. `requestBodies` replaces the API's choice, for
 * the control test that shows the choice is what keeps bodies out.
 */
export const captureSentryEnvelopes = (requestBodies?: 'medium'): string[] => {
  const envelopes: string[] = []
  const options = apiSentryOptions({ NESSIE_SERVER_SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0' })
  const integrations = requestBodies
    ? [Sentry.httpIntegration({ maxRequestBodySize: requestBodies }),
        ...(options.integrations as { name: string }[]).filter((integration) => integration.name !== 'Http')]
    : options.integrations
  Sentry.init({
    ...options,
    integrations: integrations as Sentry.NodeOptions['integrations'],
    transport: (transportOptions) => Sentry.createTransport(transportOptions, async (request) => {
      envelopes.push(typeof request.body === 'string' ? request.body : Buffer.from(request.body).toString('utf8'))
      return { statusCode: 200 }
    }),
  })
  return envelopes
}
