import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  useCreateSiteAgentInstallation, useDeleteSiteAgentInstallation, useSiteAgentInstallation,
  useUpdateSiteAgentInstallation, type SiteAgentInstallation,
} from '../../../facades/site-agents/hooks'
import { siteAgentSnippet } from '../../../lib/site-agent-snippet'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { validateSiteAgent, type SiteAgentFieldErrors } from '../../../components/features/site-agents/validation'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher, AdminSheet, FormValues } from '../../../lib/native-admin-presentation'
import { useHostIdentity } from './useHostIdentity'

const home = '/admin/site-agents'

export default function SiteAgentEditor({ publish }: AdminPublisher) {
  const { t } = useTranslation('siteAgents')
  const admin = useIsOrganizationAdmin()
  const open = useOpenRoute()
  const remove = useDeleteSiteAgentInstallation()
  const team = useAuthSession().me?.context.teamId
  const segment = useLocation().pathname.slice(home.length + 1)
  const id = segment === 'new' ? undefined : segment
  const query = useSiteAgentInstallation(team, id, admin && !!team)
  const { state } = useAdminList()
  const title = t(id ? 'detailTitle' : 'newTitle')
  if (!admin || !team) return <AdminContent publish={publish} title={title} items={[{
    id: 'denied', kind: 'empty', label: t(admin ? 'chooseTeamTitle' : 'adminOnlyTitle'),
    detail: t(admin ? 'chooseTeam' : 'adminOnly'),
  }]} />
  if (!id) return <NewInstallation publish={publish} />
  if (!query.data || query.data.teamId !== team || query.data.id !== id) {
    return <AdminContent publish={publish} title={title}
      items={state(query, t('loadError')) ?? [{ id: 'missing', kind: 'empty', label: t('loadError') }]} />
  }
  return <Installation key={id} publish={publish} row={query.data} remove={remove}
    onDelete={() => { remove.mutate(id, { onSuccess: () => void open(home, { replace: true }) }) }} />
}

function useSetup(row?: SiteAgentInstallation) {
  const { t } = useTranslation('siteAgents')
  const open = useOpenRoute()
  const [id] = useState(() => row?.id ?? crypto.randomUUID())
  const [errors, setErrors] = useState<SiteAgentFieldErrors>({})
  const create = useCreateSiteAgentInstallation()
  const update = useUpdateSiteAgentInstallation()
  const action = row ? update : create
  const busy = action.isPending
  const submit = (values: FormValues) => {
    const input = {
      name: values.name ?? '', frontendOrigin: values.frontendOrigin ?? '',
      instructions: values.instructions ?? '', conversationEnabled: values.conversationEnabled === 'true',
    }
    const next = validateSiteAgent(input, t('requiredField'), t('invalidSite'))
    setErrors(next)
    action.reset()
    if (Object.keys(next).length) return
    if (row) update.mutate({ id, input })
    else create.mutate({ id, ...input }, {
      onSuccess: saved => { void open(home + '/' + encodeURIComponent(saved.id), { replace: true }) },
    })
  }
  const form = 'setup'
  const items: AdminItem[] = [
    { kind: 'field', id: 'name', form, label: t('name'), required: true, value: row?.name ?? '',
      limit: 80, error: errors.name, disabled: busy },
    { kind: 'field', id: 'frontendOrigin', form, label: t('site'), detail: t('siteHelp'), required: true,
      value: row?.frontendOrigin ?? '', placeholder: 'https://example.com', limit: 255,
      error: errors.frontendOrigin, disabled: busy },
    { kind: 'toggle', id: 'conversationEnabled', form, label: t('conversationEnabled'),
      detail: t('conversationHelp'), value: String(row?.conversationEnabled ?? false), disabled: busy },
    { kind: 'area', id: 'instructions', form, label: t('instructions'), detail: t('instructionsHelp'),
      value: row?.instructions ?? '', limit: 20_000, disabled: busy },
  ]
  if (action.isError) items.push({ kind: 'notice', id: 'save-error', tone: 'danger',
    label: action.error instanceof Error ? action.error.message : t('saveError') })
  if (update.isSuccess) items.push({ kind: 'notice', id: 'saved', tone: 'success', label: t('saved') })
  items.push({ kind: 'submit', id: 'save', form, label: t(busy ? 'saving' : row ? 'save' : 'saveSetup'),
    run: submit, primary: true, disabled: busy })
  return { items, busy }
}

function NewInstallation({ publish }: AdminPublisher) {
  const { t } = useTranslation('siteAgents')
  const open = useOpenRoute()
  const setup = useSetup()
  return <AdminContent publish={publish} title={t('newTitle')} items={[
    { kind: 'row', id: 'intro', label: t('createIntro') },
    ...setup.items,
    { kind: 'button', id: 'cancel', label: t('cancel'), disabled: setup.busy, run: () => void open(home) },
  ]} />
}

function Installation({ publish, row, remove, onDelete }: AdminPublisher & {
  row: SiteAgentInstallation; remove: ReturnType<typeof useDeleteSiteAgentInstallation>; onDelete: () => void
}) {
  const { t } = useTranslation('siteAgents')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [confirm, setConfirm] = useState(false)
  const setup = useSetup(row)
  const host = useHostIdentity(row.id)
  const close = () => { if (!remove.isPending) { setConfirm(false); remove.reset() } }
  const items: AdminItem[] = [{ kind: 'row', id: 'intro', label: t('draftExplanation') }]
  if (row.conversationEnabled) items.push({ kind: 'row', id: 'agent', label: t('openAgent'),
    run: () => void open('/admin/agents/' + encodeURIComponent(row.agentId)) })
  if (row.scriptUrl) items.push(
    { kind: 'row', id: 'install', label: t('installTitle'), detail: t('installHelp', { origin: row.frontendOrigin }) },
    { kind: 'code', id: 'script', label: t('installCode'), value: siteAgentSnippet(row.scriptUrl, row.publicId),
      copy: common('copy'), copied: common('copied') },
    { kind: 'notice', id: 'billing', label: t('installBilling') },
  )
  items.push({ kind: 'row', id: 'setup', label: t('setupTitle') }, ...setup.items,
    { kind: 'button', id: 'delete', danger: true, label: t('delete'), disabled: setup.busy || host.busy,
      run: () => setConfirm(true) }, ...host.items)
  const sheet: AdminSheet | undefined = confirm ? {
    title: t('deleteTitle', { name: row.name }), close,
    items: [
      { kind: 'notice', id: 'warning', label: t('deleteBody'), tone: 'warning' },
      { kind: 'button', id: 'remove', primary: true, danger: true, label: t('delete'), disabled: remove.isPending,
        run: onDelete },
      { kind: 'button', id: 'cancel', label: t('cancel'), disabled: remove.isPending, run: close },
    ],
  } : undefined
  if (sheet && remove.isError) sheet.items.unshift({ kind: 'notice', id: 'error', tone: 'danger', label: t('deleteError') })
  return <AdminContent publish={publish} title={row.name} items={items} sheet={sheet} />
}
