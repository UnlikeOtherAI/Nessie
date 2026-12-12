import * as Sentry from '@sentry/node'

/**
 * The API's error-reporting client (docs/standards/error-reporting.md).
 *
 * Request bodies are never attached (`maxRequestBodySize: 'none'`). The SDK's
 * default attaches up to 10 kB of every request body to any event raised
 * while it is handled, and the API reports every 4xx and 5xx: a refused
 * sign-in would send its password, a failed `POST /api/v1/workflows/secrets` its value, and
 * a wrong `POST /api/v1/workflows/secrets/reveal-verification` the person's password. The
 * route, method and status are what a report needs.
 */
export const apiSentryOptions = (env: NodeJS.ProcessEnv = process.env): Sentry.NodeOptions => ({
  dsn: env.NESSIE_SERVER_SENTRY_DSN,
  release: env.SENTRY_RELEASE ?? env.NESSIE_SOURCE_REVISION,
  initialScope: { tags: { component: 'api' } },
  integrations: [
    Sentry.httpIntegration({ maxRequestBodySize: 'none' }),
    Sentry.captureConsoleIntegration({ levels: ['error'] }),
    Sentry.pinoIntegration({ error: { levels: ['error', 'fatal'] }, log: { levels: ['warn', 'error', 'fatal'] } }),
  ],
})
