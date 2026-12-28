import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import type { InferenceId, InferenceOption, ReviewLaunchConfig, ReviewProject } from '../../../lib/deep-test-model'
import { InferenceChoice } from './InferenceChoice'
import { useRepositoryForm } from './repository-form'
import { RepositoryFormFields, RepositorySummary } from './RepositoryFields'
import { defaultTrackPickerValue, ScopePicker, toReviewLaunchConfig, TrackPicker, trackPickerReady } from './TrackPicker'

/**
 * Starting a review. A project's first one also asks where the code is, and every later one shows that
 * repository with a way to change it. Which tracks run is a choice only in a security project: an ordinary
 * one has its architecture reviewed and nothing else.
 */
export const StartReviewDialog = ({ inference, onClose, onKeepPrivate, onStart, project }: {
  inference: readonly InferenceOption[]
  onClose: () => void
  /** Goes to where a project only a few people can open is started. */
  onKeepPrivate: () => void
  onStart: (config: ReviewLaunchConfig) => Promise<void>
  project: ReviewProject
}) => {
  const { t } = useTranslation('deepTest')
  const [picker, setPicker] = useState(() => defaultTrackPickerValue(project.defaultTracks, project.decepticonTarget))
  const [runsOn, setRunsOn] = useState<InferenceId>(() => inference.find(({ available }) => available)?.id ?? 'external')
  const [choosing, setChoosing] = useState(project.repository === null)
  const repository = useRepositoryForm(project)
  const [busy, setBusy] = useState(false)
  const formId = useId()
  const [error, setError] = useState<string | null>(null)

  const ready = trackPickerReady(picker) && (!choosing || repository.ready)
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const { tracks, ...launch } = toReviewLaunchConfig(picker)
      await onStart({
        ...launch,
        inference: runsOn,
        ...(project.security ? { tracks } : {}),
        ...(choosing ? { repository: repository.input } : {}),
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.startFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open size="lg"
      footer={(
        <FormActions className="border-t border-[color:var(--sep)] py-3" wrap>
          <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button data-testid="deep-test-launch-review-submit" disabled={!ready} form={formId} loading={busy} type="submit"
            variant="primary">
            {project.security ? t('review.launchAction', { count: picker.tracks.length }) : t('review.start')}
          </Button>
        </FormActions>
      )}
      title={t(project.security ? 'review.launchTitle' : 'architecture.launchTitle', { project: project.name })}>
      <form className="grid gap-5" data-testid="deep-test-start-review-dialog" id={formId} onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
        <section className="grid gap-2">
          <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('repository.title')}</h3>
          {choosing || !project.repository ? <RepositoryFormFields disabled={busy} form={repository} />
            : <RepositorySummary {...project.repository} onChange={busy ? undefined : () => setChoosing(true)} />}
        </section>
        {project.security ? <TrackPicker disabled={busy} onChange={setPicker} value={picker} />
          // The first review reads everything: there is no earlier one that changes could be counted from.
          : project.review ? <ScopePicker disabled={busy} onChange={setPicker} value={picker} /> : null}
        <InferenceChoice disabled={busy} onChange={setRunsOn} options={inference} value={runsOn} />
        <div className="grid justify-items-start gap-1 text-xs text-[color:var(--tx3)]">
          {project.security ? null : (
            <p>
              {t('architecture.seen')}{' '}
              <button className="text-[color:var(--lnk)] hover:underline" disabled={busy} onClick={onKeepPrivate}
                type="button">{t('architecture.private')}</button>
            </p>
          )}
          <p>{t('review.takes')}</p>
        </div>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
