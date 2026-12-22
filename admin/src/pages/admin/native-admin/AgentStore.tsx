import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useMyAgentListings } from '../../../facades/agent-store/publish-hooks'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { AGENT_STORE_VIEWS, agentPublishHref } from '../../../components/features/agent-store/agent-store-view'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { useMineStateLabel } from '../../../components/features/agent-store/AgentStoreMine'
import { mineRowAction, mineRowState } from '../../../components/features/agent-store/mine-view'
import { usePublishChoices } from '../../../components/features/agent-store/PublishAgentPicker'
import { AdminContent, useAdminList } from './AdminContent'
import { useAgentTabs } from './useAgentTabs'
import { StoreBrowse } from './StoreBrowse'

export default function AgentStore({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const { t: agents } = useTranslation('agents')
  const [view, select] = useTabParam('view', AGENT_STORE_VIEWS, 'browse', { clears: ['audience', 'install'] })
  const [picking, setPicking] = useState(false)
  const slug = new URLSearchParams(useLocation().search).get('install')
  const sheet = usePublishPicker(picking, () => setPicking(false))
  const screen: AdminScreen = { title: agents('list.title'), sheet, items: [
    useAgentTabs(),
    { id: 'publish', kind: 'button', label: t('store.publishAgent'), primary: true, run: () => setPicking(true) },
    { id: 'views', kind: 'tabs', label: t('store.viewsLabel'), selected: view,
      choices: AGENT_STORE_VIEWS.map(id => ({ id, label: t(`store.${id}`), run: () => select(id) })) },
  ] }
  if (view === 'yours') return <MyListings publish={publish} screen={screen} />
  return <StoreBrowse screen={screen} publish={publish} slug={slug} />
}

function MyListings({ publish, screen }: AdminPublisher & { screen: AdminScreen }) {
  const { t } = useTranslation('agentStore')
  const query = useMyAgentListings(true)
  const dates = useStoreDates()
  const stateLabel = useMineStateLabel()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const pending = state(query, t('mine.loadError'))
  const items: AdminItem[] = [...screen.items]
  if (pending) items.push(...pending)
  else if (!query.data?.listings.length) items.push({ kind: 'empty', id: 'empty', label: t('mine.empty') })
  else for (const row of query.data.listings) {
    const current = mineRowState(row)
    const action = mineRowAction(row, current)
    const version = row.openVersion?.number ?? row.version
    const detail = [stateLabel(row, current), version ? t('mine.version', { number: version }) : null,
      t('mine.updated', { when: dates.relative(row.updatedAt) }), row.note].filter(Boolean).join(' · ')
    items.push({ kind: 'row', id: row.slug, label: row.name, detail, avatar: true,
      meta: t(action.kind === 'continue' ? 'mine.continue' : 'mine.open'), run: () => void open(action.href) })
  }
  return <AdminContent {...screen} publish={publish} items={items} />
}

function usePublishPicker(picking: boolean, dismiss: () => void): AdminSheet | undefined {
  const { t } = useTranslation('agentStore')
  const { t: agentsT } = useTranslation('agents')
  const [search, setSearch] = useState('')
  const { own, agents, list, needle, stateLine } = usePublishChoices(picking, search)
  const { state } = useAdminList()
  const open = useOpenRoute()
  if (!picking) return
  const close = () => { setSearch(''); dismiss() }
  const go = (path: string) => { close(); void open(path) }
  const items: AdminItem[] = []
  if (own.length) items.push(
    { id: 'agent', kind: 'field', label: t('picker.search'), form: 'picker', value: search },
    { id: 'find', kind: 'submit', form: 'picker', label: t('store.search'),
      run: values => setSearch(values.agent ?? '') },
  )
  const pending = state(list, t('picker.loadError'))
  if (pending) items.push(...pending)
  else if (!agents.length && needle) items.push({ id: 'empty', kind: 'empty',
    label: t('picker.noMatch', { query: search.trim() }) })
  else if (!agents.length) items.push(
    { id: 'empty', kind: 'empty', label: t('picker.emptyTitle'), detail: t('picker.empty') },
    { id: 'new', kind: 'button', label: agentsT('list.newAgent'), run: () => go('/admin/agents/new') },
  )
  else for (const agent of agents) items.push({ id: agent.agentId, kind: 'row', label: agent.name, avatar: true,
    detail: stateLine(agent), run: agent.publishable ? () => go(agentPublishHref(agent.agentId)) : undefined })
  return { title: t('picker.title'), close, items }
}
