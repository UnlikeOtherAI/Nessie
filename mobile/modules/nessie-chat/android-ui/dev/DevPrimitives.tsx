import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'

import { withOpacity } from '../../../../src/lib/ipad-native-chrome'
import { definitiveChatRefusal } from '../chat-http-error'
import { useChatForeground } from '../foreground'
import type { ChatSession } from '../session'
import { WorkspaceFrame, type Choice } from '../WorkspaceFrame'
import {
  ChatButton, colors, workspaceDivider, WorkspaceGroup, WorkspaceSheet, WorkspaceStatus, WorkspaceText,
} from '../WorkspacePrimitives'
import type { DevTone } from './devModel'
import { devText } from './devStrings'

export type Palette = Record<string, string>
export type DevAction = (id: string, value?: string) => void
type IconName = React.ComponentProps<typeof MaterialIcons>['name']

type DevCacheEntry = { generation: string; value: unknown; storedAt: number }
const DEV_CACHE_MAX = 128
const DEV_FRESH_MS = 3_000
const devMemoryCache = new Map<string, DevCacheEntry>()
const devInFlight = new Map<string, Promise<unknown>>()

const devCacheKey = (api: ChatSession, path: string) =>
  `${api.origin}\u001f${api.userId}\u001f${api.organizationId}\u001f${api.teamId}\u001f${path}`

const readDevMemory = (api: ChatSession, path: string | null): DevCacheEntry | undefined => {
  if (!path) return undefined
  const hit = devMemoryCache.get(devCacheKey(api, path))
  if (!hit || hit.generation !== api.generation) return undefined
  return hit
}

const writeDevMemory = (api: ChatSession, path: string, value: unknown): void => {
  const key = devCacheKey(api, path)
  devMemoryCache.delete(key)
  devMemoryCache.set(key, { generation: api.generation, value, storedAt: Date.now() })
  while (devMemoryCache.size > DEV_CACHE_MAX) {
    const oldest = devMemoryCache.keys().next().value
    if (oldest === undefined) break
    devMemoryCache.delete(oldest)
  }
}

const fetchDevDeduplicated = (api: ChatSession, path: string, forceNetwork: boolean): Promise<unknown> => {
  const key = devCacheKey(api, path)
  if (!forceNetwork) {
    const fresh = readDevMemory(api, path)
    if (fresh && Date.now() - fresh.storedAt < DEV_FRESH_MS) return Promise.resolve(fresh.value)
  }
  const existing = devInFlight.get(key)
  if (existing) return existing
  const pending = api.get(path, forceNetwork ? { cacheMode: 'force-network' } : undefined)
    .then(value => {
      writeDevMemory(api, path, value)
      return value
    })
    .catch(problem => {
      if (definitiveChatRefusal(problem)) devMemoryCache.delete(key)
      throw problem
    })
    .finally(() => {
      if (devInFlight.get(key) === pending) devInFlight.delete(key)
    })
  devInFlight.set(key, pending)
  return pending
}

/** Kick off a read in parallel before a child section mounts so sibling sections avoid waterfalls. */
export function prefetchDevRead(api: ChatSession, path: string): void {
  void fetchDevDeduplicated(api, path, false).catch(() => undefined)
}

/**
 * One read a screen follows: it keeps what it has while the next answer is on
 * its way, and reads again on its own while the screen is in front. A failed
 * re-read leaves what is already shown; only a first read that fails says so.
 * `every` says how long to wait before reading again, given the last answer;
 * null stops.
 */
