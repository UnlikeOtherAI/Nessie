import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { nativeSessionCatalogKey } from '@nessie/schemas'
import { useDevFeatures } from '../../../facades/executors/dev-features'
import { useDevTasks } from '../../../facades/executors/dev-tasks'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { useNow } from '../../../hooks/useNow'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { partitionT3Sessions } from '../../../lib/recent-t3-sessions'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { joinT3CatalogPages } from '../../../lib/t3-catalog-pages'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { localT3SessionPath } from '../../../components/features/dev/T3SessionRow'
import { useExecutionDoorway } from '../../../components/features/executors/ExecutionIssuerDoorway'
import { useSessionSourceFilter } from '../../../components/features/executors/ExecutorSessionCatalog'
import { environmentThreads, useEnvironmentCatalog, type Environment } from '../../../components/features/executors/T3CatalogDirectory'
import { useComputerWords } from '../../../components/features/executors/home/computer-presentation'
import { PROGRAMS_PATH } from '../../../components/features/paired-agents/MailAiAppsDoorway'
import { useExecutorList } from '../../../facades/executors/hooks'
import { retainedIssuerReviewPath } from '../../../lib/retained-import-navigation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { ComputerProps } from './Computer'
import { Execution, Retained } from './ComputerPermissions'

// The installed Dev catalog already owns local sessions, their menus and the
// Codex/Claude lists. Add the same environment and import controls used on one computer.
export default function SessionCatalog({ publish }: AdminPublisher) {
  const { t } = useTranslation('executors')
  const { otherSessions } = useDevFeatures()
  const [chosenSource] = useSessionSourceFilter()
  const source = otherSessions ? chosenSource : 't3'
  const frame: AccountFrame = { publish, title: t('sessions.title'), sessionView: 'catalog', items: [] }
  if (source !== 'all' && source !== 't3') return <AdminContent {...frame} />
  return <Environments frame={frame} />
}

function Environments({ frame }: { frame: AccountFrame }) {
  const { t } = useTranslation('executors')
  const catalog = useDevTasks('t3')
  const { state } = useAdminList()
  const [choosing, choose] = useState(false)
  const [selected, select] = useState<string>()
  const items: AdminItem[] = [{ id: 'import', kind: 'row', label: t('retainedImport.discover'), run: () => choose(true) }]
  const pending = state(catalog.query, t('catalog.t3.unavailable'), 't3-')
  if (pending) items.push(...pending)
  const rows = catalog.sections.flatMap(section => section.availability === 'directory' ? section.environments : [])
  const key = (row: Environment) => JSON.stringify([row.executorId, row.environmentId])
  for (const row of rows) items.push({ id: key(row), kind: 'row', label: row.label,
    detail: t('catalog.sources.t3'), run: () => select(key(row)) })
  const environment = rows.find(row => key(row) === selected)
  const content = { ...frame, items }
  if (choosing) return <ChooseComputer frame={content} close={() => choose(false)} />
  if (environment) return <Directory frame={content} environment={environment} close={() => select(undefined)} />
  return <AdminContent {...content} />
}

function ChooseComputer({ frame, close }: { frame: AccountFrame; close: () => void }) {
  const { t } = useTranslation('executors')
  const list = useExecutorList('retainedComputers')
  const open = useOpenRoute()
  const { state, footer } = useAdminList()
  const panel = useAccountSection(frame)
  const items = state(list.query, t('retainedImport.unavailable')) ?? []
  if (!items.length && !list.query.isPlaceholderData) {
    if (!list.items.length) items.push({ id: 'empty', kind: 'empty', label: t('retainedImport.noComputers') })
    for (const computer of list.items) items.push({ id: computer.id, kind: 'row', label: computer.label,
      run: () => void open(retainedIssuerReviewPath(computer.id)) })
  }
  return <AdminContent {...panel(t('retainedImport.computer'), close)} items={[...items, ...footer(list)]} />
}

