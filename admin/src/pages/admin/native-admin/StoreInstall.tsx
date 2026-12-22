import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentInstallPlan } from '@nessie/schemas'
import { useInstallAgentListing } from '../../../facades/agent-store/hooks'
import type { AgentModelOption } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { installBody, installGroups } from '../../../components/features/agent-store/install-view'
import { useInstallDraft } from '../../../components/features/agent-store/useInstallDraft'
import { useInstallDialogRoute } from '../../../components/features/agent-store/useInstallDialogRoute'
import { useInstallOptions } from '../../../components/features/agent-store/InstallListingDialog'
import { pickerRows, pickerRowDetail, pickerRowTitle } from '../../../components/features/agents/designer/model-picker-rows'
import { AdminContent, useAdminList } from './AdminContent'

type Props = AdminPublisher & { screen: AdminScreen; slug: string }

export function StoreInstall({ publish, screen, slug }: Props) {
  const { t } = useTranslation('agentStore')
  const { state } = useAdminList()
  const [, setOpen] = useInstallDialogRoute(slug)
  const close = () => setOpen(false)
  const { plan, modelOptions, offers, options } = useInstallOptions(slug, true)
  const pending = state(plan, t('install.planError')) ?? state(modelOptions, t('install.planError'))
    ?? state(offers, t('install.planError'))
  if (pending || !plan.data || plan.isPlaceholderData) {
    return <AdminContent {...screen} publish={publish} sheet={{ title: t('card.add'), close,
      items: pending ?? [{ id: 'loading', kind: 'loading' }] }} />
  }
  return <InstallForm publish={publish} screen={screen} slug={slug} plan={plan.data} options={options} close={close} />
}

function InstallForm({ publish, screen, slug, plan, options, close }: Props & {
  plan: AgentInstallPlan; options: AgentModelOption[]; close: () => Promise<unknown> | void
}) {
  const { t } = useTranslation('agentStore')
  const { t: common } = useTranslation('common')
  const { t: agents } = useTranslation('agents')
  const open = useOpenRoute()
  const { pushToast } = useToasts()
  const { state, patch, clear, saveError } = useInstallDraft(slug, plan, options)
  const [missing, setMissing] = useState(false)
  const install = useInstallAgentListing(slug)
  const disabled = install.isPending
  const title = plan.teamName ? t('install.title', { name: plan.name, team: plan.teamName })
    : t('install.titleNoTeam', { name: plan.name })
  const rows = pickerRows(options)
  const items: AdminItem[] = [
    { id: 'intro', kind: 'row', label: t('install.intro') },
    { id: 'name', kind: 'field', label: t('install.name'), form: 'install', required: true, value: state.name,
      limit: 80, disabled, error: missing ? common('required') : undefined },
    { id: 'visibility', kind: 'select', label: t('install.visibility'), selected: state.visibility, choices: [
      { id: 'private', label: t('install.visibilityPrivate'),
        run: () => { if (!disabled) patch({ visibility: 'private' }) } },
      { id: 'team', label: t('install.visibilityShared'), run: () => { if (!disabled) patch({ visibility: 'team' }) } },
    ] },
    { id: 'visibility-help', kind: 'row', label: t('install.visibilityHelp'),
      detail: agents(state.visibility === 'private' ? 'visibility.privateHelp' : 'visibility.sharedHelp') },
    { id: 'model', kind: 'select', label: t('install.model'),
      selected: String(rows.findIndex(row => row.option === state.model)),
      choices: [{ id: '-1', label: t('install.modelRequired'), run: () => { if (!disabled) patch({ model: null }) } },
        ...rows.map((row, index) => ({ id: String(index),
          label: [pickerRowTitle(row), pickerRowDetail(row)].filter(Boolean).join(' · '),
          run: () => { if (!disabled) patch({ model: row.option }) } }))] },
  ]
  if (plan.modelHint) items.push({ id: 'hint', kind: 'row',
    label: t('install.publishedOn', { model: plan.modelHint.displayName }) })
  items.push({ id: 'included', kind: 'row', label: t('install.startsWith') },
    { id: 'instructions', kind: 'row', label: t('install.instructions'), detail: t('install.alwaysIncluded') })
  function toggle(id: string, label: string, checked: boolean, detail?: string) {
    items.push({ id, kind: 'toggle', form: 'install', value: String(checked), label, disabled, detail })
  }
  const groups = installGroups(plan.counts)
  for (const key of ['documents', 'learned', 'checklists', 'schedules'] as const) {
    if (groups[key]) toggle(key, t(`install.${key}`, { count: groups[key] }), state.include[key],
      key === 'schedules' ? t('install.schedulesHelp') : undefined)
  }
  if (plan.tools.length || plan.apps.length || plan.grants.length) {
    items.push({ id: 'access', kind: 'row', label: t('install.canUse') })
  }
  for (const tool of plan.tools) toggle('tool-' + tool.id, tool.name, state.tools.has(tool.id))
  for (const app of plan.apps) {
    const id = 'app-' + app.catalogueKey
    if (app.state === 'connected') toggle(id, app.name, state.apps.has(app.catalogueKey))
    else items.push({ id, kind: 'row', label: app.name,
      detail: t(app.state === 'connectable' ? 'install.appNotConnected' : 'install.appUnavailable') })
  }
  if (plan.grants.length) items.push({ kind: 'notice', id: 'grants', tone: 'warning',
    label: t('install.stillNeeds', { list: plan.grants.map(grant => t(`grant.${grant}`)).join(', ') }) })
  const error = install.error ? agentStoreErrorMessage(install.error, t, t('install.error')) : saveError
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  const accept = (values: FormValues, submit: boolean) => {
    const on = (key: string) => values[key] === 'true'
    const next = { ...state, name: values.name ?? '',
      tools: new Set(plan.tools.filter(tool => on('tool-' + tool.id)).map(tool => tool.id)),
      apps: new Set(plan.apps.filter(app => on('app-' + app.catalogueKey)).map(app => app.catalogueKey)),
      include: { documents: on('documents'), learned: on('learned'), checklists: on('checklists'),
        schedules: on('schedules') } }
    patch(next)
    if (!submit) return void close()
    setMissing(!next.name.trim())
    const body = installBody(next, plan)
    if (body) install.mutate(body, { onSuccess: async result => {
      clear()
      pushToast({ title: result.name, body: t('install.added', { name: result.name }) })
      await close()
      void open('/admin/agents/' + result.agentId)
    } })
  }
  items.push({ id: 'add', kind: 'submit', form: 'install', primary: true, disabled: disabled || !state.model,
    label: t(disabled ? 'install.submitting' : 'install.submit'), run: values => accept(values, true) },
  { id: 'cancel', kind: 'submit', form: 'install', disabled, label: t('install.cancel'),
    run: values => accept(values, false) })
  return <AdminContent {...screen} publish={publish}
    sheet={{ title, items, close: () => { if (!disabled) void close() } }} />
}
