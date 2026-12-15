import type { BrowserErrorKind, BrowserReportMeta } from '@nessie/error-reporting/browser'
import type { RouteObject } from 'react-router-dom'
import { isSharedDocumentLocation } from './shared-document-location'

type ReportMeta = Omit<BrowserReportMeta, 'routeTemplate'>
type Report = { error: unknown; kind: BrowserErrorKind; meta?: ReportMeta }

const MAX_BUFFERED_REPORTS = 20

let active = false
let loaded: typeof import('./error-reporting') | null = null
let routes: RouteObject[] = []
const pending: Report[] = []

export const reportAdminFault = (error: unknown, kind: BrowserErrorKind, meta?: ReportMeta): void => {
  if (!active || isSharedDocumentLocation(window.location.pathname)) return
  if (loaded) loaded.reportAdminFault(error, kind, meta)
  else if (pending.length < MAX_BUFFERED_REPORTS) pending.push({ error, kind, meta })
}

export const reportError = reportAdminFault
export const reportPageNotFound = (): void => {
  reportAdminFault(new Error('Page not found'), 'navigation', { faultCode: 'page_not_found' })
}

export const setAdminFaultRoutes = (definitions: RouteObject[]): void => {
  routes = definitions
  loaded?.setAdminFaultRoutes(definitions)
}

/** Keep Sentry out of the entry bundle, buffering startup reports until it loads. */
export const installErrorReporting = (dsn: string | undefined): typeof reportAdminFault => {
  if (active || !dsn || !import.meta.env.PROD || isSharedDocumentLocation(window.location.pathname)) {
    return reportAdminFault
  }
  active = true
  const captureError = (event: ErrorEvent) => reportAdminFault(event.error ?? event.message, 'javascript')
  const captureRejection = (event: PromiseRejectionEvent) => reportAdminFault(event.reason, 'promise')
  window.addEventListener('error', captureError)
  window.addEventListener('unhandledrejection', captureRejection)
  void import('./error-reporting').then((module) => {
    module.setAdminFaultRoutes(routes)
    module.installErrorReporting(dsn)
    loaded = module
    for (const report of pending.splice(0)) module.reportAdminFault(report.error, report.kind, report.meta)
  }).catch(() => {
    active = false
    pending.length = 0
  }).finally(() => {
    window.removeEventListener('error', captureError)
    window.removeEventListener('unhandledrejection', captureRejection)
  })
  return reportAdminFault
}