export function ComputerSessions({ computer, frame, model }: ComputerProps) {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { t: settings } = useTranslation('settings')
  const { t: page, navigate, actions, pending } = model
  const settingsPath = usePersonalSettingsPath()
  const { state } = useAdminList()
  const { otherSessions } = useDevFeatures()
  const [chosenSource, setSource] = useSessionSourceFilter()
  const source = otherSessions ? chosenSource : 't3'
  const includeT3 = source === 'all' || source === 't3'
  const list = useDevTasks(source, computer.id)
  const { query, update } = useLocalT3Sessions(computer.id, includeT3)
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const execution = useExecutionDoorway()
  const now = useNow(15_000)
  const words = useComputerWords()
  const [selected, select] = useState<string>()
  const items: AdminItem[] = [...frame.items]
  if (otherSessions) items.push({ id: 'source', kind: 'chips', label: t('catalog.source'), selected: source,
    choices: (['all', 't3', 'codex', 'claude'] as const).map(key => ({
      id: key, label: t(`catalog.sources.${key}`), run: () => { select(undefined); setSource(key) },
    })) })
  const retained = params.has('retainedImport') || params.has('retainedEnrollment') || params.has('retainedGrant')
  const openImport = (open: boolean) => setParams(previous => {
    const next = new URLSearchParams(previous)
    next.delete('retainedEnrollment')
    next.delete('retainedGrant')
    next.delete('retainedImport')
    if (open) {
      next.set('source', 't3')
      next.set('retainedImport', '1')
    }
    return next
  }, { replace: true, state: location.state })
  if (includeT3) {
    if (execution.open) return <Execution key={execution.id ?? 'list'} frame={{ ...frame, items }}
      doorway={execution} executorId={computer.id} />
    if (retained) return <Retained frame={{ ...frame, items }} executorId={computer.id}
      close={() => openImport(false)} />
    const loading = state(query, t('sessions.error'), 'local-')
    if (loading) items.push(...loading)
    else for (const entry of query.data ?? []) {
      if (entry.executorId !== computer.id) continue
      items.push({ id: 'recent', kind: 'switchRow', label: t('localT3.show'),
        checked: update.isPending ? update.variables : entry.enabled,
        detail: t(entry.serviceOnly ? 'localT3.serviceOnly' : 'localT3.hint'),
        run: update.isPending || (entry.serviceOnly && !entry.enabled) ? undefined
          : () => update.mutate(!entry.enabled) })
      if (update.isError) items.push({ id: 'update-error', kind: 'notice', tone: 'danger', label: t('localT3.error') })
      if (!entry.enabled || entry.serviceOnly || (update.isPending && !update.variables)) continue
      if (!entry.available) items.push({ id: 'recent-state', kind: 'notice', label: t('localT3.paused') })
      if (!entry.snapshot?.rows.length) {
        if (entry.available) items.push({ id: 'recent-state', kind: 'notice',
          label: t(entry.snapshot ? 'localT3.empty' : 'localT3.waiting') })
        continue
      }
      const partition = partitionT3Sessions([entry], now)
      for (const row of partition.all) items.push({ id: 'recent-' + row.id, kind: 'row',
        label: row.title || t('localT3.untitled'), detail: words.ago(row.activityAt, now),
        run: () => void navigate(localT3SessionPath(row.executorId, row.id)) })
      if (entry.snapshot.more) items.push({ id: 'recent-more', kind: 'notice', label: t('localT3.more') })
    }
    if (computer.os === 'windows') items.push({ id: 'execution', kind: 'row',
      label: t('executionIssuer.doorway'), run: () => execution.select() })
    items.push({ id: 'import', kind: 'row', label: t('retainedImport.discover'), run: () => openImport(true) })
  }
  const loading = state(list.query, t('sessions.error'), 'catalog-')
  if (loading) items.push(...loading)
  const sessions = new Map(computer.sessions.map(row => [row.id, row]))
  for (const section of loading ? [] : list.sections) {
    if (section.availability === 'directory') {
      for (const environment of section.environments) {
        if (environment.executorId !== computer.id) continue
        if (environment.environmentId === selected) return <Directory frame={{ ...frame, items }}
          environment={environment} close={() => select(undefined)} />
        items.push({ id: 'env-' + environment.environmentId, kind: 'row', label: environment.label,
          detail: t('catalog.sources.t3'), run: () => select(environment.environmentId) })
      }
      continue
    }
    if (!otherSessions || section.availability !== 'reported') continue
    const program = t(`catalog.sources.${section.source}`)
    items.push({ id: section.source, kind: 'row', label: program,
      detail: t(section.rows.length ? 'catalog.reported' : 'catalog.emptyReported') })
    for (const row of section.rows) {
      if (row.executorId !== computer.id) continue
      const id = nativeSessionCatalogKey(row)
      const session = sessions.get(row.sessionId)
      const ticket = session?.ticket
      const author = ticket?.author ?? common('unknownUser')
      items.push({ id, kind: 'row', label: row.title,
        detail: [t(row.shared ? 'sessions.shared' : 'sessions.yours'), sessionStatusSentence(row.status).label,
          row.pending && dev(row.pending.answerable ? `row.pending.${row.pending.kind}` : 'row.pendingElsewhere', { program }),
          session?.reason].filter(Boolean).join('\n'), run: () => void navigate(sessionCatalogPath(row, 'admin')) })
      if (ticket) {
        const href = ticket.title && ticket.href
        items.push({ id: id + '-ticket', kind: 'row', label: href ? ticket.title! : page('sessions.ticketHidden', { author }),
          detail: href ? page('sessions.ticketAuthor', { author }) : undefined,
          run: href ? () => void navigate(href) : undefined })
      }
      if (session?.canClose || session?.closing) items.push({ id: id + '-close', kind: 'button', danger: true,
        label: session.closing ? page('sessions.closing') : page('sessions.closeLabel', { title: session.title }),
        disabled: session.closing || pending, run: () => actions.onCloseSession(session.id) })
    }
  }
  if (list.hasMore && !loading) items.push({ id: 'more', kind: 'button', label: t('catalog.more'),
    disabled: list.loadingMore, run: list.loadMore })
  if (computer.inUse) {
    items.push({ id: 'programs', kind: 'row', label: settings('pairedAgents.t3Launch.title'),
      detail: settings('pairedAgents.t3Launch.doorway'), run: () => void navigate(settingsPath(PROGRAMS_PATH)) },
    { id: 'in-use', kind: 'row', label: page('inUse.title'),
      detail: page(computer.inUse.length ? 'inUse.description' : 'inUse.none') })
    for (const use of computer.inUse) {
      const conversation = use.conversation
      items.push({ id: use.id, kind: 'row', label: use.agent ?? page('inUse.agentHidden'),
        detail: page('inUse.detail', { person: use.person, until: use.until }),
        meta: conversation?.label ?? page('inUse.conversationHidden'),
        run: conversation ? () => void navigate(conversation.href) : undefined },
      { id: 'end-' + use.id, kind: 'button', label: page('inUse.endLabel', { person: use.person }),
        disabled: pending, run: () => actions.onEndUse(use.id) })
    }
  }
  return <AdminContent {...frame} items={items} />
}

