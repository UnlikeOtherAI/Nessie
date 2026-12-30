import {
  contextCompactionTokenCounts, feedReplyIsInProgress, isCompactionCommandMessage, isContextCompactionActivityGroup,
  isContextHandoffActivityGroup, isThreadMoveMessage, phrases, resolveHandoffEndpoints, resolveModelSwitchLabel,
  resolveSubagentRowPresentation, resolveUserMessageDelivery, resolveUserMessageGrouping,
  resolveUserMessageIntentBadge, resolveUserMessagePresentation, resolveWorkEntryToolPresentation,
  subagentCardElapsed, threadFeedCompactionLabels, workEntryRowLabel, type Activity, type FeedEntry, type Item,
  type ItemRow,
} from '../upstream/t3.js'
import type { Named } from './paths'
import type { Mark, Providers } from './providers'
import { threadHref, workThread } from './threads'
import type { Words } from './words'

export type RowIcon = 'agent' | 'warning' | 'browser' | 'check' | 'command' | 'computer' | 'code' | 'edit' | 'eye'
  | 'globe' | 'search' | 'stop' | 'hammer' | 'lock' | 'message' | 'close' | 'wrench' | 'zap' | 'brain' | 't3'
  | 'device' | 'pull' | 'image'
type End = Mark & { readonly name: string }
/** Markdown, and the files it names. */
type Prose = { readonly text: string } & Named
export type AgentRow = {
  readonly kind: 'subagent'; readonly id: string; readonly label: string; readonly status: string; readonly tone: string
  readonly thread?: string; readonly driver: string; readonly elapsed?: string
  readonly summary?: string; readonly machine?: string
}

/** One line of a session, ready to draw. SwiftUI and Compose each have one view per `kind`. */
export type SessionRow = { readonly id: string } & (
  | { readonly kind: 'user'; readonly at: string; readonly grouped: boolean
    readonly badge?: string; readonly problem?: string; readonly above?: string; readonly note?: string
    readonly files?: readonly string[] } & Prose
  | { readonly kind: 'agent'; readonly at: string; readonly title: string
    readonly summary: string; readonly thread?: string; readonly scheduled?: true } & Prose
  | { readonly kind: 'assistant'; readonly at: string; readonly done: boolean } & Prose
  /** A turn's work. While it runs without agents it only counts: nothing is folded in it yet. */
  | { readonly kind: 'fold'; readonly run: string; readonly label: string; readonly open: boolean
    readonly opens: boolean; readonly since?: string; readonly agents?: string; readonly loads?: readonly string[] }
  | { readonly kind: 'tools'; readonly group: string; readonly label: string; readonly open: boolean
    readonly icon: RowIcon; readonly failed: boolean; readonly live: boolean; readonly thought?: string }
  /** Tool calls, thoughts or agents under each other. An opened group scrolls in a box of its own. */
  | { readonly kind: 'list'; readonly box?: 'tools' | 'thoughts'; readonly joined: boolean
    readonly rows: readonly SessionRow[] }
  | { readonly kind: 'work'; readonly item: string; readonly label: string; readonly icon: RowIcon
    readonly failed: boolean; readonly live: boolean; readonly opens: boolean
    readonly tone?: 'danger' | 'warning'; readonly text?: string; readonly at?: string
    readonly thread?: string; readonly notification?: true; readonly retry?: true; readonly expandedLabel?: string }
  | AgentRow
  | { readonly kind: 'more'; readonly group: string; readonly label: string }
  | { readonly kind: 'plan'; readonly item: string } & Prose
  | { readonly kind: 'divider'; readonly icon: 'compaction' | 'handoff' | 'moved' | 'failed'; readonly label: string
    readonly live: boolean; readonly failed: boolean; readonly from?: readonly End[]; readonly to?: End }
  | { readonly kind: 'thinking'; readonly label: string }
)

