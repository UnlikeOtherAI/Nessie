import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsCapabilityId } from '@nessie/schemas'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCapabilityApproved, useUpdateCommsCapabilities } from '../../../facades/connections/hooks'
import { useRevokeSendGrant, type SendGrant } from '../../../facades/gmail/hooks'
import type { CommsCapabilityState, CommsConnectionSummary } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useAddSendGrant } from '../../../pages/settings/connections/AddSendAuthorization'
import { grantAllIds, RISK_LABEL_KEY } from '../../../pages/settings/connections/ConnectionPermissions'
import { NOTE_REST_MS, useSendBoundary } from '../../../pages/settings/connections/SendAuthorizationSection'
import { BOUNDARY_PRESETS } from '../../../pages/settings/connections/SendBoundaryEditor'
import { agentSelectionLabel } from '../../shared/AgentVisibilityPill'
import { AdminContent } from './AdminContent'

type Frame = AdminScreen & AdminPublisher
type Connection = Frame & { connection: CommsConnectionSummary }

export function Permissions({ connection, capabilities, ...frame }: Connection & {
  capabilities: readonly CommsCapabilityState[]
}) {
  const { t } = useTranslation('settingsConnections')
  const { provider, id: connectionId } = connection
  const update = useUpdateCommsCapabilities()
  const start = useAuthorizeCommsConnection()
  const approval = useCapabilityApproved(provider)
  const [failed, fail] = useState(false)
  const request = async (selection: CommsCapabilityId[]) => {
    const ids = selection.filter(approval.isApproved)
    if (!approval.ready || !ids.length) return
    fail(false)
    try { await start.authorize({ provider, connectionId, capabilities: ids }) } catch { fail(true) }
  }
  const microsoft = provider === 'microsoft'
  const all = grantAllIds(provider).filter(approval.isApproved)
  const blocked = capabilities.filter(row => row.blocked).map(row => row.id)
  const items: AdminItem[] = [...frame.items, { id: 'intro', kind: 'notice', label: t('permissions.description') },
    { id: 'all', kind: 'button', primary: true, run: () => void request(all),
      disabled: start.isPending || !approval.ready || !all.length,
      label: start.isPending ? t('google.opening') : t(microsoft ? 'microsoftPage.grantAll' : 'googlePage.grantAll') }]
  if (blocked.length) items.push({ id: 'blocks', kind: 'notice',
    label: t(microsoft ? 'microsoftPage.localBlocks' : 'googlePage.localBlocks') })
  if (failed || update.isError) items.push({ id: 'failure', kind: 'notice', tone: 'danger',
    label: t('permissions.requestError') })
  for (const capability of capabilities) {
    const { id, granted, declined } = capability
    const approved = approval.isApproved(id)
    const meta = [t(RISK_LABEL_KEY[capability.risk]), granted && !capability.blocked && t('permissions.granted'),
      capability.blocked && t('permissions.blockedHere'),
      declined && t(microsoft ? 'microsoftPage.declined' : 'permissions.declined'),
      !approved && t('permissions.notAvailable')].filter(Boolean).join(' · ')
    const detail = [t(`${provider}Capability.${id}.description`), !approved && t('permissions.notEnabled'),
      capability.adminConsent && !granted && t('microsoftPage.adminApproval')].filter(Boolean).join('\n')
    items.push({ id, kind: 'row', label: t(`${provider}Capability.${id}.label`), meta, detail })
    if (!approved) continue
    const disabledCapabilities = capability.blocked ? blocked.filter(key => key !== id) : [...blocked, id]
    if (granted) items.push({ id: 'block-' + id, kind: 'button', disabled: update.isPending,
      label: t(capability.blocked ? 'permissions.unblock' : 'permissions.block'),
      run: () => update.mutate({ id: connectionId, disabledCapabilities }) })
    else items.push({ id: 'request-' + id, kind: 'button', disabled: start.isPending || !approval.ready,
      label: t(declined ? 'permissions.askAgain' : 'permissions.grant'), run: () => void request([id]) })
  }
  return <AdminContent {...frame} items={items} />
}

type GrantsProps = Connection & { grants: readonly SendGrant[]; canAdd: boolean }

