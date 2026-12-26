import type { AuditVerification } from '../../../facades/audit/hooks'
import i18n from '../../../i18n/i18n'

/**
 * Verify integrity, answered in a sentence.
 *
 * The chain walk checks the entries written since the hash chain existed; the
 * ones before it carry no hash. "All N verified" is only true of the N, so the
 * older entries are counted and said, never folded into the claim — and a
 * break says what kind of change it found and how far the trail is intact.
 */

export type AuditVerificationSentence = {
  /** The entry the walk stopped at, when it found a break. */
  brokenEntryId?: string
  detail?: string
  text: string
  tone: 'danger' | 'info' | 'success'
}

const t = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`audit.verification.${key}`, { ns: 'operations', ...options })

const entries = (value: number): string => t('entries', {
  count: value,
  formattedCount: value.toLocaleString(i18n.resolvedLanguage ?? 'en-GB'),
})

const olderNote = (unchained: number): string | undefined =>
  unchained > 0
    ? t('olderNote', { count: unchained, entries: entries(unchained) })
    : undefined

export const auditVerificationSentence = (result: AuditVerification): AuditVerificationSentence => {
  const older = olderNote(result.unchainedCount)
  if (result.valid) {
    if (result.checkedCount === 0) {
      return result.unchainedCount > 0
        ? { text: t('noneCheckable', { entries: entries(result.unchainedCount) }), tone: 'info' }
        : { text: t('noneToVerify'), tone: 'info' }
    }
    return {
      ...(older ? { detail: older } : {}),
      text: t('verified', { count: result.checkedCount, entries: entries(result.checkedCount) }),
      tone: 'success',
    }
  }
  const found = result.firstBreak
  // An entry this team cannot open is never described as "this one".
  const reason = !found ? undefined
    : !found.id ? t('otherTeam')
      : t(`breaks.${found.reason}`, { defaultValue: '' }) || undefined
  const intact = result.checkedCount > 0
    ? t('intact', { count: result.checkedCount, entries: entries(result.checkedCount) })
    : t('noneIntact')
  return {
    ...(found?.id ? { brokenEntryId: found.id } : {}),
    detail: [intact, older].filter(Boolean).join(' '),
    text: reason ?? t('trailMismatch'),
    tone: 'danger',
  }
}
