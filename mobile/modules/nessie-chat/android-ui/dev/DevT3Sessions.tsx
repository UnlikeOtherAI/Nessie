import { useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import type { ChatSession } from '../session'
import { colors } from '../WorkspacePrimitives'
import { record, records, text, number, type ChatRecord } from './devModel'
import { DevCell, DevSection, useDevRead, type Palette } from './DevPrimitives'

export type NativeT3SessionItem = {
  id: string
  title: string
  machine: string
  updatedAt: string
  activityAt: string
  section: string
  status: string
  workingStartedAt?: string
  projectMonogram: string
  projectColor: string
  projectEmoji?: string
  isScratch: boolean
  provider: string
  model: string
  pullRequestCount: number
  sourceLabel?: string
  openUrl?: string
  watchPath?: string
}

const BADGE_COLORS: Record<string, { bg: string; fg: string }> = {
  gray: { bg: 'rgba(107,114,128,0.22)', fg: '#9ca3af' },
  red: { bg: 'rgba(239,68,68,0.22)', fg: '#f87171' },
  orange: { bg: 'rgba(249,115,22,0.22)', fg: '#fb923c' },
  amber: { bg: 'rgba(245,158,11,0.22)', fg: '#fbbf24' },
  yellow: { bg: 'rgba(234,179,8,0.22)', fg: '#facc15' },
  lime: { bg: 'rgba(132,204,22,0.22)', fg: '#a3e635' },
  green: { bg: 'rgba(34,197,94,0.22)', fg: '#4ade80' },
  emerald: { bg: 'rgba(16,185,129,0.22)', fg: '#34d399' },
  teal: { bg: 'rgba(20,184,166,0.22)', fg: '#2dd4bf' },
  cyan: { bg: 'rgba(6,182,212,0.22)', fg: '#22d3ee' },
  sky: { bg: 'rgba(14,165,233,0.22)', fg: '#38bdf8' },
  blue: { bg: 'rgba(59,130,246,0.22)', fg: '#60a5fa' },
  indigo: { bg: 'rgba(99,102,241,0.22)', fg: '#818cf8' },
  violet: { bg: 'rgba(139,92,246,0.22)', fg: '#a78bfa' },
  purple: { bg: 'rgba(168,85,247,0.22)', fg: '#c084fc' },
  fuchsia: { bg: 'rgba(217,70,239,0.22)', fg: '#e879f9' },
  pink: { bg: 'rgba(236,72,153,0.22)', fg: '#f472b6' },
  rose: { bg: 'rgba(244,63,94,0.22)', fg: '#fb7185' },
}

const STATUS_STYLE: Record<string, { label: string; color: string }> = {
  approval: { label: 'Approval', color: '#f59e0b' },
  input: { label: 'Input', color: '#818cf8' },
  action: { label: 'Needs you', color: '#818cf8' },
  request: { label: 'Request', color: '#e879f9' },
  preparing: { label: 'Setting up', color: '#38bdf8' },
  working: { label: 'Working', color: '#38bdf8' },
  waiting: { label: 'Waiting', color: '#9ca3af' },
  failed: { label: 'Failed', color: '#f87171' },
  limited: { label: 'Limited', color: '#f59e0b' },
  done: { label: 'Done', color: '#34d399' },
  woke: { label: 'Woke', color: '#38bdf8' },
}

const threadUrl = (envId: string, threadId: string) =>
  'https://app.t3.codes/threads/' + encodeURIComponent(envId) + '/' + encodeURIComponent(threadId).replaceAll('.', '%2E')

const compactTime = (iso: string): string => {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return 'now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hrs = Math.floor(min / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d`
  const weeks = Math.floor(days / 7)
  return weeks < 5 ? `${weeks}w` : `${Math.max(1, Math.floor(days / 30))}mo`
}

export function collectNativeT3Sessions(lists: ChatRecord[]): NativeT3SessionItem[] {
  const combined: NativeT3SessionItem[] = []
  for (const list of lists) {
    if (list.enabled !== true || list.available !== true || list.serviceOnly === true) continue
    const snapshot = record(list.snapshot)
    const envId = text(snapshot.environmentId)
    if (!envId) continue
    const executorId = text(list.executorId)
    const machine = text(list.label)
    for (const row of records(snapshot.rows)) {
      const id = text(row.id)
      const running = row.running === true
      const icon = record(row.projectIcon)
      const url = threadUrl(envId, id)
      const watchPath = executorId
        ? `/dev/t3/${encodeURIComponent(executorId)}/${encodeURIComponent(id)}`
        : undefined
      combined.push({
        id: url,
        title: text(row.title) || 'Untitled session',
        machine,
        updatedAt: text(row.updatedAt),
        activityAt: text(row.activityAt) || text(row.updatedAt),
        section: text(row.section) || (running ? 'working' : 'active'),
        status: text(row.status) || (running ? 'working' : 'ready'),
        workingStartedAt: text(row.workingStartedAt) || undefined,
        projectMonogram: text(row.projectMonogram) || 'T3',
        projectColor: text(row.projectColor) || 'sky',
        projectEmoji: text(icon.kind) === 'emoji' ? text(icon.emoji) : undefined,
        isScratch: row.isScratch === true || (text(icon.kind) === 'lucide' && text(icon.name) === 'message-square-dashed'),
        provider: text(row.provider),
        model: text(row.model),
        pullRequestCount: number(row.pullRequestCount),
        openUrl: url,
        watchPath,
      })
    }
  }
  combined.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id))
  const seen = new Set<string>()
  return combined.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

