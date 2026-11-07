import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { Notice } from '../../primitives/Notice'

type TeamDangerProps = {
  teamId: string
  teamName: string
  onArchive: (requestId: string) => Promise<void>
}

/** A team switch retires every open confirmation, error and pending request. */
export const TeamDangerSection = (props: TeamDangerProps) => <TeamDangerAction key={props.teamId} {...props} />

/** Both confirmations belong to this exact team; only the second submits. */
const TeamDangerAction = ({ teamName, onArchive }: TeamDangerProps) => {
  const { t } = useTranslation('settings')
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [finalReady, setFinalReady] = useState(false)
  const submitting = useRef(false)
  const requestId = useRef<string | null>(null)
  // A double-click on the first Yes must not also press the second Yes.
  useEffect(() => {
    if (step !== 2) return
    const timer = window.setTimeout(() => setFinalReady(true), 500)
    return () => window.clearTimeout(timer)
  }, [step])
  const confirm = async () => {
    if (!finalReady || submitting.current) return
    submitting.current = true
    setPending(true)
    setFailed(false)
    try {
      requestId.current ??= crypto.randomUUID()
      await onArchive(requestId.current)
    } catch {
      setFailed(true)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return <>
    <SettingsGroup title={t('danger.deleteTeam')} description={t('danger.description', { team: teamName })}>
      <p className="px-4 py-3 text-sm text-[color:var(--tx2)]">{t('danger.sharedScope')}</p>
      <SettingsRow title={teamName} description={t('danger.retention')}>
        <button className="admin-button admin-button-danger" data-testid="team-danger-delete" type="button"
          onClick={() => { setFailed(false); setStep(1) }}>
          {t('danger.deleteTeam')}
        </button>
      </SettingsRow>
    </SettingsGroup>
    <ConfirmDialog key={step} open={step > 0} title={t(step === 1 ? 'danger.firstTitle' : 'danger.finalTitle')}
      body={<div className="space-y-4">
        <p>{t(step === 1 ? 'danger.firstBody' : 'danger.finalBody', { team: teamName })}</p>
        {step === 2 ? <p>{t('danger.sharedScope')}</p> : null}
        {failed ? <Notice tone="danger" role="alert">{t('danger.failed', { team: teamName })}</Notice> : null}
      </div>}
      cancelLabel={t('danger.keepTeam')}
      confirmLabel={t(pending ? 'danger.stopping' : failed ? 'danger.retry'
        : step === 1 ? 'danger.firstConfirm' : 'danger.finalConfirm')}
      destructive pending={pending} confirmDisabled={step === 2 && !finalReady} stackActionsOnPhone
      onCancel={() => { setFailed(false); setStep(0) }}
      onConfirm={() => {
        if (step === 1) { setFinalReady(false); setStep(2) }
        else void confirm()
      }} />
  </>
}
