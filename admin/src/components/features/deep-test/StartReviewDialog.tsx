import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import type { ReviewLaunchConfig, ReviewPartKind } from '../../../lib/deep-test-model'
import {
  defaultTrackPickerValue,
  toReviewLaunchConfig,
  TrackPicker,
  type TrackPickerValue,
} from './TrackPicker'

export const StartReviewDialog = ({
  defaultDecepticonTarget,
  defaultTracks,
  onClose,
  onStart,
  open,
  projectName,
}: {
  defaultDecepticonTarget?: string | null
  defaultTracks?: readonly ReviewPartKind[]
  onClose: () => void
  onStart: (config: ReviewLaunchConfig) => Promise<void>
  open: boolean
  projectName: string
}) => {
  const { t } = useTranslation('deepTest')
  const [picker, setPicker] = useState<TrackPickerValue>(() =>
    defaultTrackPickerValue(defaultTracks, defaultDecepticonTarget),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setPicker(defaultTrackPickerValue(defaultTracks, defaultDecepticonTarget))
      setError(null)
    }
  }, [defaultDecepticonTarget, defaultTracks, open])

  const valid =
    picker.tracks.length > 0 &&
    (picker.scopeMode === 'full' || picker.changedSince.trim().length > 0)

  const submit = async () => {
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    try {
      await onStart(toReviewLaunchConfig(picker))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('review.startFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open={open} size="lg" title={t('review.launchTitle', { project: projectName })}>
      <form
        className="grid gap-5"
        data-testid="deep-test-start-review-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <TrackPicker disabled={busy} onChange={setPicker} value={picker} />
        <FormError>{error}</FormError>
        <FormActions wrap>
          <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button data-testid="deep-test-launch-review-submit" disabled={!valid} loading={busy} type="submit" variant="primary">
            {t('review.launchAction', { count: picker.tracks.length })}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  )
}
