import type { AppCurationRecord, CatalogClassification } from '@nessie/schemas'
import { appText } from '../../../i18n/apps'

export const APP_CLASSIFICATIONS: CatalogClassification[] = [
  'nessie_made', 'nessie_approved', 'checked', 'public_unverified',
]

export const appClassificationLabel = (value: CatalogClassification): string => appText(`curation.classification.${value}`)

export const appCheckStatus = (record: Pick<AppCurationRecord, 'review' | 'reviewCurrent'>): string => {
  const review = record.review
  if (!review) return appText('curation.check.notChecked')
  if (review.state === 'pending' || review.state === 'checking') return appText('curation.check.checking')
  if (review.state === 'clean') return appText(record.reviewCurrent ? 'curation.check.checked' : 'curation.check.changed')
  if (review.state === 'blocked') return appText('curation.check.needsChanges')
  if (review.state === 'oversized') return appText('curation.check.tooLarge')
  if (review.state === 'uncertain') return appText('curation.check.uncertain')
  return appText('curation.check.unavailable')
}
