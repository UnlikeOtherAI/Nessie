import type { AgentTemplateDetail } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogContentCheckText } from '../../../i18n/catalog-content-check'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { lineDiff } from '../../../lib/line-diff'
import {
  agentTemplateAgentPath, agentTemplateChanges, agentTemplatePublishBlock, checkedPart, checkedTextPaths,
  linksTo, newTemplateAgentPath, packageAgentsInOrder,
} from '../../../components/features/agent-templates/agent-template-view'
import { modelTierName } from '../../../components/features/model-tiers/tier-copy'

export function useTemplateReview(detail: AgentTemplateDetail) {
  const { t } = useTranslation('agentStore')
  const { t: tiers } = useTranslation('modelTiers')
  const open = useOpenRoute()
  const [expanded, setExpanded] = useState<number>()
  const { draft, key, check } = detail
  const name = (id: string) => draft.agents.find(agent => agent.id === id)?.name ?? id
  const skill = (id: string | null) => () =>
    void open('/admin/advanced/skills' + (id ? '/' + encodeURIComponent(id) : ''))
  function team(): AdminItem[] {
    const items: AdminItem[] = [
      { id: 'intro', kind: 'row', label: t(`templates.team.description.${draft.placement}`),
        detail: t('templates.team.openHint') },
      { id: 'add', kind: 'button', label: t('templates.team.addAgent'),
        run: () => void open(newTemplateAgentPath(key)) },
    ]
    for (const agent of packageAgentsInOrder(draft)) {
      const lead = agent.id === draft.lead
      const from = lead ? t(`templates.team.leadFrom.${draft.placement}`)
        : linksTo(draft, agent.id).map(link => name(link.from) + ' · ' + link.purpose).join('\n')
      const level = !agent.level ? t('templates.agent.levelDefault') : agent.level === 'lowest'
        ? t('templates.agent.levelLowest') : modelTierName(agent.level, tiers)
      const tools = agent.tools || agent.apps ? t('templates.team.toolsExact')
        : agent.toolCategories ? t('templates.team.toolsOnly', { count: agent.toolCategories.length })
          : t('templates.team.toolsOrdinary')
      const extra = [!!agent.documents?.length && t('templates.team.documents', { count: agent.documents?.length }),
        !!agent.checklists?.length && t('templates.team.checklists', { count: agent.checklists?.length })]
      items.push({ kind: 'row', id: 'agent-' + agent.id, label: agent.name,
        detail: [agent.role, t('templates.team.handedWorkBy') + ' · ' + from, level, tools, ...extra]
          .filter(Boolean).join('\n'),
        meta: lead ? t('templates.team.lead') : undefined, avatar: true,
        run: () => void open(agentTemplateAgentPath(key, agent.id)) })
    }
    return items
  }
  function findings(notes: () => void): AdminItem[] {
    const items: AdminItem[] = [{ kind: 'row', id: 'check-intro', label: t('templates.check.description') }]
    if (agentTemplatePublishBlock(detail) === 'nothing_to_publish') {
      const status = !detail.revision ? 'shipped' : !check ? 'none' : check.state === 'clean' ? 'clean' : 'found'
      items.push({ kind: 'notice', id: 'check-status', label: t(`templates.check.state.${status}`) })
    }
    const paths = checkedTextPaths(draft)
    if (check && check.state !== 'clean') check.units.forEach((unit, index) => {
      if (unit.state === 'clean') return
      const part = checkedPart(unit.path, draft)
      const member = part?.agentId
      const what = part ? 'name' in part && part.name ? part.name : t(`templates.check.parts.${part.kind}`)
        : unit.path === 'bundle' ? t('templates.check.wholePackage') : unit.path
      items.push({ kind: 'row', id: 'finding-' + index, label: member ? name(member) + ' · ' + what : what,
        detail: catalogContentCheckText(unit.criterion),
        run: !part || !paths.includes(unit.path) ? undefined
          : member ? () => void open(agentTemplateAgentPath(key, member)) : notes })
    })
    const missing = detail.skills.filter(entry => !entry.published)
    if (missing.length) items.push({ kind: 'row', id: 'needs', label: t('templates.check.skillsTitle'),
      detail: t('templates.check.skillsMissing') })
    for (const entry of missing) items.push({ kind: 'row', id: 'skill-' + entry.slug, label: entry.slug,
      detail: t(entry.required ? 'templates.check.skillNotPublished' : 'templates.check.skillOptional'),
      meta: t('templates.check.openSkill'), run: skill(entry.skillId) })
    return items
  }
  function differences(): AdminItem[] {
    const changes = agentTemplateChanges(detail.livePackage, draft)
    const items: AdminItem[] = [{ kind: 'row', id: 'change-intro',
      label: t(detail.livePackage ? 'templates.changes.description' : 'templates.changes.descriptionNew') }]
    if (!detail.hasUnpublishedChanges || !changes.length) {
      items.push({ kind: 'empty', id: 'none', label: t('templates.changes.none') })
      return items
    }
    changes.forEach((change, index) => {
      const id = 'change-' + index
      if (change.kind === 'agent_added' || change.kind === 'agent_removed') {
        items.push({ kind: 'row', id, label: t(change.kind === 'agent_added' ? 'templates.changes.agentAdded'
          : 'templates.changes.agentRemoved', { name: change.name }) })
        return
      }
      const part = change.kind === 'setting' ? t(`templates.changes.fields.${change.field}`)
        : change.name ?? t(`templates.check.parts.${change.which}`)
      const label = [change.agentName, part].filter(Boolean).join(' · ')
      if (change.kind === 'setting') {
        items.push({ kind: 'row', id, label, detail: [change.before || t('templates.changes.empty'),
          change.after || t('templates.changes.empty')].join(' → ') })
      } else {
        const diff = expanded === index ? lineDiff(change.before, change.after) : undefined
        const detail = diff?.map(line => ({ added: '+ ', removed: '− ', same: '  ' })[line.kind] + line.text).join('\n')
        items.push({ kind: 'row', id, label, detail, diff, run: () => setExpanded(expanded === index ? undefined : index) })
      }
    })
    return items
  }
  return { team, findings, differences, skill, name }
}