export function CalendarGrants({ grants, canAdd, connection, ...frame }: GrantsProps) {
  const { t, i18n } = useTranslation('settingsConnections')
  const [editing, edit] = useState<string>()
  const revoke = useRevokeSendGrant()
  const rows = grants.filter(row => row.connectionId === connection.id)
  const grant = rows.find(row => row.id === editing)
  const items: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('sendAuthorization.description') }]
  if (!rows.length) items.push({ id: 'empty', kind: 'empty', label: t('sendAuthorization.empty') })
  if (revoke.isError) items.push({ id: 'error', kind: 'notice', label: t('sendAuthorization.revokeError'), tone: 'danger' })
  for (const row of rows) {
    const judged = row.mode === 'judged'
    const expiry = row.expiresAt === null ? t('sendAuthorization.untilRevoked') : t('sendAuthorization.untilDate',
      { date: new Date(row.expiresAt).toLocaleString(i18n.resolvedLanguage) })
    const counts = !row.decidedCount && !row.askedCount ? t('sendAuthorization.noDecisions') : [
      t('sendAuthorization.sentCount', { count: row.decidedCount }),
      t('sendAuthorization.askedCount', { count: row.askedCount }),
    ].join(' · ')
    items.push({ id: row.id, kind: 'row', label: row.agentName, meta: row.accountEmail ?? undefined,
      detail: [t(judged ? 'sendAuthorization.judged' : 'sendAuthorization.onRequest'), expiry, judged && counts,
        judged && row.boundary].filter(Boolean).join('\n'), run: judged ? () => edit(row.id) : undefined },
    { id: 'revoke-' + row.id, kind: 'button', label: t('sendAuthorization.revoke'), danger: true, disabled: revoke.isPending,
      run: () => revoke.mutate(row.id) })
  }
  if (grant?.mode === 'judged') return <EditBoundary {...frame} key={grant.id} grant={grant} close={() => edit(undefined)} />
  if (canAdd) return <AddGrant {...frame} items={items} connection={connection} grants={grants} />
  return <AdminContent {...frame} items={items} />
}

function AddGrant({ connection, grants, ...frame }: Connection & { grants: readonly SendGrant[] }) {
  const { t } = useTranslation('settingsConnections')
  const model = useAddSendGrant(connection, grants)
  const { open, grant, choices, setOpen, agentId, setAgentId,
    mode, setMode, boundary, setBoundary, save, error } = model
  if (!open) return <AdminContent {...frame} items={[...frame.items, { id: 'add', kind: 'button',
    label: t('send.add'), disabled: !choices.length, run: () => setOpen(true) }]} />
  const items: AdminItem[] = [
    { id: 'agent', kind: 'select', label: t('send.agent'), selected: agentId,
      choices: [{ id: '', label: t('send.chooseAgent'), run: () => setAgentId('') },
        ...choices.map(row => ({ id: row.id, label: agentSelectionLabel(row.name, row.visibility),
          run: () => setAgentId(row.id) }))] },
    { id: 'mode', kind: 'chips', label: t('send.allowedWith', { account: connection.externalUserId }), selected: mode,
      choices: (['judged', 'always'] as const).map(id => ({ id, label: t(`send.${id}`), run: () => setMode(id) })) },
    { id: 'intro', kind: 'notice', label: t(mode === 'judged' ? 'send.judgedDescription' : 'send.alwaysDescription') },
  ]
  if (error) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
  const canSave = !!choices.find(row => row.id === agentId) && !grant.isPending
  const actions: AdminItem[] = [
    { id: 'scope', kind: 'notice', label: t('send.scopeNotice') },
    { id: 'save', kind: 'button', label: t('send.save'), primary: true,
      disabled: !canSave || (mode === 'judged' && !boundary.trim()), run: save },
    { id: 'cancel', kind: 'button', label: t('send.cancel'), disabled: grant.isPending, run: () => setOpen(false) },
  ]
  if (mode === 'judged') return <Boundary {...frame} items={items} value={boundary} change={setBoundary} actions={actions} />
  return <AdminContent {...frame} items={[...items, ...actions]} />
}

function EditBoundary({ grant, close, ...frame }: Frame & { grant: SendGrant; close: () => void }) {
  const { t } = useTranslation('settingsConnections')
  const { t: common } = useTranslation('common')
  const { boundary, setBoundary, autosave } = useSendBoundary(grant)
  const items: AdminItem[] = [{ id: 'agent', kind: 'row', label: grant.agentName }]
  if (autosave.state === 'failed' && boundary.trim()) items.push({ id: 'failure', kind: 'notice',
    label: t('sendAuthorization.saveError'), tone: 'danger' },
  { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
  return <Boundary {...frame} items={items} value={boundary}
    change={value => { setBoundary(value); autosave.saveAfterRest({ boundary: value }, NOTE_REST_MS) }}
    actions={[{ id: 'close', kind: 'button', label: common('close'),
      disabled: autosave.state === 'saving' || !boundary.trim(), run: () => { autosave.flush(); close() } }]} />
}

function Boundary({ value, change, actions, ...frame }: Frame & {
  value: string; change: (next: string) => void; actions: AdminItem[]
}) {
  const { t } = useTranslation('settingsConnections')
  const [revision, reset] = useState(0)
  const id = 'boundary-' + revision
  return <AdminContent {...frame} items={[...frame.items,
    ...BOUNDARY_PRESETS.map(preset => ({ id: preset.labelKey, kind: 'button' as const,
      label: t(`boundary.${preset.labelKey}`),
      run: () => { reset(revision + 1); change(t(`boundary.${preset.textKey}`)) } })),
    { id, kind: 'area', form: 'boundary', value, label: t('boundary.ariaLabel'), detail: t('boundary.help'),
      error: value && !value.trim() ? t('boundary.emptyError') : undefined, placeholder: t('boundary.placeholder'),
      run: values => change(values[id]!) }, ...actions]} />
}
