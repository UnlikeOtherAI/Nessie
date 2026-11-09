import * as Sentry from '@sentry/node'

// The embedded worker reuses the API process's existing Sentry client.
if (process.env.NESSIE_SERVER_SENTRY_DSN && !Sentry.getClient()) {
  Sentry.init({
    dsn: process.env.NESSIE_SERVER_SENTRY_DSN,
    release: process.env.SENTRY_RELEASE ?? process.env.NESSIE_SOURCE_REVISION,
    initialScope: { tags: { component: 'worker' } },
    integrations: [
      Sentry.captureConsoleIntegration({ levels: ['error'] }),
      Sentry.pinoIntegration({ error: { levels: ['error', 'fatal'] }, log: { levels: ['warn', 'error', 'fatal'] } }),
    ],
  })
}
