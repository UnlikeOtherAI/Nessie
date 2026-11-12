import * as Sentry from '@sentry/node'
import { protectConsoleErrors, registerDiagnosticSecret, safeException, sanitizeDiagnostic } from './diagnostics.js'

for (const [key, value] of Object.entries(process.env)) {
  if (/DATABASE_URL|NESSIE_DB_URL|SECRET|PASSWORD|TOKEN|API_KEY/.test(key)) registerDiagnosticSecret(value)
}

if (process.env.NESSIE_CLI_SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.NESSIE_CLI_SENTRY_DSN,
    release: process.env.SENTRY_RELEASE,
    initialScope: { tags: { component: 'cli' } },
    tracesSampleRate: 0,
    beforeSend: event => sanitizeDiagnostic(event),
    beforeBreadcrumb: breadcrumb => sanitizeDiagnostic(breadcrumb),
    integrations: defaults => [
      ...defaults.filter(integration => integration.name !== 'ProcessSession'),
      Sentry.captureConsoleIntegration({ levels: ['error'] }),
    ],
  })
}

protectConsoleErrors()

export const reportError: typeof Sentry.captureException = (error, hint) =>
  Sentry.captureException(safeException(error), hint ? sanitizeDiagnostic(hint) : undefined)
export const flushErrors = (): Promise<boolean> => Sentry.flush(2000)
