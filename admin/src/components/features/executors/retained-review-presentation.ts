import type { TFunction } from 'i18next'
import type { RetainedIssuerEnrollmentChallenge } from '@nessie/schemas'
import type { RetainedImportReview } from './RetainedImportReviewDialog'

export type RetainedRecipientDisplay = Pick<RetainedImportReview, 'computer' | 'recipient' | 'team'>

/** Labels are current UOA/computer presentation only. Exact immutable source
 * and recipient references remain reviewable, never derived from these labels.
 */
export const retainedReviewPresentation = (t: TFunction<'executors'>, display: RetainedRecipientDisplay,
  source: Pick<RetainedIssuerEnrollmentChallenge, 'environmentId' | 'physicalRootKey' | 'recipient'
    | 'admittedRootKey' | 'databaseIdentity' | 'environmentIdentity'>,
) => ({ ...display, source: t('retainedImport.sourceFallback'), details: [
  { label: t('retainedImport.environmentId'), value: source.environmentId },
  { label: t('retainedImport.sourceRoot'), value: source.physicalRootKey },
  { label: t('retainedImport.admittedRoot'), value: source.admittedRootKey },
  { label: t('retainedImport.databaseIdentity'), value: source.databaseIdentity },
  { label: t('retainedImport.environmentIdentity'), value: source.environmentIdentity },
  { label: t('retainedImport.recipientSubject'), value: source.recipient.subject },
  { label: t('retainedImport.teamId'), value: source.recipient.teamId },
] })
