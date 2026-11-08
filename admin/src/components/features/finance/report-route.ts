import type { FinanceSession } from './finance-records'

/** A report's source selection belongs to its address, so a normal menu entry stays unfiltered. */
export const withReportRoute = (session: FinanceSession, sourceId?: string): FinanceSession =>
  session.records.reports.source?.id === sourceId ? session : { ...session, records: { ...session.records,
    reports: { ...session.records.reports, source: undefined } } }
export const reportNavigationPath = (path: string, session: FinanceSession): string => {
  const source = session.records.reports.source
  return source ? `${path}${path.includes('?') ? '&' : '?'}reportSource=${encodeURIComponent(source.id)}` : path
}
