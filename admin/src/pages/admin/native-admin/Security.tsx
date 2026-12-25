import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useRevokeSession } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useOpenOrganizationSso, useOrganizationSso } from '../../../facades/organization/sso'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { describeSessionDevice } from '../../../lib/session-device'
import { usePasswordChange, useSecurityPage } from '../../settings/SecurityPage'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { SecurityAudit } from './SecurityAudit'
import { SecurityKeys } from './SecurityKeys'
import { SecurityPrograms } from './SecurityPrograms'
import { SecuritySharing } from './SecuritySharing'

export default function Security({ publish }: AdminPublisher) {
  // Your settings holds a person's own access. The organisation's is Admin's alone.
  const organisation = !useLocation().pathname.startsWith('/settings/')
  const model = useSecurityPage(organisation)
  const { t, tabs, tab, labels, selectTab, me } = model
  const { t: common } = useTranslation('common')
  const title = t('security.title')
  if (!me) return <AdminContent publish={publish} title={title} items={[{ id: 'loading', kind: 'loading' }]} />
  const frame: AccountFrame = { title, publish, items: [
    { id: 'tabs', kind: 'tabs', label: t('security.sections'), selected: tab,
      choices: tabs.map(id => ({ id, label: labels[id], run: () => selectTab(id) })) },
  ] }
  const key = me.user.id + ':' + me.context.teamId
  if (tab === 'devices') return <Devices key={key} frame={frame} model={model} />
  if (tab === 'keys') return <SecurityKeys key={key} frame={frame} />
  if (tab === 'programs') return <SecurityPrograms key={key} frame={frame} model={model}
    organisation={organisation} />
  if (tab === 'sso' && model.isOrganizationAdmin) return <SingleSignOn key={key} frame={frame} />
  if (tab === 'audit' && model.isOrganizationAdmin) return <SecurityAudit key={key} frame={frame} />
  if (tab === 'document-sharing' && model.administers) return <SecuritySharing key={key} frame={frame} />
  return <AdminContent {...frame} items={[...frame.items,
    { id: 'access', kind: 'empty', label: common('adminAccessRequired') }]} />
}

