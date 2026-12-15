import { extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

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

const entrypoint = new URL(`./index${extname(fileURLToPath(import.meta.url))}`, import.meta.url)
export const isApiEntrypoint = !!process.argv[1] && pathToFileURL(process.argv[1]).href === entrypoint.href

if (isApiEntrypoint) {
  installProcessFatalHandlers({ component: 'api', surface: 'api' })
}
