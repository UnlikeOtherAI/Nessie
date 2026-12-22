import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { privateAgentHomeChannelId } from '../../../components/features/agents/PrivateAgentHomeLink'
import { useAgentBrowserGrant } from '../../../components/features/browser-cloud/AgentBrowserGrantSwitch'
import { useAgentBrowser, useResetAgentBrowser } from '../../../facades/browser-cloud/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'

export function AgentBrowser(props: AgentView) {
  const { agent, frame, builtIn } = props
  const { t, isOrganizationAdmin, entry, enabled, change, setGrant, error } = useAgentBrowserGrant(agent)
  const items: AdminItem[] = [{ id: 'grant', kind: 'switchRow', checked: enabled, label: t('grant.label'),
    detail: t(isOrganizationAdmin ? 'grant.description' : 'grant.descriptionReader'),
    run: isOrganizationAdmin && entry && !setGrant.isPending ? () => change(!enabled) : undefined }]
  if (error) items.push({ id: 'grant-error', kind: 'notice', tone: 'danger', label: error })
  if (enabled && !builtIn) return <Session {...props} frame={{ ...frame, items }} />
  return <AdminContent {...frame} items={items} />
}

function Session({ agent, frame }: AgentView) {
  const { t, i18n } = useTranslation('browserCloud')
  const { t: agents } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const { state } = useAdminList()
  const browser = useAgentBrowser(agent.id)
  const reset = useResetAgentBrowser(agent.id)
  const [confirm, ask] = useState(false)
  const pending = state(browser, t('agent.loadFailed'))
  const items = [...frame.items]
  const row = browser.data?.browser
  const team = row ? row.kind === 'team' : agent.visibility !== 'private' && !agent.systemManaged
  const date = (value: string) => new Date(value).toLocaleString(i18n.language)
  if (pending) items.push(...pending)
  else if (!row) {
    items.push({ id: 'empty', kind: 'notice', label: t(team ? 'agent.emptyTeam' : 'agent.emptyPersonal') })
    const home = privateAgentHomeChannelId(agent)
    if (home) items.push({ id: 'import', kind: 'row', label: agents('privateHome.open'), detail: t('agent.importLink'),
      run: () => void open('/channels/' + home) })
  } else {
    const account = row.connectionScope === 'platform' ? t('agent.platformAccount')
      : row.connectionScope === 'organization' ? t('agent.companyAccount') : t('agent.personalAccount')
    items.push({ id: 'browser', kind: 'row', label: t(team ? 'agent.teamBrowser' : 'agent.personalBrowser'),
      detail: [account, row.lastUsedAt ? t('agent.lastUsed', { date: date(row.lastUsedAt) }) : t('agent.neverUsed')].join('\n'),
      meta: row.inUse ? t('agent.openNow') : undefined })
    if (row.loginStatus === 'legacy_team_human') items.push({ id: 'legacy', kind: 'notice', tone: 'danger',
      label: t('agent.privateLegacyTitle') + '\n' + t('agent.privateLegacyBody') })
    else if (!row.logins.length) items.push({ id: 'signed-out', kind: 'notice', label: t(team ? 'agent.signedOutTeam' : 'agent.signedOut') })
    else {
      items.push({ id: 'logins', kind: 'row', label: t('agent.signedInTo') })
      for (const login of row.logins) items.push({ id: 'login-' + login.id, kind: 'row', label: login.serviceHint,
        detail: (login.signedInByName ?? t('agent.someone')) + ' · ' + date(login.createdAt) })
    }
    const label = t('agent.signOutReset')
    const disabled = reset.isPending || row.inUse
    if (reset.isError) items.push({ id: 'reset-error', kind: 'notice', tone: 'danger', label: t('agent.resetError') })
    items.push({ id: 'reset', kind: 'row', label, danger: true,
      detail: t(row.inUse ? 'agent.closeBeforeReset' : 'agent.resetDescription'),
      run: disabled ? undefined : () => { reset.reset(); ask(true) } })
    if (confirm) {
      const close = () => { if (!reset.isPending) ask(false) }
      return <AdminContent {...frame} items={items} sheet={{ title: t(team ? 'agent.resetTitleTeam' : 'agent.resetTitle'), close,
        items: [{ id: 'warning', kind: 'notice', tone: 'warning', label: t(team ? 'agent.resetWarningTeam' : 'agent.resetWarning') },
          { id: 'confirm', kind: 'button', danger: true, primary: true, label, disabled,
            run: () => reset.mutate(undefined, { onSettled: () => ask(false) }) },
          { id: 'cancel', kind: 'button', label: common('cancel'), disabled: reset.isPending, run: close }] }} />
    }
  }
  return <AdminContent {...frame} items={items} />
}
