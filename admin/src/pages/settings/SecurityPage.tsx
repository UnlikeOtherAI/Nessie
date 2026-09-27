import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useChangePassword,
  useSessions,
} from '../../facades/auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FeedbackBanner, type SettingsFeedback } from './FeedbackBanner'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { KeyValueList } from '../../components/shared/KeyValueList'
import { Section } from '../../components/shared/PageBody'
import { ActiveSessionsTable } from '../../components/features/settings/ActiveSessionsTable'
import { ProgramsSignedInAsYou } from '../../components/features/paired-agents/ProgramsSignedInAsYou'
import { formErrorMessage } from '../../facades/forms/form-errors'
import i18n from '../../i18n/i18n'

const ChangePasswordForm = () => {
  const { t } = useTranslation('settings')
  const changePassword = useChangePassword()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFeedback(null)
    if (newPassword !== confirmPassword) {
      setFeedback({ kind: 'error', message: t('security.passwordMismatch') })
      return
    }
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword })
      setFeedback({ kind: 'success', message: t('security.passwordChanged') })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (error) {
      setFeedback({
        kind: 'error',
        message: formErrorMessage(error, t('security.passwordChangeFailed')),
      })
    }
  }

  return (
    <form className="grid max-w-sm gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
        {t('security.currentPassword')}
        <input
          autoComplete="current-password"
          className="admin-input"
          onChange={(event) => setCurrentPassword(event.target.value)}
          placeholder={t('security.currentPassword')}
          type="password"
          value={currentPassword}
        />
      </label>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
        {t('security.newPassword')}
        <input
          autoComplete="new-password"
          className="admin-input"
          onChange={(event) => setNewPassword(event.target.value)}
          placeholder={t('security.passwordMinimum')}
          type="password"
          value={newPassword}
        />
      </label>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
        {t('security.confirmNewPassword')}
        <input
          autoComplete="new-password"
          className="admin-input"
          onChange={(event) => setConfirmPassword(event.target.value)}
          placeholder={t('security.reenterNewPassword')}
          type="password"
          value={confirmPassword}
        />
      </label>
      <button
        className="admin-button admin-button-primary justify-self-start disabled:cursor-not-allowed disabled:opacity-60"
        disabled={
          changePassword.isPending ||
          currentPassword.length === 0 ||
          newPassword.length < 8
        }
        type="submit"
      >
        {changePassword.isPending ? t('common.saving') : t('security.changePassword')}
      </button>
      <FeedbackBanner feedback={feedback} />
    </form>
  )
}

/**
 * Everything that holds your login, on one page: the devices signed in as
 * you, the programs signed in as you, your password where Nessie keeps one,
 * and the session this device is using. Sessions and paired programs used to
 * be two pages in two places; they answer the same question.
 */
export const SecurityPage = () => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const { data: sessions = [], isLoading } = useSessions()

  if (!me) {
    return null
  }

  const isLocalAccount = me.auth.providerType === 'local-bootstrap'

  return (
    <SettingsPanel eyebrow={t('security.yourSettings')} title={t('security.title')}>
      <div className="grid w-full gap-8">
        <Section
          description={t('security.sessionsDescription')}
          title={t('security.activeSessions')}
        >
          <ActiveSessionsTable isLoading={isLoading} sessions={sessions} />
        </Section>

        <ProgramsSignedInAsYou />

        <Section
          description={isLocalAccount
            ? undefined
            : t('security.identityProviderPassword')}
          title={t('security.password')}
        >
          {isLocalAccount ? <ChangePasswordForm /> : null}
        </Section>

        <Section title={t('security.thisDevice')}>
          <KeyValueList
            items={[
              { label: t('profile.sessionId'), mono: true, value: me.session.sessionId },
              { label: t('profile.issued'), value: new Date(me.session.issuedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) },
              { label: t('profile.autoRedirect'), value: me.auth.autoRedirectToSso ? t('common.enabled') : t('common.disabled') },
            ]}
          />
        </Section>
      </div>
    </SettingsPanel>
  )
}