const ACTIVITY_ICONS: Readonly<Record<string, RowIcon>> = { alert: 'warning', warning: 'close' }
const GROUP_ICONS: Readonly<Record<string, RowIcon>> = {
  'pull-request': 'pull', 'link-pr': 'pull', 'unlink-pr': 'pull', 'list-prs': 'pull', 'watch-pr': 'pull',
  'unwatch-pr': 'pull', read: 'eye', edit: 'edit', 'thread-create': 'message', command: 'command', device: 'device',
  browser: 'globe', search: 'globe', 'file-search': 'search', 'code-search': 'search', other: 'wrench',
  reasoning: 'brain', 'agent-tool': 'agent', 'tone-tool': 'zap',
}
const PRESENTED_ICONS: Readonly<Record<string, RowIcon>> = {
  't3-code': 't3', browser: 'globe', device: 'device', 'pull-request': 'pull', brain: 'brain',
}
const activityIcon = (icon: string): RowIcon => ACTIVITY_ICONS[icon] ?? (icon as RowIcon)

const firstLine = (text: string): string => text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? ''
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

export type RowContext = {
  readonly environmentId?: string
  readonly words: Words; readonly providers: Providers; readonly runs: readonly unknown[]
  /** The replies that end a response. Only those have a footer. */
  readonly answers: ReadonlySet<string>
  readonly whole: readonly FeedEntry[]
  /** The run still at work, if any. */
  readonly activeRun: string | null
  readonly now: number
  readonly paths: (markdown: string) => Named
}

/** The native history store keys items by the projection, even when two threads reuse an item id. */
const itemKey = (row: ItemRow) => row.id || `${row.sourceThreadId}:${row.sourceItemId}`

/** T3's folds carry source ids. Resolve them within their run or their individual earlier-work anchor. */
const deferredItems = (fold: Extract<FeedEntry, { type: 'run-fold' }>, whole: readonly FeedEntry[]) => {
  const ids = new Set(fold.deferredWorkItemIds)
  return whole.flatMap(group => {
    if (group.type !== 'activity-group'
      || (group.runId !== fold.runId && `deferred-work:${group.id}` !== fold.runId)) return []
    return group.activities.flatMap(({ projectedItem: row }) =>
      row.item['deferredWork'] && ids.has(row.sourceItemId) ? [itemKey(row)] : [])
  })
}

const workRow = (activity: Activity, { paths, words, environmentId }: RowContext): SessionRow => {
  const { say } = words
  const { item } = activity.projectedItem
  const base = { id: activity.id, item: itemKey(activity.projectedItem) }
  if (item.type === 'error' && item.status === 'failed') {
    const failure = (item['failure'] ?? {}) as { class?: string; message?: string }
    const warning = failure.class === 'usage_limit'
    return {
      kind: 'work', ...base, icon: 'warning', failed: false, live: false, opens: false,
      tone: warning ? 'warning' : 'danger', at: activity.createdAt,
      label: warning ? say(phrases.usageLimit()) : activity.summary,
      ...(warning || !failure.message ? {} : { text: failure.message }),
    }
  }
  if (item.type === 'proposed_plan') {
    const text = textOf(item['markdown'])
    return { kind: 'plan', ...base, text, ...paths(text) }
  }
  const shown = resolveWorkEntryToolPresentation(activity.workEntry, undefined, say)
  const destructive = item.type !== 'system_notice' && ['alert', 'warning'].includes(activity.icon)
  const target = workThread(item, environmentId)
  const fixed = target?.title?.trim() || activity.groupStandIn?.label
  const label = fixed ?? workEntryRowLabel(activity.workEntry, false, say)
  const opens = !target?.notification && activity.canExpand
  const expanded = opens && !fixed ? workEntryRowLabel(activity.workEntry, true, say) : label
  return {
    kind: 'work', ...base, label, opens,
    ...(expanded !== label ? { expandedLabel: expanded } : {}),
    ...(target?.thread ? { thread: target.thread } : {}),
    ...(target?.notification ? { notification: true } : {}),
    ...(item.type === 'error' && item['retry'] ? { retry: true } : {}),
    icon: item.type === 'reasoning' ? 'brain' : PRESENTED_ICONS[shown?.icon ?? ''] ?? activityIcon(activity.icon),
    failed: activity.status === 'failure', live: activity.live === true,
    ...(destructive ? { tone: 'danger' } : {}),
  }
}