export function useDevRead(
  api: ChatSession, path: string | null, every: (value: unknown) => number | null = () => 10_000,
  clearOnAccessLoss = false,
) {
  const [state, setState] = useState<{ path: string; value?: unknown; problem?: unknown } | undefined>(() => {
    const hit = readDevMemory(api, path)
    return path && hit ? { path, value: hit.value } : undefined
  })
  const [revision, setRevision] = useState(0)
  const foreground = useChatForeground()
  const wait = useRef(every)
  wait.current = every
  useEffect(() => {
    if (!path || !foreground) return undefined
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const cached = readDevMemory(api, path)
    if (cached) {
      setState(current => current?.path === path && current.value !== undefined
        ? current : { path, value: cached.value })
    } else {
      void api.get(path, { cacheMode: 'cache-only' }).then(diskValue => {
        if (!live || diskValue === undefined) return
        writeDevMemory(api, path, diskValue)
        setState(current => current?.path === path && current.value !== undefined
          ? current : { path, value: diskValue })
      }).catch(() => undefined)
    }
    let forceNetwork = revision > 0
    const read = async () => {
      let next: number | null = 10_000
      try {
        const value = await fetchDevDeduplicated(api, path, forceNetwork)
        if (!live) return
        setState({ path, value })
        next = wait.current(value)
      } catch (problem) {
        if (!live) return
        setState(current => current?.path === path && current.value !== undefined
          && !(clearOnAccessLoss && definitiveChatRefusal(problem)) ? current : { path, problem })
      }
      forceNetwork = true
      if (live && next !== null) timer = setTimeout(() => { void read() }, next)
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [api, path, foreground, revision, clearOnAccessLoss])
  const current = state?.path === path ? state : (path && readDevMemory(api, path)
    ? { path, value: readDevMemory(api, path)!.value } : undefined)
  return {
    value: current?.value, problem: current?.problem, loaded: current !== undefined,
    reload: () => setRevision(count => count + 1),
  }
}

/** `EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS`: the pace a computer uploads its load at. */
const LOAD_DEMAND_MS = 5_000

/**
 * A computer sends its load only while somebody reads its monitor. While a
 * list of machines is in front, this reads each one's monitor at the pace
 * computers upload, so the load the machines read carries stays fresh. What
 * the monitor answers is the page's to draw; here only the asking matters.
 */
export function useDevLoadDemand(api: ChatSession, machineIds: readonly string[]): void {
  const foreground = useChatForeground()
  const ids = machineIds.join(',')
  useEffect(() => {
    if (!foreground || !ids) return undefined
    const ask = () => {
      for (const id of ids.split(',')) {
        void api.get('/api/v1/executors/' + encodeURIComponent(id) + '/monitor').catch(() => undefined)
      }
    }
    ask()
    const timer = setInterval(ask, LOAD_DEMAND_MS)
    return () => clearInterval(timer)
  }, [api, foreground, ids])
}

/** A Dev page: its bar, then its content in one scroll that a pull reads again. */
export function DevScreen({ palette, action, title, trailing, menu, read, loadingProblem, children }: {
  palette: Palette; action: DevAction; title: string; trailing?: ReactNode; menu?: Choice[]
  read: { problem?: unknown; loaded: boolean; reload: () => void; value?: unknown }
  /** What a first read that failed says. */
  loadingProblem: string
  children: ReactNode
}) {
  const [pulling, setPulling] = useState(false)
  useEffect(() => { setPulling(false) }, [read.value, read.problem])
  const clearance = Math.max(0, Number(palette.clearance) || 0)
  return <WorkspaceFrame palette={palette} action={action} title={title} trailing={trailing} menu={menu}>
    <ScrollView testID="nessie.native.dev" keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: clearance + 24 }]}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); read.reload() }} />}>
      {read.problem !== undefined && read.value === undefined
        ? <WorkspaceStatus palette={palette} problem={new Error(loadingProblem)} retry={read.reload} />
        : !read.loaded ? <WorkspaceStatus palette={palette} pending /> : children}
    </ScrollView>
  </WorkspaceFrame>
}

