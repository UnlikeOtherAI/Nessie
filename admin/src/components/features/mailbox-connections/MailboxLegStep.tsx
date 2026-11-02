import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormEvent } from 'react'

import type { MailboxLegDiagnosis } from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import type { MailboxLeg } from './mailbox-onboarding'
import { MailboxTechnicalDetails } from './MailboxTechnicalDetails'

type MailboxLegStepProps = {
  error: string | null
  host: string
  leg: MailboxLeg
  onAdvanced: () => void
  onBack: () => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  onHostChange: (value: string) => void
  onPortChange: (value: string) => void
  pending: boolean
  port: string
  /** The leg that resolved, so the screen can say what already works. */
  working: MailboxLegDiagnosis
  technicalDetails: string[]
}

/**
 * The third rung: the one server still missing.
 *
 * Reached only when the other leg resolved — the password is therefore known to
 * be right and the working endpoint is known, so there is exactly one thing
 * left to learn. Showing the whole advanced form here would ask somebody to
 * re-enter six settings we have already proven, and invite them to break the
 * half that works.
 *
 * The port is optional on purpose. Leaving it empty re-runs the sweep against
 * the host given here, which is usually all that was wrong; a port typed in is
 * used exactly as given. There is no security dropdown because each of these
 * ports has one secure transport, and choosing the other is never what somebody
 * meant.
 */
export const MailboxLegStep = ({
  error,
  host,
  leg,
  onAdvanced,
  onBack,
  onConnect,
  onHostChange,
  onPortChange,
  pending,
  port,
  technicalDetails,
  working,
}: MailboxLegStepProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [hostError, setHostError] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const error = host.trim() ? '' : commonT('required')
    setHostError(error)
    if (!error) onConnect(event)
  }
  const protocol = leg === 'imap' ? 'IMAP' : 'SMTP'
  const direction = t(leg === 'imap' ? 'setup.incoming' : 'setup.outgoing')
  const does = t(leg === 'imap' ? 'setup.receives' : 'setup.sends')
  const otherDirection = t(leg === 'imap' ? 'setup.outgoing' : 'setup.incoming').toLowerCase()
  return (
    <form className="grid gap-5" noValidate onSubmit={submit}>
      <div className="grid gap-1">
        <h3 className="text-lg font-semibold text-[color:var(--tx)]">
          {direction} {t('setup.mailServer').toLowerCase()}
        </h3>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('setup.legHelp', {
            action: does,
            direction: otherDirection,
            hostPart: working.host ? t('setup.legHostPart', { host: working.host }) : '',
            protocol,
          })}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <FormField className="sm:col-span-2" error={hostError} label={`${direction} ${t('setup.mailServer').toLowerCase()} (${protocol})`} required>
          <Input
            autoCapitalize="none"
            autoFocus
            onChange={(event) => { setHostError(''); onHostChange(event.target.value) }}
            placeholder={`${leg}.company.com`}
            required
            value={host}
          />
        </FormField>
        <label className="grid gap-1 text-sm">
          <span className="text-[color:var(--tx2)]">{t('setup.port')}</span>
          <input
            className="admin-input"
            inputMode="numeric"
            onChange={(event) => onPortChange(event.target.value)}
            placeholder={t('setup.automatic')}
            value={port}
          />
        </label>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {t('setup.leavePort', { protocol })}
      </p>

      {error ? (
        <div className="grid gap-1">
          <FormError>{error}</FormError>
          <MailboxTechnicalDetails lines={technicalDetails} />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-primary" disabled={pending} type="submit">
          {pending ? t('setup.connecting') : t('setup.connect')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onAdvanced} type="button">
          {t('setup.advanced')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
          {t('setup.back')}
        </button>
      </div>
    </form>
  )
}