export const agentRow = (
  id: string, { item }: ItemRow,
  { now, providers, words, environmentId }: Pick<RowContext, 'now' | 'providers' | 'words' | 'environmentId'>,
): AgentRow => {
  const { statusLabel, title, tone, detail, runsOn } = resolveSubagentRowPresentation(item, false, words.say)
  const elapsed = subagentCardElapsed([item], now, words.say, words.locale)
  const remote = item['remoteChild'] as { threadId?: string; environmentId?: string } | undefined
  const thread = remote ? remote.environmentId && threadHref(remote.threadId, remote.environmentId)
    : threadHref(textOf(item['childThreadId']), environmentId)
  return {
    kind: 'subagent', id, label: title, status: statusLabel, tone,
    ...(detail ? { summary: detail } : {}), ...(runsOn ? { machine: runsOn } : {}),
    driver: providers.end({ instanceId: textOf(item['providerInstanceId']) || textOf(item['driver']) }).driver,
    ...(thread ? { thread } : {}), ...(elapsed ? { elapsed } : {}),
  }
}

const UNFINISHED = ['failed', 'cancelled', 'interrupted', 'pending', 'running', 'waiting']
const compactionLabel = (item: Item, label: string, title: string | undefined, { say, locale }: Words): string => {
  if (title === undefined || UNFINISHED.includes(item.status)) return label
  const tokens = contextCompactionTokenCounts(item, locale)
  return tokens ? say(phrases.compacted(title, tokens.before, tokens.after)) : title
}

/** People's messages sent one after another read as one, unless a move or a compaction stands between them. */
const spoken = (entry: FeedEntry | undefined) => (
  entry?.type === 'message' && !isCompactionCommandMessage(entry.message) ? entry.message : undefined)

const messageRow = (
  entry: Extract<FeedEntry, { type: 'message' }>,
  { activeRun, answers, paths, providers, words, environmentId }: RowContext,
  previous: FeedEntry | undefined, next: FeedEntry | undefined,
): SessionRow => {
  const { say } = words
  const { message } = entry
  const base = { id: entry.id, at: message.createdAt }
  if (message.role === 'assistant') {
    const working = feedReplyIsInProgress(message, { unsettledRunId: activeRun, runlessWorkActive: false })
    // The footer says when the reply was finished, not when it began.
    return {
      kind: 'assistant', ...base, at: message.updatedAt, done: answers.has(message.id) && !working,
      text: message.text, ...paths(message.text),
    }
  }
  if (isThreadMoveMessage(message)) {
    return { kind: 'divider', id: entry.id, icon: 'moved', label: say(phrases.moved()), live: false, failed: false }
  }
  if (isCompactionCommandMessage(message)) {
    const live = message.runId !== null && message.runId === activeRun
    const label = say(live ? phrases.compacting() : phrases.compaction())
    return { kind: 'divider', id: entry.id, icon: 'compaction', label, live, failed: false }
  }
  const { attribution, guestName, text } = resolveUserMessagePresentation(message)
  if (attribution === 'agent' || attribution === 'automation') {
    const sender = message.linkedSender
    const thread = sender ? sender.environmentId && threadHref(sender.threadId, sender.environmentId)
      : threadHref(message.senderThreadId, environmentId)
    const title = message.linkedSender?.title?.trim()
      || say(attribution === 'agent' ? phrases.agent() : phrases.scheduledTask())
    return {
      kind: 'agent', ...base, text, ...paths(text), title, summary: firstLine(text), ...(thread ? { thread } : {}),
      ...(attribution === 'automation' ? { scheduled: true } : {}),
    }
  }
  const item = message.projectedItem?.item
  const { continuesSteer, groupedWithNext } = resolveUserMessageGrouping(message, spoken(previous), spoken(next))
  const badge = resolveUserMessageIntentBadge(message.inputIntent, resolveUserMessageDelivery({
    intent: message.inputIntent, status: item?.status, continuesSteer,
  }), say)
  const change = item?.['modelSwitch']
  const note = change ? resolveModelSwitchLabel(change, providers.catalog.providers) : null
  const files = message.attachments.map(({ name }) => name).filter(Boolean)
  const above = attribution === 't3code' ? say(phrases.sentByT3()) : guestName
  return {
    kind: 'user', ...base, text, ...paths(text), grouped: groupedWithNext,
    ...(badge?.label ? { badge: badge.label } : {}), ...(badge?.problemLabel ? { problem: badge.problemLabel } : {}),
    ...(above ? { above } : {}), ...(note ? { note } : {}), ...(files.length ? { files } : {}),
  }
}

