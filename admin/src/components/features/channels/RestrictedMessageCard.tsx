import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'

/**
 * The acknowledgement card.
 *
 * A reply the agent built from sources this reader cannot reach shows a
 * placeholder rather than nothing — a silent gap reads as a bug, and leaves
 * people unable to tell whether the conversation jumped or the product broke.
 *
 * Someone who *can* reach those sources additionally gets the controls to lift
 * the restriction: share this one reply, or stand up a rule for this agent in
 * this channel. Only the server decides whether those controls do anything —
 * this component asks, it never authorizes.
 */

export type DisclosureDuration = '10m' | 'today' | '30d' | 'forever'



type Props = {
  /** The exact reply body the person is approving for the one-message share. */
  expectedContent: string
  messageId: string
  /**
   * `withheld` — the viewer cannot reach this reply's sources, so they see a
   * placeholder and nothing else. They can never be the one to share it: being
   * withheld *means* failing the basis, and failing the basis means you cannot
   * grant it. The two states are mutually exclusive by construction.
   *
   * `shareable` — the viewer reads the reply normally and is the person who can
   * lift the restriction for everyone else.
   */
  mode: 'withheld' | 'shareable'
  /** Whether a standing rule is offered at all — private material gets none. */
  allowStanding: boolean
  onShare: (input: {
    expectedContent: string
    kind: 'message' | 'scope'
    duration: DisclosureDuration
  }) => Promise<void>
}

export const RestrictedMessageCard = ({
  expectedContent,
  messageId,
  mode,
  allowStanding,
  onShare,
}: Props) => {
  const { t } = useTranslation('channels')
  const durationLabels: Record<DisclosureDuration, string> = {
    '10m': t('child.duration10m'), today: t('child.durationToday'),
    '30d': t('child.duration30d'), forever: t('child.durationForever'),
  }
  const [duration, setDuration] = useTranscriptRowState<DisclosureDuration>('disclosure:duration', '10m')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (kind: 'message' | 'scope'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await onShare({ duration, expectedContent, kind })
    } catch (shareError) {
      setError(formErrorMessage(shareError, t('child.shareError')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="rounded-md border border-dashed p-3 text-sm"
      style={{
        borderColor: 'var(--border-muted)',
        background: 'var(--surface-muted)',
        color: 'var(--text-muted)',
      }}
      data-testid={`restricted-message-${messageId}`}
    >
      <p className="m-0">
        {mode === 'withheld'
          ? t('child.restrictedWithheld')
          : t('child.restrictedShared')}
      </p>

      {mode === 'shareable' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="admin-button admin-button-secondary"
            disabled={busy}
            onClick={() => void run('message')}
            type="button"
          >
            {t('child.shareThisReply')}
          </button>

          {allowStanding ? (
            <>
              <select
                aria-label={t('child.durationAria')}
                className="admin-input"
                disabled={busy}
                onChange={(event) => setDuration(event.target.value as DisclosureDuration)}
                value={duration}
              >
                {(Object.keys(durationLabels) as DisclosureDuration[]).map((value) => (
                  <option key={value} value={value}>
                    {durationLabels[value]}
                  </option>
                ))}
              </select>
              <button
                className="admin-button admin-button-secondary"
                disabled={busy}
                onClick={() => void run('scope')}
                type="button"
              >
                {t('child.alwaysAllowHere')}
              </button>
            </>
          ) : (
            <span className="text-xs">
              {t('child.privateOnly')}
            </span>
          )}
        </div>
      ) : (
        <p className="m-0 mt-2 text-xs">
          {t('child.askAccess')}
        </p>
      )}

      {error ? (
        <p className="m-0 mt-2 text-xs" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
