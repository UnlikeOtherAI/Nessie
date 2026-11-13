import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useChangePassword,
  useSessions,
} from '../../facades/auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SecretsPanel } from './SecretsPanel'
import { FeedbackBanner, type SettingsFeedback } from './FeedbackBanner'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { TabBar } from '../../components/primitives/TabBar'
import { Dialog } from '../../components/shared/Dialog'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { useTabParam } from '../../navigation/useTabParam'
import { useLocation } from 'react-router-dom'
import { stripIntentParams, useConsumedIntent } from '../../navigation/intent'
import { Section } from '../../components/shared/PageBody'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { ActiveSessionsTable } from '../../components/features/settings/ActiveSessionsTable'
import { ProgramsSignedInAsYou } from '../../components/features/paired-agents/ProgramsSignedInAsYou'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'

const ChangePasswordForm = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('settings')
  const { t: tCommon } = useTranslation('common')
  const changePassword = useChangePassword()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    confirmPassword?: string
    currentPassword?: string
    newPassword?: string
  }>({})
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFeedback(null)
    const errors: typeof fieldErrors = {}
    if (!currentPassword) errors.currentPassword = t('security.passwordRequired')
    if (newPassword.length < 8) errors.newPassword = t('security.passwordMinimum')
    if (!confirmPassword) errors.confirmPassword = tCommon('required')
    else if (newPassword !== confirmPassword) {
      errors.confirmPassword = t('security.passwordMismatch')
    }
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      return
    }
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword })
      onClose()
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setFieldErrors({})
    } catch (error) {
      setFeedback({
        kind: 'error',
        message: formErrorMessage(error, t('security.passwordChangeFailed')),
      })
    }
  }

  return (
    <Dialog dismissDisabled={changePassword.isPending} onClose={onClose} open title={t('security.changePassword')}>
      <form className="grid gap-3" noValidate onSubmit={submit}>
        <FormField error={fieldErrors.currentPassword} label={t('security.currentPassword')} required>
          <Input
            autoComplete="current-password"
            onChange={(event) => {
              setCurrentPassword(event.target.value)
              setFieldErrors((current) => ({ ...current, currentPassword: undefined }))
            }}
            placeholder={t('security.currentPassword')}
            type="password"
            value={currentPassword}
          />
        </FormField>
        <FormField error={fieldErrors.newPassword} label={t('security.newPassword')} required>
          <Input
            autoComplete="new-password"
            onChange={(event) => {
              setNewPassword(event.target.value)
              setFieldErrors((current) => ({ ...current, newPassword: undefined, confirmPassword: undefined }))
            }}
            placeholder={t('security.passwordMinimum')}
            type="password"
            value={newPassword}
          />
        </FormField>
        <FormField error={fieldErrors.confirmPassword} label={t('security.confirmNewPassword')} required>
          <Input
            autoComplete="new-password"
            onChange={(event) => {
              setConfirmPassword(event.target.value)
              setFieldErrors((current) => ({ ...current, confirmPassword: undefined }))
            }}
            placeholder={t('security.reenterNewPassword')}
            type="password"
            value={confirmPassword}
          />
        </FormField>
        <button
          className="admin-button admin-button-primary justify-self-start disabled:cursor-not-allowed disabled:opacity-60"
          disabled={changePassword.isPending}
          type="submit"
        >
          {changePassword.isPending ? t('common.saving') : t('security.changePassword')}
        </button>
        <FeedbackBanner feedback={feedback} />
      </form>
    </Dialog>
  )
}

type SelectTab = (next: 'devices' | 'programs') => void

/**
 * A program's own link into Programs: `?code=` (a device code the agent
 * printed) or `?authorize=` (a sign-in ChatGPT or Claude sent here). Either
 * opens Programs once the intent has left the address, and its value is offered
 * to the section once, so a re-render never reopens a dialog already closed.
 */
const useProgramsArrival = (name: 'authorize' | 'code', tab: string, selectTab: SelectTab) => {
  const location = useLocation()
  const linked = useConsumedIntent(name)
  const arrival = useRef(0)
  const [offeredSerial, setOfferedSerial] = useState(0)
  useEffect(() => {
    if (!linked.value || linked.serial === arrival.current) return
    // The intent's replacing strip settles before the tab writes its own URL state.
    if (stripIntentParams(location.search, [name]) !== location.search) return
    arrival.current = linked.serial
    if (tab !== 'programs') selectTab('programs')
  }, [linked.serial, linked.value, location.search, name, selectTab, tab])
  return {
    linked: offeredSerial === linked.serial ? { serial: linked.serial, value: null } : linked,
    onOffered: setOfferedSerial,
  }
}

/**
 * Everything that holds your login, on one page: the devices signed in as
 * you, the programs signed in as you, your password where Nessie keeps one,
 * and the session this device is using. Sessions and paired programs used to
 * be two pages in two places; they answer the same question.
 */
export const SecurityPage = () => {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const { data: sessions = [], isLoading } = useSessions()

  const [tab, selectTab] = useTabParam('tab', ['keys', 'programs', 'devices'] as const, 'keys', { clears: ['status'] })
  const pairing = useProgramsArrival('code', tab, selectTab)
  const authorizing = useProgramsArrival('authorize', tab, selectTab)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = usePageSizePreference('security-sessions')
  const pageCount = Math.max(1, Math.ceil(sessions.length / pageSize))
  const currentPage = Math.min(page, pageCount - 1)
  if (!me) return null
  const isLocalAccount = me.auth.providerType === 'local-bootstrap'
  const host = { title: t('security.title'), tabs: <TabBar
    ariaLabel={t('security.sections')} items={[{ value: 'keys' as const, label: t('secrets.title') },
      { value: 'programs' as const, label: t('security.nessieMcp') },
      { value: 'devices' as const, label: t('security.activeSessions') }]} onChange={selectTab} value={tab} /> }
  if (tab === 'keys') return <SecretsPanel host={host} scope="personal" />
  return <>
    {tab === 'programs' ? <ProgramsSignedInAsYou authorize={authorizing.linked} host={host}
      linked={pairing.linked} onAuthorizeOffered={authorizing.onOffered}
      onLinkedOffered={pairing.onOffered} /> : (
      <SettingsPanel host={host} title={t('security.title')} footer={(
        <PaginationFooter canNext={currentPage + 1 < pageCount} canPrevious={currentPage > 0}
          label={t('security.sessionRange', { start: sessions.length ? currentPage * pageSize + 1 : 0,
            end: Math.min((currentPage + 1) * pageSize, sessions.length), count: sessions.length })}
          onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(0) }}
          page={currentPage} pageCount={pageCount} pageSize={pageSize} />
      )}>
        {isLocalAccount ? (
          <div className="mb-8">
            <SettingsGroup title={t('security.password')}>
              <SettingsRow layout="compact-action" title={tc('profileProvider.localAccount')}>
                <button className="admin-button admin-button-secondary admin-button-compact"
                  onClick={() => setPasswordOpen(true)} type="button">
                  {t('security.changePassword')}
                </button>
              </SettingsRow>
            </SettingsGroup>
          </div>
        ) : <p className="mb-6 text-sm text-[color:var(--tx2)]">{t('security.identityProviderPassword')}</p>}
        <Section description={t('security.sessionsDescription')} title={t('security.activeSessions')}>
          <ActiveSessionsTable isLoading={isLoading}
            sessions={sessions.slice(currentPage * pageSize, (currentPage + 1) * pageSize)} />
        </Section>
      </SettingsPanel>
    )}
    {passwordOpen ? <ChangePasswordForm onClose={() => setPasswordOpen(false)} /> : null}
  </>
}
