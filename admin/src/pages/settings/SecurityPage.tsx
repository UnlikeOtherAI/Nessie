import { useClientPagination } from '../../facades/pagination/useClientPagination'
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useChangePassword,
  useIsOrganizationAdmin,
  useSessions,
} from '../../facades/auth/hooks'
import { useOrganizationAdministration } from '../../facades/organization/hooks'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Button } from '../../components/primitives/Button'
import { Skeleton } from '../../components/primitives/Skeleton'
import { TabBar } from '../../components/primitives/TabBar'
import { FormDialog } from '../../components/shared/FormDialog'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { useTabParam } from '../../navigation/useTabParam'
import { useLocation } from 'react-router-dom'
import { stripIntentParams, useConsumedIntent } from '../../navigation/intent'
import { Section } from '../../components/shared/PageBody'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { ActiveSessionsTable } from '../../components/features/settings/ActiveSessionsTable'
import { AUDIT_FILTER_PARAMS, AUDIT_PAGE_PARAMS } from '../../components/features/audit/audit-filters'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'

const SecretsPanel = lazyDoorway(() => import('./SecretsPanel').then((m) => m.SecretsPanel))
const OrganizationSsoPage = lazyDoorway(() =>
  import('../admin/OrganizationSsoPage').then((m) => m.OrganizationSsoPage))
const AuditLogPage = lazyDoorway(() => import('../AuditLogPage').then((m) => m.AuditLogPage))
const OrganizationProgramsSection = lazyDoorway(() =>
  import('../../components/features/paired-agents/OrganizationProgramsSection')
    .then((m) => m.OrganizationProgramsSection))
const ProgramsSignedInAsYou = lazyDoorway(() =>
  import('../../components/features/paired-agents/ProgramsSignedInAsYou')
    .then((m) => m.ProgramsSignedInAsYou))
const SessionDocumentPublicLinkSettings = lazyDoorway(() =>
  import('../../components/features/knowledge/DocumentPublicLinkSettings')
    .then((m) => m.SessionDocumentPublicLinkSettings))

const securityTabFallback = <Skeleton className="p-6" variant="detail" />

export function usePasswordChange(onClose: () => void) {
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
  const [error, setError] = useState<string | null>(null)

  const save = async (currentPassword: string, newPassword: string, confirmPassword: string) => {
    setError(null)
    const errors: typeof fieldErrors = {}
    if (!currentPassword) errors.currentPassword = t('security.passwordRequired')
    if (newPassword.length < 8) errors.newPassword = t('security.passwordMinimum')
    if (!confirmPassword) errors.confirmPassword = tCommon('required')
    else if (newPassword !== confirmPassword) errors.confirmPassword = t('security.passwordMismatch')
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword })
      onClose()
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setFieldErrors({})
    } catch (cause) {
      setError(formErrorMessage(cause, t('security.passwordChangeFailed')))
    }
  }

  return { t, changePassword, currentPassword, setCurrentPassword, newPassword, setNewPassword,
    confirmPassword, setConfirmPassword, fieldErrors, setFieldErrors, error, save }
}

const ChangePasswordForm = ({ onClose }: { onClose: () => void }) => {
  const { t, changePassword, currentPassword, setCurrentPassword, newPassword, setNewPassword,
    confirmPassword, setConfirmPassword, fieldErrors, setFieldErrors, error, save } = usePasswordChange(onClose)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    return save(currentPassword, newPassword, confirmPassword)
  }

  return (
    <FormDialog
      cancelLabel={t('common.cancel')}
      error={error}
      largeClose={false}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open
      pending={changePassword.isPending}
      pendingLabel={t('common.saving')}
      submitLabel={t('security.changePassword')}
      title={t('security.changePassword')}
    >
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
    </FormDialog>
  )
}

type SelectTab = (next: 'programs') => void

/**
 * A program's own link into Programs: `?code=` (a device code the agent
 * printed) or `?authorize=` (a sign-in ChatGPT or Claude sent here). Either
 * opens Programs once the intent has left the address, and its value is offered
 * to the section once, so a re-render never reopens a dialog already closed.
 */
const useProgramsArrival = (name: 'authorize' | 'code', tab: string, selectTab: SelectTab) => {
  const location = useLocation()
  const linked = useConsumedIntent(name)
  const stripPending = stripIntentParams(location.search, [name]) !== location.search
  const arrival = useRef(0)
  const [offeredSerial, setOfferedSerial] = useState(0)
  useEffect(() => {
    if (!linked.value || linked.serial === arrival.current) return
    // The intent's replacing strip settles before the tab writes its own URL state.
    if (stripPending) return
    arrival.current = linked.serial
    if (tab !== 'programs') selectTab('programs')
  }, [linked.serial, linked.value, selectTab, stripPending, tab])
  return {
    hasLink: stripPending || linked.serial > 0,
    linked: stripPending || offeredSerial === linked.serial ? { serial: linked.serial, value: null } : linked,
    onOffered: setOfferedSerial,
  }
}

const PERSONAL_TABS = ['keys', 'programs', 'devices'] as const
type SecurityTab = (typeof PERSONAL_TABS)[number] | 'sso' | 'audit' | 'document-sharing'

// The audit log's filters and its page belong to that tab's list, and Keys'
// status strip to Keys: coming back to either starts it afresh.
const TAB_OWNED_PARAMS = [...AUDIT_FILTER_PARAMS, ...AUDIT_PAGE_PARAMS, 'status'] as const

