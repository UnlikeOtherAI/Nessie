import { installErrorReporting } from './error-reporting'

installErrorReporting(import.meta.env.VITE_SENTRY_DSN)