/** What T3's feed says, one drawable row at a time. */
export const drawRows = (feed: readonly FeedEntry[], context: RowContext): SessionRow[] => {
  const { activeRun, providers, runs, words } = context
  const { say } = words
  const titles = threadFeedCompactionLabels(feed, say)
  return feed.flatMap((entry, index): SessionRow[] => {
    const { id } = entry
    switch (entry.type) {
      case 'message': return [messageRow(entry, context, feed[index - 1], feed[index + 1])]
      case 'sent-message': return [
        { kind: 'assistant', id, text: entry.text, ...context.paths(entry.text), at: '', done: true }]
      case 'thinking': return [{ kind: 'thinking', id, label: say(phrases.thinking()) }]
      case 'viewed-images':
        return [{
          kind: 'list', id, joined: entry.continuesWorkLog === true, rows: entry.images.map(({ path }) => ({
            kind: 'work', id: `${id}:${path}`, item: '', label: path.split(/[\\/]/).at(-1) ?? path, icon: 'image',
            failed: false, live: false, opens: false,
          })),
        }]
      case 'run-fold': {
        if (entry.agentsOnly) return [{
          kind: 'fold', id, run: '', label: '', open: false, opens: false, agents: entry.label,
        }]
        const { active = 0, total = 0 } = entry.expanded ? {} : entry.agents ?? {}
        const agents = active ? say(phrases.activeAgents(active)) : total ? say(phrases.agents(total)) : ''
        return [{
          kind: 'fold', id, run: entry.runId ?? '', label: entry.label, open: entry.expanded,
          opens: !entry.workingSince || entry.agents !== undefined,
          ...(entry.workingSince ? { since: entry.workingSince } : {}), ...(agents ? { agents } : {}),
          ...(entry.deferredWorkItemIds?.length ? { loads: deferredItems(entry, context.whole) } : {}),
        }]
      }
      case 'work-toggle': return [{
        kind: 'tools', id, group: entry.groupId, label: entry.summary, open: entry.expanded,
        icon: PRESENTED_ICONS[entry.summaryToolIcon ?? '']
          ?? (entry.toolSurface ? activityIcon(entry.toolSurface) : GROUP_ICONS[entry.summaryKind] ?? 'hammer'),
        failed: entry.hasFailure === true, live: entry.shimmer === true,
        ...(entry.thought ? { thought: entry.thought } : {}),
      }]
      case 'activity-group': {
        const first = entry.activities[0]
        if (!first) return []
        const { item } = first.projectedItem
        const failed = item.status === 'failed'
        if (isContextHandoffActivityGroup(entry)) {
          const { from, to } = resolveHandoffEndpoints(item, runs)
          return [{
            kind: 'divider', id, icon: 'handoff', label: say(phrases.handoff()), live: false, failed,
            from: from.map((end) => providers.end(end)), to: providers.end(to),
          }]
        }
        if (isContextCompactionActivityGroup(entry)) {
          const live = item.status === 'running' && entry.runId !== null && entry.runId === activeRun
          const names = titles.get(id)
          const reason = failed ? textOf(item['summary']).trim() : ''
          return [{
            kind: 'divider', id, icon: failed ? 'failed' : 'compaction', live, failed,
            label: reason ? `${first.summary} · ${reason}` : live && names ? names.compacting
              : compactionLabel(item, first.summary, names?.title, words),
          }]
        }
        const rows = entry.activities.map((activity) => (
          activity.projectedItem.item.type === 'subagent'
            ? agentRow(activity.id, activity.projectedItem, context) : workRow(activity, context)))
        if (item.type === 'proposed_plan') return rows
        const thoughts = entry.activities.every((activity) => activity.projectedItem.item.type === 'reasoning')
        const toggle = entry.agentToggle
        return [{
          kind: 'list', id, joined: entry.continuesWorkLog === true,
          ...(first.groupedToolDetail ? { box: thoughts ? 'thoughts' : 'tools' } : {}),
          rows: toggle ? [...rows, {
            kind: 'more', id: `${id}:more`, group: toggle.groupId,
            label: say(toggle.expanded ? phrases.showLess() : phrases.showMore(toggle.count)),
          }] : rows,
        }]
      }
      // T3 draws these three in a web view, which Nessie's native screens do not have.
      case 'html-render': case 'home-widget': case 'mcp-app': return []
    }
  })
}