/**
 * Security, one page for everybody: the keys that reach you, the programs and
 * devices signed in as you, and your password where Nessie keeps one. The
 * people who administer the organisation get more on the same page, with no
 * switch to another version of it: every program signed in as anybody and
 * whether pairing is allowed, under their own on Nessie MCP; single sign-on;
 * and the audit trail.
 *
 * `organisation` is the Admin mount (`/admin/security`), which carries those
 * parts. The avatar menu's Your settings (`/settings/security`) is a person's
 * own and shows only theirs.
 */
export function useSecurityPage(organisation: boolean) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('settingsConnections')
  const { t: shellT } = useTranslation('shell')
  const { t: documentsT } = useTranslation('knowledgeContent')
  const { me } = useAuthSession()
  const query = useSessions()
  const { data: sessions = [], isLoading } = query
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const administers = useOrganizationAdministration() === 'allowed'
  // Single sign-on is the owner's or admin's; the programs list and the audit
  // trail also open to the sign-in provider's administration standing.
  const showSso = organisation && isOrganizationAdmin
  const showOrganisation = organisation && (isOrganizationAdmin || administers)
  const tabs: readonly SecurityTab[] = [
    ...PERSONAL_TABS, ...(showSso ? ['sso' as const] : []), ...(showOrganisation ? ['audit' as const] : []),
    ...(organisation && administers ? ['document-sharing' as const] : []),
  ]

  const [tab, selectTab] = useTabParam('tab', tabs, 'keys', { clears: TAB_OWNED_PARAMS })
  const pairing = useProgramsArrival('code', tab, selectTab)
  const authorizing = useProgramsArrival('authorize', tab, selectTab)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const pagination = useClientPagination(sessions, 'security-sessions')
  const isLocalAccount = me?.auth.providerType === 'local-bootstrap'
  const labels: Record<SecurityTab, string> = {
    audit: shellT('adminNav.items.auditLog'),
    devices: t('security.activeSessions'),
    'document-sharing': documentsT('publicLinks.documentSharing'),
    keys: t('secrets.title'),
    programs: t('security.nessieMcp'),
    sso: t('sso.title'),
  }
  return { me, query, t, tc, administers, isOrganizationAdmin, tab, tabs, labels, selectTab, pairing, authorizing,
    passwordOpen, setPasswordOpen, pagination, isLocalAccount, isLoading }
}

export const SecurityPage = ({ organisation = false }: { organisation?: boolean }) => {
  const { me, t, tc, administers, tab, tabs, labels, selectTab, pairing, authorizing, passwordOpen, setPasswordOpen,
    pagination, isLocalAccount, isLoading } = useSecurityPage(organisation)
  if (!me) return null
  const host = { title: t('security.title'), tabs: <TabBar
    ariaLabel={t('security.sections')} items={tabs.map((value) => ({ label: labels[value], value }))}
    onChange={selectTab} value={tab} /> }
  if (tab === 'keys') return <Suspense fallback={securityTabFallback}><SecretsPanel host={host} /></Suspense>
  if (tab === 'sso') return <Suspense fallback={securityTabFallback}><OrganizationSsoPage host={host} /></Suspense>
  if (tab === 'audit') return <Suspense fallback={securityTabFallback}><AuditLogPage host={host} /></Suspense>
  if (tab === 'document-sharing') return <SettingsPanel host={host} title={labels[tab]}>
    <Suspense fallback={securityTabFallback}><SessionDocumentPublicLinkSettings /></Suspense>
  </SettingsPanel>
  return <>
    {tab === 'programs' ? <Suspense fallback={securityTabFallback}>
      <ProgramsSignedInAsYou authorize={authorizing.linked} hasAuthorizationLink={authorizing.hasLink} host={host}
        linked={pairing.linked} onAuthorizeOffered={authorizing.onOffered}
        onLinkedOffered={pairing.onOffered}
        // Inside Admin a credential opens beside the page it came from, not in Your settings.
        {...(organisation ? { detailPath: adminProgramPath } : {})}
        organisation={organisation && administers ? (
          <Suspense fallback={null}><OrganizationProgramsSection /></Suspense>
        ) : undefined} />
    </Suspense> : (
      <SettingsPanel host={host} title={t('security.title')} footer={(
        <PaginationFooter canNext={pagination.canNext} canPrevious={pagination.canPrevious}
          label={t('security.sessionRange', { start: pagination.rangeStart, end: pagination.rangeEnd, count: pagination.total })}
          onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize}
          page={pagination.page} pageCount={pagination.pageCount} pageSize={pagination.pageSize} />
      )}>
        {isLocalAccount ? (
          <div className="mb-8">
            <SettingsGroup title={t('security.password')}>
              <SettingsRow layout="compact-action" title={tc('profileProvider.localAccount')}>
                <Button compact onClick={() => setPasswordOpen(true)}>
                  {t('security.changePassword')}
                </Button>
              </SettingsRow>
            </SettingsGroup>
          </div>
        ) : <p className="mb-6 text-sm text-[color:var(--tx2)]">{t('security.identityProviderPassword')}</p>}
        <Section description={t('security.sessionsDescription')} title={t('security.activeSessions')}>
          <ActiveSessionsTable isLoading={isLoading} sessions={pagination.pageRows} />
        </Section>
      </SettingsPanel>
    )}
    {passwordOpen ? <ChangePasswordForm onClose={() => setPasswordOpen(false)} /> : null}
  </>
}

export const adminProgramPath = (credentialId: string): string => `/admin/personal/security/programs/${credentialId}`

/** Admin › Security: everybody's own, and the organisation's for the people who administer it. */
export const AdminSecurityPage = () => <SecurityPage organisation />
