import {
  initNodeErrorReporting,
  installProcessFatalHandlers,
  resolveNodeSentryDsn,
} from '@nessie/error-reporting/node'

initNodeErrorReporting({
  dsn: resolveNodeSentryDsn(process.env, 'NESSIE_GATEWAY_SENTRY_DSN'),
  component: 'gateway',
  surface: 'gateway',
})

installProcessFatalHandlers({ component: 'gateway', surface: 'gateway' })
