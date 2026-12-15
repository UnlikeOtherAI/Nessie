import * as Sentry from '@sentry/node'

import { apiSentryOptions } from './lib/sentry-options.js'

// The embedded worker reuses the API process's existing Sentry client.
if (process.env.NESSIE_SERVER_SENTRY_DSN && !Sentry.getClient()) {
  Sentry.init(apiSentryOptions())
}
