import { useEffect, useState } from 'react'
import { FlatList, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'

import type { ChatSession } from '../session'
import { WorkspaceFrame } from '../WorkspaceFrame'
import {
  ChatButton, colors, workspaceDivider, WorkspaceIconButton, WorkspaceStatus,
} from '../WorkspacePrimitives'
import {
  availabilityText, dateTime, inUseText, loadText, machineGroup, record, records, sessionLabel, sessionTone, text,
  type ChatRecord,
} from './devModel'
import {
  DevCell, DevChoiceRow, DevDoorway, DevIcon, DevLinkRow, DevNote, DevPill, DevScreen, DevSection, DevSegments,
  devStyles, prefetchDevRead, useDevLoadDemand, useDevRead, type DevAction, type Palette,
} from './DevPrimitives'
import { devMachinePath } from './devRoutes'
import { devText, devWord } from './devStrings'

type Props = { api: ChatSession; palette: Palette; action: DevAction }
const GROUPS = ['team', 'own', 'shared'] as const
const osIcon = (os: string) =>
  os === 'macos' ? 'laptop-mac' as const : os === 'windows' ? 'desktop-windows' as const
    : os === 'linux' ? 'dns' as const : 'computer' as const

/**
 * The machines the team develops on. Capacity answers "where can work go now":
 * team machines first, then the reader's own computers, then ones lent to
 * them, each with its sessions in use, what it takes and why not. Live load is
 * the page's monitor.
 */
export function AndroidDevMachines({ api, palette, action }: Props) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  useEffect(() => {
    prefetchDevRead(api, '/api/v1/executors/dev/environments')
  }, [api])
  const read = useDevRead(api, '/api/v1/executors/dev/machines')
  const machines = records(record(read.value).machines)
  useDevLoadDemand(api, machines.map(machine => text(machine.id)))
  const navigate = (path: string) => action('navigate', path)
  return <DevScreen palette={palette} action={action} title={t('machines.title')} read={read}
    loadingProblem={t('machines.loadError')}>
    <DevSegments palette={palette} label={t('machines.views')} value="capacity"
      onChange={view => navigate('/dev/machines?view=' + view)}
      options={[{ id: 'capacity', label: t('machines.view.capacity') }, { id: 'monitor', label: t('machines.view.monitor') },
        { id: 'builds', label: t('machines.columns.builds') }]} />
    {machines.length === 0 ? <DevDoorway palette={palette} navigate={navigate} /> : <>
      {GROUPS.map(group => {
        const rows = machines.filter(machine => machineGroup(machine) === group)
        if (!rows.length && group !== 'team') return null
        return <DevSection key={group} palette={palette} title={t('machines.group.' + group + '.title')}
          description={t('machines.group.' + group + '.description')}>
          {rows.length === 0 ? <DevNote palette={palette} text={t('machines.group.team.none')} /> : null}
          {rows.map(machine => <DevLinkRow key={text(machine.id)} palette={palette} testID="nessie.native.dev.machine"
            onPress={() => navigate(devMachinePath(text(machine.id)))}>
            <View style={styles.machine}>
              <DevIcon palette={palette} name={osIcon(text(machine.os))} />
              <View style={[devStyles.stack, styles.fill]}>
                <Text style={[devStyles.title, { color: theme.ink }]}>{text(machine.label)}</Text>
                {machine.pause ? <DevPill palette={palette} text={t('pauseAll.pill')} tone="warning" /> : null}
                <Text style={[devStyles.meta, { color: theme.muted }]}>
                  {inUseText(palette, machine.sessions) + ' · '
                    + availabilityText(palette, record(record(machine.now).sessions), t('machines.takingWork'))}
                </Text>
                <Text style={[devStyles.meta, { color: theme.muted }]}>{loadText(palette, machine)}</Text>
              </View>
            </View>
          </DevLinkRow>)}
        </DevSection>
      })}
      <Environments api={api} palette={palette} machines={machines} navigate={navigate} />
    </>}
  </DevScreen>
}

/**
 * T3 Code on each developer's machine, as Dev knows it: whether it answers,
 * which computer it runs on (so that computer's hours, limit and pause apply
 * to its sessions) and which agents its owner lets work through it. Connecting
 * T3 Code itself belongs to Admin › Apps and connections; this is the doorway.
 */
