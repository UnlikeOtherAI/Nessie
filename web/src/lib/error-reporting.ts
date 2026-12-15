import {
  installBrowserErrorReporting, type BrowserErrorKind, type BrowserErrorReporter,
} from '@nessie/error-reporting/browser'
import { matchRoutes } from 'react-router-dom'
import { pages } from '../pages/registry'

const faultRoutes = [{ path: '/' }, ...pages.map(({ path }) => ({ path })), { path: '*' }]

export const resolveWebRouteTemplate = (pathname: string): string | undefined => {
  const path = matchRoutes(faultRoutes, pathname)?.[0]?.route.path
  return path === '*' ? '/*' : path
}

export const webReportingOptions = (env: ImportMetaEnv) => ({
  dsn: env.VITE_WEB_SENTRY_DSN || env.VITE_SENTRY_DSN,
  release: env.VITE_SENTRY_RELEASE,
  environment: env.VITE_SENTRY_ENVIRONMENT || 'production',
  surface: 'public-web',
  ignoreBots: true,
  getRouteTemplate: () => typeof window === 'undefined' ? undefined : resolveWebRouteTemplate(window.location.pathname),
} as const)

let reporter: BrowserErrorReporter | undefined

type WebFaultCode = 'webgl_init' | 'webgl_context_lost' | 'webgl_render' | 'webgl_shader'
  | 'webgl_texture' | 'webgl_chunk_load'

export const installWebErrorReporting = (env: ImportMetaEnv = import.meta.env): void => {
  if (env?.PROD) reporter ??= installBrowserErrorReporting(webReportingOptions(env))
}

export const reportWebFault = (
  error: unknown, kind: BrowserErrorKind, faultCode?: WebFaultCode,
): void => {
  reporter?.(error, kind, { faultCode })
}
