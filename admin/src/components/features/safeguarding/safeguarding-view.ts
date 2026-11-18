import type { SafeguardingCaseSummary } from '@nessie/schemas'

/** Super users › Safeguarding and one case on it (docs/standards/safeguarding-review.md). */
export const SAFEGUARDING_PATH = '/admin/advanced/safeguarding'
export const safeguardingCasePath = (caseId: string): string => `${SAFEGUARDING_PATH}/${encodeURIComponent(caseId)}`

type Translate = (key: string, options?: Record<string, string | number>) => string

/** "Team · age band", or whichever of them is known. */
export const caseTitle = (item: Pick<SafeguardingCaseSummary, 'teamName' | 'ageBand'>, t: Translate): string => [
  item.teamName ?? t('case.teamUnknown'),
  item.ageBand ? t(`ageBand.${item.ageBand}`) : t('ageBand.unknown'),
].join(' · ')

export const caseDate = (iso: string, language: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