function Environments({ api, palette, machines, navigate }: {
  api: ChatSession; palette: Palette; machines: ChatRecord[]; navigate: (path: string) => void
}) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const read = useDevRead(api, '/api/v1/executors/dev/environments', () => null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const rows = records(record(read.value).environments)
  const unregistered = records(record(read.value).unregistered)
  // An environment can only be said to run on a computer its owner can see.
  const own = machines.filter(machine => record(machine.viewer).owns === true)
  const write = (path: string, method: string, body: unknown) => {
    if (pending) return
    setPending(true)
    setFailed(false)
    void api.request(path, method, body).then(read.reload, () => setFailed(true)).finally(() => setPending(false))
  }
  return <DevSection palette={palette} title={t('t3.title')} description={t('t3.description')}>
    {read.problem !== undefined && read.value === undefined
      ? <WorkspaceStatus palette={palette} problem={new Error(t('t3.loadError'))} retry={read.reload} />
      : !read.loaded ? <WorkspaceStatus palette={palette} pending /> : <>
        {unregistered.map(app => <DevCell key={text(app.instanceId)} palette={palette}>
          <Text style={[devStyles.body, { color: theme.ink }]}>{t('t3.unregistered', { name: text(app.label) })}</Text>
          <ChatButton palette={palette} title={t('t3.useForDev')} disabled={pending}
            onPress={() => write('/api/v1/executors/dev/environments', 'POST', { instanceId: text(app.instanceId), machineId: null })} />
        </DevCell>)}
        {failed ? <DevNote palette={palette} danger text={t('t3.saveError')} /> : null}
        {rows.length === 0 && unregistered.length === 0 ? <DevNote palette={palette} text={t('t3.none')} /> : null}
        {rows.map(row => {
          const state = text(row.state)
          const agents = records(row.agents).map(agent => text(agent.name))
          return <View key={text(row.id)}>
            <DevCell palette={palette}>
              <Text style={[devStyles.title, { color: theme.ink }]}>{text(row.label)}</Text>
              <Text style={[devStyles.meta, { color: theme.muted }]}>
                {agents.length ? t('t3.agents', { names: agents.join(', ') }) : t('t3.noAgents')}
              </Text>
              <View style={devStyles.strip}>
                <DevPill palette={palette} text={devWord(palette, 't3.state', state)}
                  tone={state === 'connected' ? 'success' : state === 'unreachable' ? 'warning' : 'danger'} />
                {state !== 'connected'
                  ? <Text style={[devStyles.meta, { color: theme.muted }]}>{devWord(palette, 't3.remedy', state)}</Text> : null}
              </View>
            </DevCell>
            <DevChoiceRow palette={palette} label={t('t3.columns.runsOn')} value={text(row.machineId)}
              disabled={pending || row.viewerOwns !== true}
              onChange={machineId => write('/api/v1/executors/dev/environments/' + encodeURIComponent(text(row.id)), 'PATCH',
                { machineId: machineId || null })}
              options={[{ id: '', label: t('t3.notSet') },
                ...(row.viewerOwns === true ? own : machines.filter(machine => machine.id === row.machineId))
                  .map(machine => ({ id: text(machine.id), label: text(machine.label) }))]} />
          </View>
        })}
      </>}
    <ChatButton palette={palette} row disclosure title={t('t3.connect')}
      onPress={() => navigate('/admin/apps?app=t3-code')} />
  </DevSection>
}

/**
 * What one T3 Code session did for its ticket, oldest first: the instructions
 * it was given, what the agent said, and each command or tool with how it
 * ended. Read-only: answering or steering a session happens in T3 Code.
 */
