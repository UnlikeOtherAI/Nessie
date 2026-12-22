import { ApiClientError } from '@nessie/client-core'
import { AGENT_MODEL_TIERS, TOOL_CATEGORIES, type ToolCategoryId } from '@nessie/schemas'
import type { AgentPackage, AgentPackageLevel, AgentTemplateDetail } from '@nessie/schemas/agent-packages'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { agentTemplateProblems, useAgentTemplate, useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminSheet, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import {
  agentTemplatePath, linksTo, possibleCoordinators, withoutPackageAgent,
} from '../../../components/features/agent-templates/agent-template-view'
import { packageWithMember, validateTemplatePackage } from '../../../components/features/agent-templates/template-member'
import { modelTierName } from '../../../components/features/model-tiers/tier-copy'
import { AdminContent, useAdminList } from './AdminContent'
import { useTemplateExtras } from './useTemplateExtras'

export default function TemplateMember({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const { state } = useAdminList()
  const parts = useLocation().pathname.split('/')
  const key = parts[4] ?? ''
  const member = parts[6]
  const query = useAgentTemplate(key, true)
  const detail = query.data
  const missing = query.error instanceof ApiClientError && query.error.status === 404
  const title = t(member ? 'templates.title' : 'templates.agent.addTitle')
  if (!detail || detail.key !== key || query.isError) return <AdminContent publish={publish} title={title}
    items={state(query, t(missing ? 'templates.notFound' : 'templates.loadError'))
      ?? [{ kind: 'empty', id: 'missing', label: t('templates.notFound') }]} />
  if (member && !detail.draft.agents.some(agent => agent.id === member)) return <AdminContent
    publish={publish} title={title} items={[{ kind: 'empty', id: 'missing', label: t('templates.agent.notFound') }]} />
  return <Editor key={parts.join('/')} initial={detail} member={member} publish={publish} />
}

function Editor({ initial, member, publish }: AdminPublisher & { initial: AgentTemplateDetail; member?: string }) {
  const { t } = useTranslation('agentStore')
  const { t: tiers } = useTranslation('modelTiers')
  const navigate = useOpenRoute()
  // Polling for the check result must never substitute another writer's revision under an open form.
  const [detail] = useState(initial)
  const pkg = detail.draft
  const existing = pkg.agents.find(agent => agent.id === member)
  const lead = member === pkg.lead
  const coordinators = existing ? possibleCoordinators(pkg, existing.id) : pkg.agents
  const [links, setLinks] = useState(() => (existing ? linksTo(pkg, existing.id)
    : [{ from: pkg.lead, purpose: '' }]).map(({ from, purpose }, index) => ({ from, purpose, index })))
  const serial = useRef(links.length)
  const [level, setLevel] = useState<AgentPackageLevel | ''>(existing?.level ?? (existing ? '' : 'lowest'))
  const [limit, setLimit] = useState(!!existing?.toolCategories)
  const [categories, setCategories] = useState<readonly ToolCategoryId[]>(existing?.toolCategories ?? [])
  const [removing, setRemoving] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [problems, setProblems] = useState<string[]>([])
  const extras = useTemplateExtras(detail, existing)
  const save = useSaveAgentTemplate(detail.key)
  const busy = save.isPending
  const done = () => void navigate(agentTemplatePath(detail.key), { replace: true })
  const send = (next: AgentPackage) => {
    const parsed = validateTemplatePackage(next)
    if (parsed.problems) {
      setProblems(parsed.problems)
      return
    }
    setProblems([])
    save.mutate({ revision: detail.revision, package: parsed.data }, { onSuccess: done })
  }
  const submit = (values: FormValues) => {
    save.reset()
    const missing = ['name', 'role', 'instructions'].filter(id => !values[id]?.trim())
    const handedBy = links.map(({ from, index }) => {
      const id = 'purpose-' + index
      const purpose = values[id] ?? ''
      if (!from) missing.push('from-' + index)
      if (!purpose.trim()) missing.push(id)
      return { from, purpose }
    })
    setErrors(missing)
    setProblems([])
    if (missing.length) return
    send(packageWithMember(pkg, existing, {
      name: values.name ?? '', role: values.role ?? '', instructions: values.instructions ?? '',
      personality: values.personality ?? '', level, skill: values.skill ?? '', pageSkills: values.pageSkills ?? '',
      categories, limitTools: limit, handedBy,
    }))
  }
  const form = 'member'
  const items: AdminItem[] = [{ kind: 'row', id: 'intro',
    label: t(existing ? 'templates.agent.editIntro' : 'templates.agent.addIntro') }]
  function field(id: string, value: string, multiline: boolean, required: boolean, max?: number) {
    const key = id.startsWith('purpose-') ? 'purpose' : id
    items.push({ kind: multiline ? 'area' : 'field', id, form, value, required, limit: max, disabled: busy,
      label: t(`templates.agent.${key}`), detail: key === 'name' ? undefined : t(`templates.agent.${key}Help`),
      error: errors.includes(id) ? t('templates.required') : undefined })
  }
  field('name', existing?.name ?? '', false, true, 80)
  field('role', existing?.role ?? '', false, true, 200)
  if (!lead) {
    items.push({ kind: 'row', id: 'links', label: t('templates.agent.handedBy'), detail: t('templates.agent.handedByHelp') })
    for (const link of links) {
      const id = 'from-' + link.index
      const choose = (from: string) => setLinks(links.map(row => row.index === link.index ? { ...row, from } : row))
      items.push({ id, kind: 'select', selected: link.from, label: t('templates.agent.handedByAgent'),
        choices: [{ id: '', label: t('templates.agent.chooseAgent'), run: () => choose('') },
          ...coordinators.map(agent => ({ id: agent.id, label: agent.name, run: () => choose(agent.id) }))] })
      if (!link.from && errors.includes(id)) items.push({ id: id + '-required', kind: 'notice',
        tone: 'danger', label: t('templates.required') })
      field('purpose-' + link.index, link.purpose, true, true, 1000)
      if (links.length > 1) items.push({ kind: 'button', id: 'unlink-' + link.index, disabled: busy,
        label: t('templates.agent.removeLink'), run: () => setLinks(links.filter(row => row.index !== link.index)) })
    }
    if (links.length < coordinators.length) items.push({ kind: 'button', id: 'add-link', disabled: busy,
      label: t('templates.agent.addLink'),
      run: () => setLinks([...links, { index: serial.current++, from: '', purpose: '' }]) })
  }
  field('instructions', existing?.instructions ?? '', true, true, 20_000)
  field('personality', existing?.personality ?? '', true, false, 20_000)
  items.push({ kind: 'select', id: 'level', label: t('templates.agent.level'), selected: level,
    choices: [
      { id: '', label: t('templates.agent.levelDefault'), run: () => setLevel('') },
      { id: 'lowest', label: t('templates.agent.levelLowest'), run: () => setLevel('lowest') },
      ...AGENT_MODEL_TIERS.map(tier => ({ id: tier, label: modelTierName(tier, tiers), run: () => setLevel(tier) })),
    ] }, { kind: 'row', id: 'level-help', label: t('templates.agent.levelHelp') })
  if (!existing?.tools && !existing?.apps) {
    items.push({ kind: 'row', id: 'tools-help', label: t('templates.agent.tools'), detail: t('templates.agent.toolsHelp') },
      { kind: 'switchRow', id: 'limit', label: t('templates.agent.toolsLimit'), checked: limit,
        run: busy ? undefined : () => setLimit(!limit) })
    if (limit) for (const category of TOOL_CATEGORIES) {
      const checked = categories.includes(category.id)
      items.push({ kind: 'switchRow', id: 'tool-' + category.id, label: category.label, detail: category.description,
        checked, run: busy ? undefined : () => setCategories(checked
          ? categories.filter(id => id !== category.id) : [...categories, category.id]) })
    }
  }
  if (!existing?.skillPolicy) {
    field('skill', existing?.skill ?? '', false, false)
    field('pageSkills', existing?.pageSkills?.join(', ') ?? '', false, false)
  }
  items.push(...extras)
  const failures = save.isError ? agentTemplateProblems(save.error) : problems
  if (errors.length || failures.length || save.isError) items.push({ kind: 'notice', id: 'invalid', tone: 'danger',
    label: errors.length ? t('templates.required') : failures.join('\n') || formErrorMessage(save.error, t('templates.saveFailed')) })
  items.push({ kind: 'submit', id: 'save', form, label: t(busy ? 'templates.saving' : existing
    ? 'templates.save' : 'templates.agent.add'), primary: true, disabled: busy, run: submit },
  { kind: 'button', id: 'cancel', label: t('templates.cancel'), disabled: busy, run: done })
  let sheet: AdminSheet | undefined
  if (existing && !lead) {
    const label = t('templates.agent.remove')
    items.push({ kind: 'button', id: 'remove', label, danger: true, disabled: busy, run: () => setRemoving(true) })
    const close = () => setRemoving(false)
    if (removing) sheet = { title: label, close, items: [
      { kind: 'notice', id: 'warning', label: t('templates.confirm.removeAgent', { name: existing.name }), tone: 'warning' },
      { kind: 'button', id: 'confirm', danger: true, primary: true, label, run: () => {
        close()
        save.reset()
        setErrors([])
        send(withoutPackageAgent(pkg, existing.id))
      } },
      { kind: 'button', id: 'cancel-remove', label: t('templates.cancel'), run: close },
    ] }
  }
  return <AdminContent publish={publish} title={existing?.name ?? t('templates.agent.addTitle')} items={items} sheet={sheet} />
}
