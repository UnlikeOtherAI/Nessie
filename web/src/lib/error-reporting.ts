import {
  installBrowserErrorReporting, safeBrowserError, type BrowserErrorKind, type BrowserErrorReporter,
} from '@nessie/error-reporting/browser'
import { isExpectedNoiseError } from '@nessie/error-reporting'

export const webReportingOptions = (env: ImportMetaEnv) => ({
  dsn: env.VITE_WEB_SENTRY_DSN || env.VITE_SENTRY_DSN,
  release: env.VITE_SENTRY_RELEASE,
  environment: env.VITE_SENTRY_ENVIRONMENT || 'production',
  surface: 'public-web',
  ignoreBots: true,
} as const)

let reporter: BrowserErrorReporter | undefined
const reportedRenderErrors = new WeakSet<object>()

export const installWebErrorReporting = (env: ImportMetaEnv = import.meta.env): void => {
  if (env?.PROD) reporter ??= installBrowserErrorReporting(webReportingOptions(env))
}

export const reportWebFault = (
  error: unknown, kind: BrowserErrorKind, faultCode?: 'webgl_init' | 'webgl_context_lost' | 'webgl_render',
): void => {
  if (!reporter) return
  const renderFault = kind.startsWith('react')
  const reference = error !== null && typeof error === 'object' ? error : undefined
  if (renderFault && reference && reportedRenderErrors.has(reference)) return
  if (isExpectedNoiseError(error)) return
  const name = safeBrowserError(kind, error, '').name
  const captured = reporter({ name }, kind, { faultCode })
  if (captured && renderFault && reference) reportedRenderErrors.add(reference)
}
