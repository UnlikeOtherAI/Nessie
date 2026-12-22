import { NESSIE_RECRUIT_OFFERED_TO } from '@nessie/schemas'
import {
  AGENT_PACKAGE_NOTE_MAX_CHARS, AGENT_PACKAGE_SETUP_STEPS, type AgentTemplateDetail,
} from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { agentTemplateProblems, useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { validateTemplatePackage } from '../../../components/features/agent-templates/template-member'
import { templateListing, templateNotes } from '../../../components/features/agent-templates/template-offer'
import { AdminContent } from './AdminContent'

export function TemplateOffer({ initial, tab, screen, publish }: AdminPublisher & {
  initial: AgentTemplateDetail; tab: 'listing' | 'after'; screen: AdminScreen
}) {
  const { t } = useTranslation('agentStore')
  const [detail, setDetail] = useState(initial)
  const { draft, revision } = detail
  const save = useSaveAgentTemplate(detail.key)
  const [teamInterface, setInterface] = useState(draft.interface)
  const [offeredTo, setOffered] = useState(draft.offeredTo)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState('')
  const store = draft.placement === 'store'
  const form = tab + '-' + revision
  const fieldId = (field: string) => form + '-' + field
  const submit = (fields: FormValues) => {
    save.reset()
    setProblem('')
    const value = (key: string) => fields[fieldId(key)]?.trim() ?? ''
    const invalid: Record<string, string> = {}
    const age = store ? value('minimumAge') ? Number(value('minimumAge')) : null : draft.minimumAge
    if (tab === 'listing') {
      if (!value('summary')) invalid.summary = t('templates.required')
      if (!store && !value('purpose')) invalid.purpose = t('templates.required')
      if (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) {
        invalid.minimumAge = t('templates.listing.ageInvalid')
      }
    }
    setErrors(invalid)
    if (Object.keys(invalid).length) return
    const next = tab === 'after' ? templateNotes(draft, value('install'), value('afterImport'))
      : templateListing(draft, { teamInterface, offeredTo, age, summary: value('summary'), purpose: value('purpose'),
        setupSteps: AGENT_PACKAGE_SETUP_STEPS.filter(step => value(step) === 'true') })
    const parsed = validateTemplatePackage(next)
    if (parsed.problems) {
      setProblem(parsed.problems.join('\n'))
      return
    }
    if (tab === 'after' && next.install === draft.install && next.afterImport === draft.afterImport) return
    save.mutate({ package: parsed.data, revision }, { onSuccess: setDetail })
  }
  const items = [...screen.items]
  const field = (key: string, value: string, limit?: number) => {
    const label = (tab === 'after' ? 'templates.notes.' : 'templates.listing.') + key
    items.push({ kind: limit ? 'area' : 'field', id: fieldId(key), label: t(label), detail: t(label + 'Help'),
      error: errors[key], value, required: tab === 'listing' && key !== 'minimumAge', form, limit, disabled: save.isPending })
  }
  if (tab === 'after') {
    items.push({ id: 'notes', kind: 'row', label: t('templates.notes.description') })
    field('install', draft.install ?? '', AGENT_PACKAGE_NOTE_MAX_CHARS)
    field('afterImport', draft.afterImport ?? '', AGENT_PACKAGE_NOTE_MAX_CHARS)
  } else {
    items.push({ id: 'listing', kind: 'row', label: t(`templates.listing.description.${draft.placement}`) })
    field('summary', draft.summary, 400)
    if (!store) field('purpose', draft.purpose ?? '', 1000)
    else {
      const audience: AdminItem = { id: 'offered', kind: 'select', label: t('templates.listing.offeredTo'),
        selected: offeredTo, choices: NESSIE_RECRUIT_OFFERED_TO.map(id => ({
          id, label: t(`templates.listing.offered.${id}`), run: () => setOffered(id),
        })) }
      items.push({ id: 'interface', kind: 'select', label: t('templates.listing.interface'),
        selected: teamInterface, choices: [
          { id: 'work', label: t('templates.listing.interfaceWork'), run: () => setInterface('work') },
          { id: 'family', label: t('templates.listing.interfaceFamily'), run: () => setInterface('family') },
        ] }, audience, { kind: 'row', id: 'offered-help', label: t('templates.listing.offeredToHelp') })
      field('minimumAge', draft.minimumAge === null ? '' : String(draft.minimumAge))
      items.push({ id: 'setup', kind: 'row', label: t('templates.listing.setup'), detail: t('templates.listing.setupHelp') })
      for (const step of AGENT_PACKAGE_SETUP_STEPS) items.push({ kind: 'toggle', form, id: fieldId(step),
        label: t(`templates.listing.steps.${step}`), value: String(!!draft.setupSteps?.includes(step)), disabled: save.isPending })
    }
  }
  if (save.isSuccess) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: t('templates.saved') })
  if (problem || save.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: problem || agentTemplateProblems(save.error).join('\n') || formErrorMessage(save.error, t('templates.saveFailed')) })
  items.push({ id: 'save', kind: 'submit', form, primary: true, disabled: save.isPending,
    label: t(save.isPending ? 'templates.saving' : 'templates.save'), run: submit })
  return <AdminContent publish={publish} {...screen} items={items} />
}