function nativeOtherToItems(other: ChatRecord[], includeSource: boolean): NativeT3SessionItem[] {
  return other.map(session => {
    const source = text(session.source)
    const state = text(session.state)
    const waitingKind = text(record(session.waiting).kind)
    const status = waitingKind === 'approval' ? 'approval'
      : waitingKind ? 'input'
        : state === 'starting' || state === 'working' ? 'working'
          : state === 'failed' ? 'failed' : 'ready'
    return {
      id: `native:${source}:${text(session.id)}`,
      title: text(session.title),
      machine: text(record(session.machine).label),
      updatedAt: text(session.updatedAt),
      activityAt: text(session.updatedAt),
      section: status === 'working' ? 'working' : 'active',
      status,
      workingStartedAt: text(session.startedAt) || undefined,
      projectMonogram: source === 't3' ? 'T3' : source === 'claude' ? 'CL' : 'CX',
      projectColor: source === 't3' ? 'sky' : source === 'claude' ? 'orange' : 'emerald',
      isScratch: false,
      provider: text(session.provider) || source,
      model: text(session.model),
      pullRequestCount: 0,
      sourceLabel: includeSource ? source : undefined,
      openUrl: text(session.openUrl) || undefined,
      watchPath: text(session.watchPath) || undefined,
    }
  })
}

const providerBadge = (provider: string): string => {
  const key = provider.toLowerCase()
  if (key.includes('antigravity') || key.includes('gemini')) return 'AG'
  if (key.includes('claude')) return 'CL'
  if (key.includes('acp')) return 'ACP'
  if (key.includes('terminal')) return 'SH'
  return 'AI'
}

function T3Row({ palette, item, slim, onOpen }: {
  palette: Palette; item: NativeT3SessionItem; slim?: boolean; onOpen: () => void
}) {
  const theme = colors(palette)
  const badge = BADGE_COLORS[item.projectColor] ?? BADGE_COLORS.sky
  const isWorking = item.status === 'working' || item.status === 'preparing' || item.status === 'waiting'
  const statusInfo = !slim ? STATUS_STYLE[item.status] : undefined
  const duration = item.status === 'working' && item.workingStartedAt ? compactTime(item.workingStartedAt) : ''
  const rel = compactTime(item.activityAt)

  return (
    <Pressable onPress={onOpen}>
      <DevCell palette={palette}>
        {slim ? (
          <View style={styles.topLine}>
            <View style={[styles.badge, { backgroundColor: badge.bg, opacity: 0.7 }]}>
              <Text style={[styles.badgeText, { color: badge.fg }]}>
                {item.isScratch ? '💬' : item.projectEmoji ?? item.projectMonogram.slice(0, 2).toUpperCase()}
              </Text>
            </View>
            <Text numberOfLines={1} style={[styles.slimTitle, { color: theme.muted }]}>{item.title}</Text>
            <Text style={[styles.time, { color: theme.muted }]}>{rel}</Text>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.topLine}>
              <View style={[styles.badge, { backgroundColor: badge.bg, opacity: isWorking ? 0.65 : 1 }]}>
                <Text style={[styles.badgeText, { color: badge.fg }]}>
                  {item.isScratch ? '💬' : item.projectEmoji ?? item.projectMonogram.slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <Text numberOfLines={1} style={[styles.title, { color: theme.ink, opacity: isWorking ? 0.6 : 1 }]}>
                {item.title}
              </Text>
              {statusInfo ? (
                <Text style={[styles.status, { color: statusInfo.color }]}>
                  {statusInfo.label}{duration ? ` ${duration}` : ''}
                </Text>
              ) : (
                <Text style={[styles.time, { color: theme.muted }]}>{rel}</Text>
              )}
            </View>
            <View style={styles.metaLine}>
              <Text numberOfLines={1} style={[styles.meta, { color: theme.muted }]}>
                {item.sourceLabel ? `${item.machine} · ${item.sourceLabel}` : item.machine}
              </Text>
              <View style={styles.trailing}>
                {item.pullRequestCount > 0 ? (
                  <Text style={styles.pr}>+{item.pullRequestCount}</Text>
                ) : null}
                <Text style={[styles.provider, { color: theme.muted }]}>{providerBadge(item.provider)}</Text>
              </View>
            </View>
          </View>
        )}
      </DevCell>
    </Pressable>
  )
}

