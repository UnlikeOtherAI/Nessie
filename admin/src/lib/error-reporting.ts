import { ApiClientError } from '@nessie/client-core'
import {
  installBrowserErrorReporting, redactBrowserSentryEvent, safeBrowserAsset,
  safeBrowserError as sanitizeBrowserError, safeBrowserSentryEvent,
  type BrowserErrorKind, type BrowserErrorReporter, type BrowserReportMeta,
} from '@nessie/error-reporting/browser'
import { isExpectedNoiseError } from '@nessie/error-reporting'
import { isRouteErrorResponse, matchRoutes, type RouteObject } from 'react-router-dom'
import { desktopPlatform, desktopDistribution, isDesktopApp } from './desktop'
import { isReactNativeWebView, readNativeShellInfo } from './native-shell'

export {
  redactBrowserSentryEvent as redactSentryEvent,
  safeBrowserAsset as safeAsset,
  safeBrowserSentryEvent as safeSentryEvent,
}

export const safeBrowserError = (
  kind: BrowserErrorKind, error: unknown, origin: string, filename?: unknown, line?: unknown, column?: unknown,
) => ({
  ...sanitizeBrowserError(kind, error, origin, { filename, line, column }),
  errorCode: undefined,
})

export type ErrorReporter = (
  error: unknown, kind: BrowserErrorKind, filename?: unknown, line?: unknown, column?: unknown,
) => void

export const resolveAdminRouteTemplate = (routes: RouteObject[], pathname: string): string | undefined => {
  const matches = matchRoutes(routes, pathname)
  if (!matches) return undefined
  let template = ''
  for (const { route } of matches) {
    if (!route.path) continue
    if (route.path === '*') return '/*'
    template = route.path.startsWith('/') ? route.path : `${template.replace(/\/$/, '')}/${route.path}`
  }
  return template || undefined
}

let routes: RouteObject[] = []
export const setAdminFaultRoutes = (definitions: RouteObject[]): void => {
  routes = definitions
}

export const adminReportingOptions = (
  dsn: string | undefined,
  env: { VITE_SENTRY_RELEASE?: string; VITE_SENTRY_ENVIRONMENT?: string } = {
    VITE_SENTRY_RELEASE: import.meta.env?.VITE_SENTRY_RELEASE,
    VITE_SENTRY_ENVIRONMENT: import.meta.env?.VITE_SENTRY_ENVIRONMENT,
  },
) => {
  const desktop = isDesktopApp()
  const platform = isReactNativeWebView() ? readNativeShellInfo()?.platform : undefined
  const surface = desktop ? 'desktop-tauri' : platform === 'ios' ? 'mobile-ios'
    : platform === 'android' ? 'mobile-android' : 'web'
  return {
    dsn,
    release: env.VITE_SENTRY_RELEASE,
    environment: env.VITE_SENTRY_ENVIRONMENT || 'production',
    surface,
    os: desktop ? desktopPlatform() ?? undefined : undefined,
    distribution: desktop ? desktopDistribution() : undefined,
    getRouteTemplate: () => typeof window === 'undefined'
      ? undefined
      : resolveAdminRouteTemplate(routes, window.location.pathname),
  } as const
}

let reporter: BrowserErrorReporter | undefined
const reportedRenderErrors = new WeakSet<object>()

export const reportAdminFault = (
  error: unknown, kind: BrowserErrorKind, meta?: Omit<BrowserReportMeta, 'routeTemplate'>,
): void => {
  if (!reporter) return
  const renderFault = kind.startsWith('react') || kind === 'router'
  const reference = error !== null && typeof error === 'object' ? error : undefined
  if (renderFault && reference && reportedRenderErrors.has(reference)) return
  const responseStatus = error instanceof ApiClientError || isRouteErrorResponse(error) ? error.status : undefined
  const statusCode = meta?.statusCode ?? responseStatus
  if (isExpectedNoiseError(error, { filename: meta?.filename, statusCode })) return
  // Handled errors can carry provider codes containing customer data. Keep only
  // the shared reporter's allowlisted class and the metadata supplied by our call sites.
  const name = sanitizeBrowserError(kind, error, '').name
  const captured = reporter({ name }, kind, {
    filename: meta?.filename,
    line: meta?.line,
    column: meta?.column,
    faultCode: meta?.faultCode,
    level: meta?.level,
    statusCode,
  })
  if (captured && renderFault && reference) reportedRenderErrors.add(reference)
}

const reportLegacyFault: ErrorReporter = (error, kind, filename, line, column) => {
  reportAdminFault(error, kind, { filename, line, column })
}

/** Shared hosted-page reporter for browsers and native WebViews. */
export const installErrorReporting = (dsn: string | undefined): ErrorReporter => {
  if (dsn && import.meta.env?.PROD) reporter ??= installBrowserErrorReporting(adminReportingOptions(dsn))
  return reportLegacyFault
}
