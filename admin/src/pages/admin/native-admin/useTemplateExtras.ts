import type { AgentPackageAgent, AgentTemplateDetail } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'

/** Avoid sending entire packages of documents to the native view. Only expand what the reviewer opens. */
export function useTemplateExtras(detail: AgentTemplateDetail, agent?: AgentPackageAgent) {
  const { t } = useTranslation('agentStore')
  const { t: settings } = useTranslation('settings')
  const [open, setOpen] = useState<string[]>([])
  const items: AdminItem[] = []
  if (!agent) return items
  const section = (id: string, label: string, render: () => void, meta?: string) => {
    const expanded = open.includes(id)
    items.push({ id, kind: 'row', label, meta,
      run: () => setOpen(expanded ? open.filter(key => key !== id) : [...open, id]) })
    if (expanded) render()
  }
  for (const picture of detail.portraits.filter(row => row.agentId === agent.id)) {
    const path = '/api/v1/agents/agent-templates/' + detail.key + '/portraits/' + agent.id + '/' + picture.style
    const version = new URLSearchParams(picture.url.split('?')[1]).get('v')
    items.push({ kind: 'row', id: 'portrait-' + picture.style, avatar: true,
      portrait: version ? path + '?v=' + encodeURIComponent(version) : path,
      label: picture.style === 'own' ? t('templates.extras.ownPicture') : settings(`portraits.styles.${picture.style}.name`),
      detail: t(`templates.extras.pictureOrigin.${picture.origin}`) })
  }
  const extra = Object.entries({ ...(agent.thinking ? { thinking: agent.thinking } : {}), ...agent.settings })
  if (extra.length) section('settings', t('templates.extras.settings'), () => {
    for (const [key, value] of extra) items.push({ kind: 'row', id: 'setting-' + key,
      label: t(`templates.extras.setting.${key}`), detail: typeof value === 'object' ? JSON.stringify(value) : String(value) })
  }, String(extra.length))
  if (agent.tools || agent.apps?.length || agent.needs?.length) section('tools', t('templates.extras.tools'), () => {
    const values = {
      toolsOn: agent.tools?.on,
      toolsOff: agent.tools?.off,
      apps: agent.apps?.map(app => `${app.name} (${app.toolIds.length})`),
      needs: agent.needs?.map(need => t(`templates.extras.need.${need}`)),
    }
    for (const [key, list] of Object.entries(values)) {
      if (list?.length) items.push({ kind: 'row', id: 'tools-' + key,
        label: t(`templates.extras.${key}`), detail: list.join(', ') })
    }
  })
  const policy = agent.skillPolicy
  if (policy) section('skills', t('templates.extras.skills'), () => {
    items.push({ kind: 'row', id: 'mode', label: t(`templates.extras.skillMode.${policy.mode}`) })
    for (const row of policy.selections) items.push({ kind: 'row', id: 'skill-' + row.slug, label: row.slug,
      detail: t(`templates.extras.skillLoad.${row.loadMode}`) })
  }, String(policy.selections.length))
  const documents = agent.documents ?? []
  if (documents.length) section('documents', t('templates.extras.documents'), () => {
    documents.forEach((document, index) => section('doc-' + index, document.title, () => {
      items.push({ kind: 'row', id: 'text-' + index, label: document.path, detail: document.body })
    }, document.path))
  }, String(documents.length))
  const checklists = agent.checklists ?? []
  if (checklists.length) section('checklists', t('templates.extras.checklists'), () => {
    checklists.forEach((checklist, index) => section('checklist-' + index, checklist.name, () => {
      if (checklist.description) items.push({ kind: 'row', id: 'about-' + index, label: checklist.description })
      checklist.steps.forEach((step, n) => items.push({ kind: 'row', id: `step-${index}-${n}`,
        label: (n + 1) + '. ' + step.title, detail: step.instructions || undefined }))
    }))
  }, String(checklists.length))
  if (items.length) items.unshift({ kind: 'row', id: 'extras', label: t('templates.extras.title'), detail: t('templates.extras.help') })
  return items
}