/** A state in a word, coloured the way the web's pills are. */
export function DevPill({ palette, text, tone }: { palette: Palette; text: string; tone: DevTone }) {
  const theme = colors(palette)
  const tint = tone === 'info' ? theme.link : tone === 'warning' ? theme.warning : tone === 'accent' ? theme.accent
    : tone === 'danger' ? theme.danger : tone === 'success' ? theme.online : null
  return <View style={[styles.pill, tone === 'outline' && { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.divider }]}>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.pillFill,
      { backgroundColor: tint ?? theme.muted, opacity: tint ? 0.2 : 0.12 }]} />
    <Text style={[styles.pillText, { color: tint ? theme.ink : theme.muted }]}>{text}</Text>
  </View>
}

/** A group of rows under its name, with the short explanation the web puts under a section's title. */
export function DevSection({ palette, title, description, children }: {
  palette: Palette; title?: string; description?: string; children: ReactNode
}) {
  const theme = colors(palette)
  return <View style={styles.section}>
    {title ? <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.muted }]}>{title}</Text>
      : null}
    <WorkspaceGroup palette={palette}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.controlSurface }]} />
      {children}
    </WorkspaceGroup>
    {description ? <Text style={[styles.note, styles.sectionNote, { color: theme.muted }]}>{description}</Text> : null}
  </View>
}

export function DevNote({ palette, text, danger }: { palette: Palette; text: string; danger?: boolean }) {
  const theme = colors(palette)
  return <Text accessibilityLiveRegion={danger ? 'polite' : undefined}
    style={[styles.note, styles.cell, { color: danger ? theme.danger : theme.muted }]}>{text}</Text>
}

/** A row's own content with the group's divider and padding. */
export function DevCell({ palette, children, tint }: { palette: Palette; children: ReactNode; tint?: string }) {
  return <View style={[styles.cell, workspaceDivider(palette), tint ? { backgroundColor: tint } : null]}>
    {children}
  </View>
}

/** A row that goes somewhere: its content, then a disclosure mark. */
export function DevLinkRow({ palette, onPress, children, testID, label }: {
  palette: Palette; onPress: () => void; children: ReactNode; testID?: string; label?: string
}) {
  const theme = colors(palette)
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID} onPress={onPress}
    android_ripple={{ color: theme.controlPressed }} style={[styles.cell, styles.linkRow, workspaceDivider(palette)]}>
    <View style={styles.fill}>{children}</View>
    <MaterialIcons name="chevron-right" size={20} color={theme.muted} />
  </Pressable>
}