function SingleSignOn({ frame }: { frame: AccountFrame }) {
  const { t } = useTranslation('settings')
  const { state } = useAdminList()
  const organization = useCurrentOrganization().data?.name
  const status = useOrganizationSso()
  const open = useOpenOrganizationSso()
  const items = [...frame.items]
  if (organization) items.push({ id: 'organization', kind: 'row', label: t('sso.organization', { name: organization }) })
  const pending = state(status, t('sso.unavailable'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (status.data?.mode === 'local') items.push({ id: 'local', kind: 'notice', label: t('sso.local') })
  else if (status.data) {
    items.push({ id: 'title', kind: 'row', label: t('sso.connectionTitle'), detail: t('sso.uoaHome') })
    if (status.data.canManage) items.push({ id: 'manage', kind: 'button', primary: true, disabled: open.isPending,
      label: t(open.isPending ? 'sso.opening' : 'sso.manage'), run: () => open.mutate() })
    else items.push({ id: 'owner', kind: 'notice', label: t('sso.ownerManages') })
    if (open.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t(open.error instanceof ApiClientError
      && open.error.code === 'SSO_MANAGEMENT_REAUTH_REQUIRED' ? 'sso.reauthRequired' : 'sso.openFailed') })
    if (!status.data.connections.length) items.push({ id: 'empty', kind: 'empty', label: t('sso.empty') })
    for (const connection of status.data.connections) items.push({ id: 'sso-' + connection.id, kind: 'row',
      label: connection.displayName, detail: t('sso.states.' + connection.status) })
    items.push({ id: 'required', kind: 'row', label: t('sso.requiredTitle'),
      detail: t('sso.enforcement.' + status.data.enforcement) })
  }
  return <AdminContent {...frame} items={items} />
}

function Devices({ frame, model }: { frame: AccountFrame; model: ReturnType<typeof useSecurityPage> }) {
  const { t, tc, query, isLocalAccount, passwordOpen, setPasswordOpen, pagination: pages } = model
  const { i18n } = useTranslation()
  const { state, footer } = useAdminList()
  const [selected, select] = useState<string>()
  const revoke = useRevokeSession()
  const items = [...frame.items]
  if (isLocalAccount) items.push({ id: 'account', kind: 'row', label: tc('profileProvider.localAccount') },
    { id: 'password', kind: 'button', label: t('security.changePassword'), run: () => setPasswordOpen(true) })
  else items.push({ id: 'provider', kind: 'notice', label: t('security.identityProviderPassword') })
  items.push({ id: 'sessions', kind: 'row', label: t('security.activeSessions'), detail: t('security.sessionsDescription') })
  const pending = state(query)
  if (pending) items.push(...pending)
  else {
    if (!pages.total) items.push({ id: 'empty', kind: 'empty', label: t('security.noSessions') })
    for (const session of pages.pageRows) {
      const device = describeSessionDevice(session)
      const when = new Date(session.lastUsedAt).toLocaleString(i18n.language)
      items.push({ id: 'session-' + session.sessionId, kind: 'row', label: device.name, detail: device.detail,
        meta: [session.current && t('security.thisDevice'), t('security.lastActive') + ' ' + when].filter(Boolean).join(' · '),
        choices: session.current ? undefined : [{ id: 'sign-out', label: t('profile.signOut'), danger: true,
          run: () => { revoke.reset(); select(session.sessionId) } }] })
    }
    items.push(...footer({ ...pages, label: t('security.sessionRange', {
      start: pages.rangeStart, end: pages.rangeEnd, count: pages.total,
    }), onPageChange: pages.setPage, onPageSizeChange: pages.setPageSize }, true))
  }
  if (isLocalAccount && passwordOpen) {
    return <Password frame={{ ...frame, items }} exit={() => setPasswordOpen(false)} />
  }
  const chosen = pages.pageRows.find(row => !row.current && row.sessionId === selected)
  if (pending || !chosen) return <AdminContent {...frame} items={items} />
  const close = () => { if (!revoke.isPending) select(undefined) }
  const actions: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
    label: t('security.revokeSessionBody', { name: describeSessionDevice(chosen).name }) }]
  if (revoke.isError) actions.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(revoke.error, t('security.revokeFailed')) })
  actions.push({ id: 'sign-out', kind: 'button', danger: true, label: t('profile.signOut'), disabled: revoke.isPending,
    run: () => revoke.mutate(chosen.sessionId, { onSuccess: () => select(undefined) }) },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: revoke.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title: t('security.signOutDeviceTitle'), items: actions, close }} />
}

function Password({ frame, exit }: { frame: AccountFrame; exit: () => void }) {
  const { t, fieldErrors, error, changePassword, save } = usePasswordChange(exit)
  const form = 'password'
  const busy = changePassword.isPending
  const close = () => { if (!busy) exit() }
  const items: AdminItem[] = [
    { id: 'current', kind: 'secret', form, label: t('security.currentPassword'), required: true,
      error: fieldErrors.currentPassword },
    { id: 'new', kind: 'secret', form, label: t('security.newPassword'), required: true,
      detail: t('security.passwordMinimum'), error: fieldErrors.newPassword },
    { id: 'confirm', kind: 'secret', form, label: t('security.confirmNewPassword'), required: true,
      error: fieldErrors.confirmPassword },
  ]
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  items.push({ id: 'save', kind: 'submit', form, primary: true, disabled: busy,
    label: t(busy ? 'common.saving' : 'security.changePassword'),
    run: values => void save(values.current ?? '', values.new ?? '', values.confirm ?? '') },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} sheet={{ title: t('security.changePassword'), close, items }} />
}
