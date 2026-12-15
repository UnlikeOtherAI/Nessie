import {
  initNodeErrorReporting,
  installProcessFatalHandlers,
  resolveNodeSentryDsn,
} from '@nessie/error-reporting/node'

initNodeErrorReporting({
  dsn: resolveNodeSentryDsn(process.env, 'NESSIE_API_SENTRY_DSN'),
  component: 'api',
  surface: 'api',
  release: process.env['SENTRY_RELEASE'],
  environment: process.env['SENTRY_ENVIRONMENT'] ?? process.env['NODE_ENV'],
})

export const installApiFatalHandlers = (): void => {
  installProcessFatalHandlers({ component: 'api', surface: 'api' })
}
