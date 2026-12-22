import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { agentListingHref, agentPublishHref } from '../../../components/features/agent-store/agent-store-view'
import { privateAgentHomeChannelId } from '../../../components/features/agents/PrivateAgentHomeLink'
import { recruitAccessWords } from '../../../components/features/recruits/recruit-access-words'
import { recruitSetupView } from '../../../components/features/recruits/recruit-setup-view'
import { rowSentence, seenOnEarlierVisit } from '../../../components/features/recruits/RecruitSetupList'
import { useAgentMailbox } from '../../../facades/agent-mailbox/hooks'
import { useAgents } from '../../../facades/agents/hooks'
import { useAgentRunFailures } from '../../../facades/agents/queries'
import { useLoadLearnedMemories } from '../../../facades/agent-store/hooks'
import { useAgentStorePublication } from '../../../facades/agent-store/publish-hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useNessieRecruitSetup, useSetNessieRecruitAccess } from '../../../facades/recruits/hooks'
import { useAgentTriggers } from '../../../facades/triggers/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'

function useRecruit(agentId: string) {
  const { t: recruits } = useTranslation('recruits')
  const setup = useNessieRecruitSetup(agentId)
  const update = useSetNessieRecruitAccess(agentId)
  const open = useOpenRoute()
  const { state } = useAdminList()
  const view = recruitSetupView(setup.data, agentId)
  const [seen, mark] = useState<boolean>()
  useEffect(() => {
    if (view.kind === 'ready') mark(seenOnEarlierVisit(agentId))
  }, [view.kind, agentId])
  const items: AdminItem[] = []
  const busy = state(setup, recruits('setup.error'), 'setup-')
  if (busy) return busy
  if (view.kind === 'ready' && seen === false) items.push({ id: 'ready', kind: 'row', label: recruits('setup.ready'),
    detail: recruits('setup.readyOpen'), run: view.channelId ? () => void open('/channels/' + view.channelId) : undefined })
  if (view.kind !== 'rows') return items
  items.push({ id: 'setup', kind: 'row', label: recruits('setup.title'), detail: recruits('setup.description') })
  for (const row of view.rows) {
    const id = 'setup-' + row.id
    const { access, href } = row
    const label = rowSentence(row, recruits)
    if (access && row.canAct) items.push({ id, kind: 'switchRow', label: recruitAccessWords(access, recruits).offer,
      detail: label, checked: row.done,
      run: update.isPending ? undefined : () => update.mutate({ access, enabled: !row.done }) })
    else items.push({ id, kind: 'row', label, meta: row.done ? '✓' : undefined, run: href ? () => void open(href) : undefined })
  }
  if (update.isError) items.push({ id: 'recruit-error', kind: 'notice', tone: 'danger', label: recruits('access.failed') })
  return items
}

function useStore({ agent, selectView }: AgentView) {
  const { t: store } = useTranslation('agentStore')
  const open = useOpenRoute()
  const { data } = useAgentStorePublication(agent.id)
  const load = useLoadLearnedMemories(agent.id)
  const items: AdminItem[] = []
  if (!data) return items
  const { origin, listing } = data
  if (origin) {
    const href = origin.listing && agentListingHref(origin.listing.slug)
    items.push({ id: 'origin', kind: 'row', label: origin.listing?.name ?? store('origin.listingGone'),
      detail: store('origin.version', { number: origin.version }), run: href ? () => void open(href) : undefined })
    if (href && origin.newerVersion !== null) items.push({ id: 'changes', kind: 'row', label: store('origin.seeChanges'),
      detail: store('origin.newer', { number: origin.newerVersion }), run: () => void open(href + '?tab=versions') })
    for (const app of origin.pending.apps) items.push({ id: 'app-' + app.catalogueKey, kind: 'row',
      label: store('origin.connectApp', { name: app.name }), run: app.appSlug ? () => void open('/admin/apps/' + app.appSlug)
        : undefined })
    for (const grant of origin.pending.grants) items.push({ id: 'grant-' + grant, kind: 'row',
      label: store('origin.needsGrant', { name: store('grant.' + grant) }), run: () => selectView('access') })
    if (origin.pending.pausedSchedules) items.push({ id: 'paused', kind: 'row',
      label: store('origin.pausedSchedules', { count: origin.pending.pausedSchedules }), run: () => selectView('schedule') })
    if (origin.learned.filed < origin.learned.total) {
      items.push({ id: 'learned', kind: 'notice', label: store('origin.learnedPartial', {
        filed: origin.learned.filed, total: origin.learned.total,
      }) })
      if (origin.canLoadLearned) items.push({ id: 'load-rest', kind: 'button', disabled: load.isPending,
        label: store(load.isPending ? 'origin.loadingRest' : 'origin.loadRest'), run: () => load.mutate() })
      if (load.isError) items.push({ id: 'rest-error', kind: 'notice', tone: 'danger',
        label: agentStoreErrorMessage(load.error, store, store('origin.loadRestError')) })
    }
  }
  if (listing?.status === 'listed') items.push({ id: 'listing', kind: 'row', label: store('doorway.listedLine'),
    detail: listing.version === null ? undefined : store('origin.version', { number: listing.version }),
    run: () => void open(agentListingHref(listing.slug) + '?tab=manage') })
  if (data.openVersion && data.publishable) items.push({ id: 'publish-draft', kind: 'row', label: store('doorway.draftLine'),
    run: () => void open(agentPublishHref(agent.id)) })
  return items
}