export function AndroidDevSessionLog({ api, palette, action, sessionId }: Props & { sessionId: string }) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const path = '/api/v1/executors/dev/sessions/' + encodeURIComponent(sessionId) + '/log'
  // A thread that works is read again quickly; a settled one is read once.
  const log = useDevRead(api, path, value =>
    ['working', 'starting', 'waiting'].includes(text(record(record(value).session).state)) ? 4_000 : null)
  // Earlier pages a person asked for, kept while the newest page re-reads itself.
  const [older, setOlder] = useState<{ entries: ChatRecord[]; cursor: string } | null>(null)
  const [olderPending, setOlderPending] = useState(false)
  const [olderFailed, setOlderFailed] = useState(false)
  const data = record(log.value)
  const session = record(data.session)
  const cursor = older ? older.cursor : text(data.olderCursor)
  const entries = [...(older?.entries ?? []), ...records(data.entries)]
  const openUrl = text(session.openUrl)
  const loadOlder = () => {
    if (!cursor || olderPending) return
    setOlderPending(true)
    setOlderFailed(false)
    void api.get(path + '?before=' + encodeURIComponent(cursor)).then(page => setOlder(current => ({
      entries: [...records(record(page).entries), ...(current?.entries ?? [])], cursor: text(record(page).olderCursor),
    })), () => setOlderFailed(true)).finally(() => setOlderPending(false))
  }
  const clearance = Math.max(0, Number(palette.clearance) || 0)
  return <WorkspaceFrame palette={palette} action={action} title={text(session.title) || t('log.title')}
    trailing={openUrl.startsWith('https://') ? <WorkspaceIconButton palette={palette} rail name="open-in-new"
      title={t('ticket.openInT3')} onPress={() => { void Linking.openURL(openUrl).catch(() => undefined) }} /> : undefined}>
    <FlatList testID="nessie.native.dev" data={log.value === undefined ? [] : entries}
      keyExtractor={(entry, index) => text(entry.id) || String(index)}
      contentContainerStyle={{ paddingBottom: clearance + 24 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={log.reload} />}
      ListHeaderComponent={log.problem !== undefined && log.value === undefined
        ? <WorkspaceStatus palette={palette} problem={new Error(t('log.loadError'))} retry={log.reload} />
        : !log.loaded ? <WorkspaceStatus palette={palette} pending /> : <View style={styles.logHeader}>
          <View style={devStyles.strip}>
            <DevPill palette={palette} text={sessionLabel(palette, session)} tone={sessionTone(text(session.state))} />
            <Text style={[devStyles.meta, { color: theme.muted }]}>
              {[devWord(palette, 'sessionRole', text(session.role)), text(record(session.machine).label),
                text(session.model)].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Text style={[devStyles.meta, { color: theme.muted }]}>{t('log.readOnly')}</Text>
          {cursor ? <ChatButton palette={palette} title={t('log.earlier')} disabled={olderPending} onPress={loadOlder} /> : null}
          {olderFailed ? <DevNote palette={palette} danger text={t('log.loadError')} /> : null}
          {entries.length === 0 ? <Text style={[devStyles.body, { color: theme.muted }]}>{t('log.empty')}</Text> : null}
        </View>}
      renderItem={({ item }) => <LogEntry palette={palette} entry={item} />} />
  </WorkspaceFrame>
}

function LogEntry({ palette, entry }: { palette: Palette; entry: ChatRecord }) {
  const theme = colors(palette)
  const [open, setOpen] = useState(false)
  const kind = text(entry.kind)
  const when = dateTime(entry.at, palette.language)
  if (kind === 'status') {
    return <Text style={[devStyles.meta, styles.logRow, { color: theme.muted }]}>
      {[when, text(entry.text)].filter(Boolean).join(' · ')}
    </Text>
  }
  const tool = record(entry.tool)
  const status = text(tool.status)
  return <View style={[styles.logRow, devStyles.stack, workspaceDivider(palette)]}>
    <View style={devStyles.strip}>
      <Text numberOfLines={1} style={[devStyles.meta, styles.bold, { color: theme.ink }]}>
        {kind === 'tool' && text(tool.name) ? text(tool.name) : devWord(palette, 'log.kind', kind)}
      </Text>
      {status ? <DevPill palette={palette} text={devWord(palette, 'log.tool', status)}
        tone={status === 'failed' ? 'danger' : status === 'succeeded' ? 'success' : 'info'} /> : null}
      <Text style={[devStyles.meta, { color: theme.muted }]}>
        {[when, entry.truncated === true ? devText(palette, 'log.shortened') : ''].filter(Boolean).join(' · ')}
      </Text>
    </View>
    {text(entry.text)
      ? <Text selectable style={[devStyles.body, { color: theme.ink }]}>{text(entry.text)}</Text> : null}
    {text(tool.output) ? <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
        android_ripple={{ color: theme.controlPressed }} style={styles.output}>
        <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={20} color={theme.muted} />
        <Text style={[devStyles.body, { color: theme.muted }]}>{devText(palette, 'log.output')}</Text>
      </Pressable>
      {open ? <Text selectable style={[styles.outputText, { color: theme.ink, backgroundColor: theme.controlSurface }]}>
        {text(tool.output)}
      </Text> : null}
    </> : null}
  </View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '600' },
  machine: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  logHeader: { padding: 16, gap: 10 },
  logRow: { paddingHorizontal: 16, paddingVertical: 10 },
  output: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  outputText: { fontFamily: 'monospace', fontSize: 12, padding: 10, borderRadius: 8 },
})
