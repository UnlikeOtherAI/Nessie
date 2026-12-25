/**
 * Admin's fault reports, sent to the app's own reporter instead of the web one. `AdminHost` connects it.
 * The names are those of admin/src/lib/error-reporting-client.ts.
 */
type Report = (error: unknown, kind: string) => void

let report: Report = () => undefined

export const connectFaults = (next: Report | null): void => { report = next ?? (() => undefined) }

export const reportAdminFault = (error: unknown, kind: string): void => report(error, kind)
export const reportError = reportAdminFault
export const reportPageNotFound = (): void => reportAdminFault(new Error('Page not found'), 'navigation')
export const setAdminFaultRoutes = (): void => undefined
export const installErrorReporting = (): typeof reportAdminFault => reportAdminFault
