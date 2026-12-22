import type { AgentPackagePlacement } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { agentTemplateProblems, useAgentTemplates, useCreateAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminSheet, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { agentTemplatePath, agentTemplateState, slugFromName } from '../../../components/features/agent-templates/agent-template-view'
import { newTemplatePackage } from '../../../components/features/agent-templates/new-template-package'
import { AdminContent, useAdminList } from './AdminContent'
import { useTemplateDialogs } from './useTemplateDialogs'

export default function Templates({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const { t: shelf } = useTranslation('recruits')
  const navigate = useOpenRoute()
  const { state } = useAdminList()
  const query = useAgentTemplates(true)
  const rows = query.data?.templates ?? []
  const dialogs = useTemplateDialogs()
  const create = useCreateTemplateSheet(rows.map(row => row.key))
  const items: AdminItem[] = [
    { kind: 'row', id: 'description', label: t('templates.description') },
    ...dialogs.actions, { id: 'new', kind: 'button', label: t('templates.new'), run: create.show, disabled: !query.data },
  ]
  const pending = state(query, t('templates.loadError'))
  if (pending) items.push(...pending)
  else if (!rows.length) items.push({ kind: 'empty', id: 'empty', label: t('templates.empty') })
  else for (const row of rows) {
    const detail = [row.agentCount > 1 && shelf('shelf.comesWith', { count: row.agentCount - 1 }), row.summary,
      [t(`templates.placementShort.${row.placement}`), row.interface === 'family' && t('templates.familyTeams'),
        t(`templates.state.${agentTemplateState(row)}`)].filter(Boolean).join(' · ')].filter(Boolean).join('\n')
    items.push({ kind: 'row', id: 'template-' + row.key, label: row.name, avatar: true, detail,
      run: () => void navigate(agentTemplatePath(row.key)) })
  }
  return <AdminContent publish={publish} title={t('templates.title')} items={items} sheet={create.sheet ?? dialogs.sheet} />
}

function useCreateTemplateSheet(keys: string[]) {
  const { t } = useTranslation('agentStore')
  const open = useOpenRoute()
  const save = useCreateAgentTemplate()
  const [visible, setVisible] = useState(false)
  const [placement, setPlacement] = useState<AgentPackagePlacement>('store')
  const [missing, setMissing] = useState<string[]>([])
  const [problem, setProblem] = useState('')
  const show = () => {
    save.reset()
    setMissing([])
    setProblem('')
    setPlacement('store')
    setVisible(true)
  }
  const close = () => { if (!save.isPending) setVisible(false) }
  const form = 'new-template'
  const submit = (values: FormValues) => {
    const errors = Object.keys(values).filter(id => !values[id]?.trim())
    save.reset()
    setMissing(errors)
    setProblem('')
    if (errors.length) return
    const name = values.name ?? ''
    const key = slugFromName(name, new Set(keys), 40)
    const result = newTemplatePackage({ key, placement, name, role: values.role ?? '',
      summary: values.summary ?? '', instructions: values.instructions ?? '' })
    if (!result.success) {
      setProblem(t('templates.saveFailed'))
      return
    }
    save.mutate(result.data, { onSuccess: detail => {
      setVisible(false)
      void open(agentTemplatePath(detail.key))
    } })
  }
  const field = (id: string, limit: number, area = false): AdminItem => {
    const key = id === 'summary' ? 'templates.listing.summary' : 'templates.agent.' + id
    return { id, kind: area ? 'area' : 'field', label: t(key), form, value: '', limit, required: true,
      detail: id === 'name' ? undefined : t(key + 'Help'), disabled: save.isPending,
      error: missing.includes(id) ? t('templates.required') : undefined }
  }
  const items: AdminItem[] = [
    { id: 'intro', kind: 'row', label: t('templates.newDialog.intro') },
    field('name', 80), field('role', 200),
    { id: 'placement', kind: 'select', label: t('templates.listing.placement'), selected: placement,
      choices: (['store', 'sub_agent'] as const).map(id => ({
        id, label: t(`templates.placement.${id}`), run: () => setPlacement(id),
      })) },
    field('summary', 400, true), field('instructions', 20_000, true),
  ]
  if (save.isError || problem) items.push({ kind: 'notice', id: 'error', tone: 'danger',
    label: problem || agentTemplateProblems(save.error).join('\n') || formErrorMessage(save.error, t('templates.saveFailed')) })
  items.push({ kind: 'submit', id: 'create', form, label: t(save.isPending ? 'templates.saving' : 'templates.newDialog.create'),
    disabled: save.isPending, primary: true, run: submit },
  { kind: 'button', id: 'cancel', disabled: save.isPending, label: t('templates.cancel'), run: close })
  const sheet: AdminSheet | undefined = visible ? { title: t('templates.newDialog.title'), items, close } : undefined
  return { sheet, show }
}