export function useAgentConnections(props: AgentView, admin: boolean) {
  const { agent, t, selectView } = props
  const { t: agents } = useTranslation('agents')
  const open = useOpenRoute()
  const mailbox = useAgentMailbox(agent.id)
  const channels = useChannels()
  const projects = useProjects()
  const triggers = useAgentTriggers(agent.id, admin)
  const failures = useAgentRunFailures(agent.id).data?.failures.length ?? 0
  const parents = useAgents({ scope: 'all', enabled: !!agent.parentAgentId })
  const recruit = useRecruit(agent.id)
  const store = useStore(props)
  const stopped = (triggers.data ?? []).filter(row => row.status === 'error' || row.status === 'needs_reauthorization')
  const intro: AdminItem[] = []
  if (mailbox.data?.status === 'suspended') intro.push({ id: 'suspended', kind: 'row', label: t('about.openEmailSettings'),
    detail: [t('about.emailSuspended'), mailbox.data.statusReason].filter(Boolean).join(' · '), run: () => selectView('access') })
  if (admin && stopped.length) intro.push({ id: 'stopped', kind: 'row', label: t('about.openSchedule'),
    detail: t(stopped.length === 1 ? 'about.oneScheduleStopped' : 'about.schedulesStopped', { count: stopped.length }),
    run: () => selectView('schedule') })
  if (failures) intro.push({ id: 'failures', kind: 'row', label: t('about.seeFailures'),
    detail: t(failures === 1 ? 'about.oneRunFailed' : 'about.runsFailed', { count: failures }), run: () => selectView('activity') })
  intro.push(...recruit)
  if (agent.parentAgentId) {
    const parent = parents.data?.find(row => row.id === agent.parentAgentId)
    intro.push({ id: 'parent', kind: 'row', label: t('about.helperOf') + ' ' + (parent?.name ?? t('about.hiddenParent')),
      detail: t('about.helperPurpose'), run: parent ? () => void open('/admin/agents/' + parent.id) : undefined })
  }
  const rooms = channels.data?.filter(row => agent.channelIds.includes(row.id) && row.type !== 'dm') ?? []
  const home = privateAgentHomeChannelId(agent)
  const footer: AdminItem[] = [{ id: 'where', kind: 'row', label: t('about.whereItWorks') }]
  if (agent.visibility === 'private') footer.push({ id: 'home', kind: 'row', label: t('about.privateConversation'),
    detail: agents('privateHome.open'), run: home ? () => void open('/channels/' + home) : undefined })
  else if (!rooms.length) footer.push({ id: 'none-placed', kind: 'notice', label: t('about.noChannels') })
  else for (const room of rooms) footer.push({ id: 'channel-' + room.id, kind: 'row', label: '#' + room.label,
    run: () => void open('/channels/' + room.id) })
  const ids = new Set(rooms.map(room => room.projectId))
  for (const project of projects.data ?? []) if (ids.has(project.id)) footer.push({ id: 'project-' + project.id,
    kind: 'row', label: project.name, detail: t('about.inProject'), run: () => void open('/projects/' + project.id) })
  if (mailbox.data) footer.push({ id: 'mailbox', kind: 'row', label: mailbox.data.address, detail: t('about.emailAt'),
    run: () => void open('/admin/agents/' + agent.id + '/mailbox') })
  return { intro, footer: [...footer, ...store] }
}