/** The page's tabs: one is shown, the others are pressed to go there. */
export function DevSegments({ palette, label, options, value, onChange }: {
  palette: Palette; label: string; options: ReadonlyArray<{ id: string; label: string }>
  value: string; onChange: (id: string) => void
}) {
  const theme = colors(palette)
  return <View accessibilityRole="tablist" accessibilityLabel={label}
    style={[styles.segments, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
    {options.map(option => {
      const selected = option.id === value
      return <Pressable key={option.id} accessibilityRole="tab" accessibilityState={{ selected }}
        onPress={() => { if (!selected) onChange(option.id) }} android_ripple={{ color: theme.controlPressed }}
        style={[styles.segment, selected && { backgroundColor: theme.selection }]}>
        <Text numberOfLines={1} style={[styles.segmentText, { color: theme.ink }, selected && styles.bold]}>
          {option.label}
        </Text>
      </Pressable>
    })}
  </View>
}

/** A setting with one value out of a few: the row shows it, and pressing it lists the choices. */
export function DevChoiceRow({ palette, label, options, value, onChange, disabled }: {
  palette: Palette; label: string; options: ReadonlyArray<{ id: string; label: string }>
  value: string; onChange: (id: string) => void; disabled?: boolean
}) {
  const theme = colors(palette)
  const [open, setOpen] = useState(false)
  const current = options.find(option => option.id === value)?.label ?? ''
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${current}`} accessibilityState={{ disabled }}
      disabled={disabled} onPress={() => setOpen(true)} android_ripple={{ color: theme.controlPressed }}
      style={[styles.cell, styles.linkRow, workspaceDivider(palette), disabled && styles.disabled]}>
      <Text style={[styles.body, styles.fill, { color: theme.ink }]}>{label}</Text>
      <Text numberOfLines={1} style={[styles.body, styles.choiceValue, { color: theme.muted }]}>{current}</Text>
      <MaterialIcons name="unfold-more" size={18} color={theme.muted} />
    </Pressable>
    {open && <WorkspaceSheet palette={palette} title={label} onClose={() => setOpen(false)}>
      <WorkspaceGroup palette={palette}>
        {options.map(option => <ChatButton key={option.id} palette={palette} title={option.label} row
          selected={option.id === value}
          onPress={() => { setOpen(false); if (option.id !== value) onChange(option.id) }} />)}
      </WorkspaceGroup>
    </WorkspaceSheet>}
  </>
}

/** A switch that saves when it is pressed, with the hint the web puts under its label. */
export function DevSwitchRow({ palette, label, hint, value, onChange, disabled, testID }: {
  palette: Palette; label: string; hint?: string; value: boolean; onChange: (value: boolean) => void
  disabled?: boolean; testID?: string
}) {
  const theme = colors(palette)
  return <View style={[styles.cell, styles.linkRow, workspaceDivider(palette)]}>
    <View style={styles.fill}>
      <Text style={[styles.body, { color: theme.ink }]}>{label}</Text>
      {hint ? <Text style={[styles.note, { color: theme.muted }]}>{hint}</Text> : null}
    </View>
    <Switch accessibilityLabel={label} testID={testID} value={value} onValueChange={onChange} disabled={disabled}
      thumbColor={value ? theme.accent : theme.muted} trackColor={{ true: theme.selection, false: theme.divider }} />
  </View>
}

export function DevIcon({ palette, name }: { palette: Palette; name: IconName }) {
  return <MaterialIcons name={name} size={22} color={colors(palette).muted} />
}

/** Dev before the reader can reach any computer: what it shows, and the way to connect one. */
export function DevDoorway({ palette, navigate }: { palette: Palette; navigate: (path: string) => void }) {
  const place = [devText(palette, 'shell.navigation.admin'), devText(palette, 'shell.adminNav.adminNavigation.groups.computers')]
  return <View style={styles.doorway}>
    <DevIcon palette={palette} name="computer" />
    <WorkspaceText palette={palette} heading>{devText(palette, 'doorway.title')}</WorkspaceText>
    <WorkspaceText palette={palette} muted>{devText(palette, 'doorway.body')}</WorkspaceText>
    {/* The button names the place, so a person knows they are leaving Dev. */}
    <ChatButton palette={palette} emphasis title={devText(palette, 'common.setupDoorway.action', { place: place.join(' › ') })}
      onPress={() => navigate('/admin/computers')} />
  </View>
}

/** The wash behind a notice that needs somebody: a waiting session, a paused machine. */
export const noticeTint = (palette: Palette): string => withOpacity(colors(palette).warning, 0.14)

export const devStyles = StyleSheet.create({
  body: { fontSize: 16 },
  meta: { fontSize: 13 },
  title: { fontSize: 17, fontWeight: '600' },
  strip: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  stack: { gap: 4 },
})

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '600' },
  body: { fontSize: 16 },
  disabled: { opacity: 0.52 },
  content: { padding: 16, gap: 20 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', paddingHorizontal: 4 },
  sectionNote: { paddingHorizontal: 4 },
  note: { fontSize: 13, lineHeight: 18 },
  cell: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  choiceValue: { maxWidth: '55%', textAlign: 'right' },
  pill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  pillFill: { borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '500' },
  segments: { flexDirection: 'row', borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  segmentText: { fontSize: 14 },
  doorway: { gap: 12, paddingVertical: 8 },
})
