import type { DeepWaterBriefSettings } from '@nessie/schemas'

/** Report detail is one control over two negotiated settings, independent of acquisition depth. */
export const REPORT_DETAIL_OPTIONS = ['brief', 'standard', 'detailed', 'exhaustive', 'dissertation'] as const
export type ReportDetail = (typeof REPORT_DETAIL_OPTIONS)[number]
export const REPORT_DETAIL_KEYS = ['chapterDepth', 'reportLength'] as const

export const reportDetail = (settings: DeepWaterBriefSettings): ReportDetail =>
  settings.reportLength === 'dissertation' ? 'dissertation' : settings.chapterDepth

export const reportDetailSettings = (value: ReportDetail | null) => ({
  chapterDepth: value === 'dissertation' ? 'exhaustive' as const : value,
  reportLength: value === null ? null : value === 'dissertation' ? 'dissertation' as const : 'standard' as const,
})