function Directory({ frame, environment, close }: {
  frame: AccountFrame; environment: Environment; close: () => void
}) {
  const { t: common } = useTranslation('common')
  const [view, setView] = useState<'active' | 'archive'>('active')
  const [family, setFamily] = useState<string>()
  const { t, navigate, query } = useEnvironmentCatalog(environment, family ? 'family' : view, family)
  const { state } = useAdminList()
  const words = useComputerWords()
  const items: AdminItem[] = [{ id: 'source', kind: 'row', label: t('catalog.t3.sourceDetails'),
    detail: environment.environmentId }, { id: 'view', kind: 'chips', label: t('catalog.t3.views'), selected: view,
    choices: (['active', 'archive'] as const).map(key => ({ id: key, label: t(`catalog.t3.${key}`),
      run: () => { setFamily(undefined); setView(key) } })) }]
  if (family) items.push({ id: 'back', kind: 'button', label: t('catalog.t3.back'), run: () => setFamily(undefined) })
  const loading = state(query, t('catalog.t3.unavailable'), 'env-')
  if (loading) items.push(...loading)
  else if (query.data) {
    const joined = joinT3CatalogPages(query.data.pages)
    if (joined.state !== 'available') items.push({ id: 'unavailable', kind: 'notice', label: t(`catalog.t3.${joined.state}`) },
      { id: 'retry', kind: 'button', label: t('catalog.t3.retry'), disabled: query.isFetching,
        run: () => void query.refetch() })
    else {
      const layout = environmentThreads(environment, joined)
      const row = (thread: typeof layout.threads[number]) => {
        const sessionId = joined.identities.get(thread.id)!
        items.push({ id: 'thread-' + thread.id, kind: 'row', label: thread.title,
          detail: words.ago(thread.updatedAt, Date.now()), run: () => void navigate(sessionCatalogPath({
            executorId: environment.executorId, sessionId, source: 't3',
          }, 'admin')), choices: view === 'active' && !family
            ? [{ id: 'family', label: t('catalog.t3.family'), run: () => setFamily(thread.id) }] : undefined })
      }
      if (family) layout.threads.forEach(row)
      else if (view === 'archive') for (const group of layout.archives) {
        items.push({ id: 'group-' + group.key, kind: 'row', label: group.project.title })
        group.threads.forEach(row)
      }
      else for (const entry of layout.items) {
        if (entry.type === 'v2-thread') row(entry.item.thread)
        else if (entry.type !== 'v2-pending') items.push({ id: entry.key, kind: 'notice',
          label: t(entry.type === 'v2-working-shelf' ? 'catalog.t3.working'
            : entry.type === 'v2-snoozed-shelf' ? 'catalog.t3.snoozed' : 'catalog.t3.settled') })
      }
      if (!layout.threads.length) items.push({ id: 'empty', kind: 'empty', label: t('catalog.t3.empty') })
      if (query.hasNextPage) items.push({ id: 'older', kind: 'button', disabled: query.isFetching,
        label: t('catalog.t3.older'), run: () => void query.fetchNextPage() })
    }
  }
  items.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} sheet={{ title: environment.label, items, close }} />
}
