import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'
import { useAgentList } from '../../../facades/agents/queries'
import { useProvidedRecruitMatches, useRecruitShelf } from '../../../components/features/agent-store/AgentStoreProvided'
import { recruitAccessWords } from '../../../components/features/recruits/recruit-access-words'
import { useAdminList } from './AdminContent'

export function useRecruits(query: string) {
  const matches = useProvidedRecruitMatches(query)
  const { t, recruits, rows, hire, hireRecruit, error } = useRecruitShelf(query ? matches : undefined)
  const { t: store } = useTranslation('agentStore')
  const { t: agents } = useTranslation('agents')
  const builtIn = useAgentList('built-in')
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items: AdminItem[] = []
  const pending = state(recruits, t('shelf.error'))
  if (pending || rows.length) items.push({ id: 'provided', kind: 'row', label: t('shelf.title'),
    detail: t('shelf.description') })
  if (pending) items.push(...pending.map(item => ({ ...item, id: 'recruits-' + item.id })))
  else for (const { copy, recruit } of rows) {
    const id = 'recruit-' + recruit.key
    const existing = recruit.hiredAgentId
    if (existing) {
      items.push({ id, kind: 'row', label: copy.name, detail: copy.summary, avatar: true,
        meta: t('shelf.inTeam'), run: () => void open('/admin/agents/' + encodeURIComponent(existing)) })
      continue
    }
    const detail = [copy.summary]
    if (recruit.agentCount > 1) detail.push(t('shelf.comesWith', { count: recruit.agentCount - 1 }))
    if (recruit.hireAccessRequired) detail.push(t('shelf.accessRequired'))
    else if (!recruit.available) detail.push(copy.unavailable)
    else if (!recruit.canHire) detail.push(t('shelf.cannotHire'))
    else detail.push(t(recruit.listing || recruit.key !== 'sales-director' ? 'shelf.beforeHireGeneric'
      : 'shelf.beforeHire'))
    if (recruit.canHire && recruit.available && recruit.access.length) {
      detail.push(t('access.heading'))
      for (const offer of recruit.access) detail.push(recruitAccessWords(offer.access, t).offer
        + (offer.canGrant ? '' : ' ' + t('access.adminLater')))
      if (recruit.access.some(offer => !offer.canGrant)) detail.push(t('access.whoCanGive'))
    }
    items.push({ id, kind: 'row', label: copy.name, detail: detail.join('\n'), avatar: true })
    if (recruit.canHire && recruit.available) items.push({ id: id + '-hire', kind: 'button',
      disabled: hire.isPending, label: t(hire.isPending ? 'shelf.hiring' : 'shelf.hire'),
      run: () => hireRecruit(recruit, copy) })
    if (!recruit.hireAccessRequired && !recruit.available && recruit.skillReview) {
      const skill = recruit.skillReview.skillId
      items.push({ id: id + '-review', kind: 'row', label: t('shelf.openSkill'),
        run: () => void open('/admin/advanced/skills' + (skill ? '/' + encodeURIComponent(skill) : '')) })
    }
  }
  if (error) items.push({ id: 'hire-error', kind: 'notice', tone: 'danger', label: error })
  if (!query && builtIn.items.length) {
    items.push({ id: 'builtin', kind: 'row', label: store('store.builtInTitle'),
      detail: store('store.builtInDescription') })
    for (const agent of builtIn.items) items.push({ id: 'built-in-' + agent.id, kind: 'row', avatar: true,
      label: agentDisplayName(agent, agents), detail: agentDisplayRole(agent, agents),
      run: () => void open('/admin/agents/' + agent.id) })
  }
  return { items, matches }
}