export function AndroidDevLocalT3Sections({ api, palette, other, navigate }: {
  api: ChatSession; palette: Palette; other: ChatRecord[]; navigate: (path: string) => void
}) {
  const localT3 = useDevRead(api, '/api/v1/executors/dev/machines/t3-sessions', value =>
    records(value).some(list => list.enabled && list.available && !list.snapshot) ? 3_000 : 10_000, true)
  const [workingOpen, setWorkingOpen] = useState(true)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [settledOpen, setSettledOpen] = useState(true)
  const [settledLimit, setSettledLimit] = useState(25)
  const t3Items = collectNativeT3Sessions(records(localT3.value))
  const hasMultiple = t3Items.length > 0 && other.length > 0

  const openItem = (item: NativeT3SessionItem) => {
    if (item.watchPath) navigate(item.watchPath)
    else if (item.openUrl?.startsWith('https://')) void Linking.openURL(item.openUrl).catch(() => undefined)
  }

  if (hasMultiple) {
    const all = [
      ...t3Items.map(item => ({ ...item, sourceLabel: 'T3 Code' })),
      ...nativeOtherToItems(other, true),
    ].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    return (
      <DevSection palette={palette}>
        {all.map(item => <T3Row key={item.id} palette={palette} item={item} onOpen={() => openItem(item)} />)}
      </DevSection>
    )
  }

  if (t3Items.length > 0) {
    const active = t3Items.filter(item => item.section === 'pinned' || item.section === 'active')
    const working = t3Items.filter(item => item.section === 'working')
    const snoozed = t3Items.filter(item => item.section === 'snoozed')
    const settled = t3Items.filter(item => item.section === 'settled')
    const theme = colors(palette)
    return (
      <>
        {active.length > 0 ? (
          <DevSection palette={palette}>
            {active.map(item => <T3Row key={item.id} palette={palette} item={item} onOpen={() => openItem(item)} />)}
          </DevSection>
        ) : null}
        {working.length > 0 ? (
          <DevSection palette={palette}>
            <Pressable
              onPress={() => setWorkingOpen(v => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: workingOpen }}
              style={styles.shelfHeader}
            >
              <Text style={[styles.shelfTitle, { color: theme.muted }]}>Working</Text>
              <Text style={[styles.shelfCount, { color: theme.muted }]}>
                {working.length} {workingOpen ? '▾' : '▸'}
              </Text>
            </Pressable>
            {workingOpen ? working.map(item => (
              <T3Row key={item.id} palette={palette} item={item} onOpen={() => openItem(item)} />
            )) : null}
          </DevSection>
        ) : null}
        {snoozed.length > 0 ? (
          <DevSection palette={palette}>
            <Pressable
              onPress={() => setSnoozedOpen(v => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: snoozedOpen }}
              style={styles.shelfHeader}
            >
              <Text style={[styles.shelfTitle, { color: theme.muted }]}>Snoozed</Text>
              <Text style={[styles.shelfCount, { color: theme.muted }]}>
                {snoozed.length} {snoozedOpen ? '▾' : '▸'}
              </Text>
            </Pressable>
            {snoozedOpen ? snoozed.map(item => (
              <T3Row key={item.id} palette={palette} item={item} onOpen={() => openItem(item)} />
            )) : null}
          </DevSection>
        ) : null}
        {settled.length > 0 ? (
          <DevSection palette={palette}>
            <Pressable
              onPress={() => setSettledOpen(v => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: settledOpen }}
              style={styles.shelfHeader}
            >
              <Text style={[styles.shelfTitle, { color: theme.muted }]}>Settled</Text>
              <Text style={[styles.shelfCount, { color: theme.muted }]}>
                {settled.length} {settledOpen ? '▾' : '▸'}
              </Text>
            </Pressable>
            {settledOpen ? settled.slice(0, settledLimit).map(item => (
              <T3Row key={item.id} palette={palette} item={item} slim onOpen={() => openItem(item)} />
            )) : null}
            {settledOpen && settled.length > settledLimit ? (
              <Pressable onPress={() => setSettledLimit(n => n + 25)} style={styles.showMore}>
                <Text style={{ color: theme.link, fontSize: 13 }}>
                  Show more ({settled.length - settledLimit} left)
                </Text>
              </Pressable>
            ) : null}
          </DevSection>
        ) : null}
      </>
    )
  }

  if (other.length > 0) {
    const native = nativeOtherToItems(other, false)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    return (
      <DevSection palette={palette}>
        {native.map(item => <T3Row key={item.id} palette={palette} item={item} onOpen={() => openItem(item)} />)}
      </DevSection>
    )
  }

  return null
}

const styles = StyleSheet.create({
  card: { gap: 4 },
  topLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  metaLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 32, gap: 8 },
  badge: { width: 22, height: 22, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10, fontWeight: '700' },
  title: { flex: 1, fontSize: 14, fontWeight: '500' },
  slimTitle: { flex: 1, fontSize: 14 },
  status: { fontSize: 12, fontWeight: '600' },
  time: { fontSize: 12 },
  meta: { flex: 1, fontSize: 12 },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pr: { fontSize: 12, fontWeight: '600', color: '#34d399' },
  provider: { fontSize: 11, fontWeight: '600' },
  shelfHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  shelfTitle: { fontSize: 12, fontWeight: '600' },
  shelfCount: { fontSize: 12 },
  showMore: { paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
})
