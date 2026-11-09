import * as Sentry from '@sentry/node'

if (process.env.NESSIE_CLI_SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.NESSIE_CLI_SENTRY_DSN,
    release: process.env.SENTRY_RELEASE,
    initialScope: { tags: { component: 'cli' } },
    tracesSampleRate: 0,
    integrations: defaults => [
      ...defaults.filter(integration => integration.name !== 'ProcessSession'),
      Sentry.captureConsoleIntegration({ levels: ['error'] }),
    ],
  })
}

export const reportError = Sentry.captureException
export const flushErrors = (): Promise<boolean> => Sentry.flush(2000)
