import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'

import type { ChatSession } from '../session'
import { chatText } from '../strings'
import {
  ChatButton, colors, workspaceDivider, WorkspaceGroup, WorkspaceIconButton, WorkspaceInput, WorkspaceSheet,
} from '../WorkspacePrimitives'
import {
  defaultWeek, MAX_SESSIONS_LIMIT, parseSettings, pauseText, pauseUntil, record, records, settingsValid, text,
  usageJson, WEEK_DAYS, type ChatRecord, type DevSettings, type HoursMode, type UseSetting, type WeekHours,
} from './devModel'
import {
  DevCell, DevChoiceRow, DevNote, DevScreen, DevSection, DevSegments, DevSwitchRow, devStyles, noticeTint,
  useDevRead, type DevAction, type Palette,
} from './DevPrimitives'
import { devMachinePath } from './devRoutes'
import { devText } from './devStrings'

type Props = { api: ChatSession; palette: Palette; action: DevAction; machineId: string }

/** The zone this device keeps time in; UTC when the engine cannot say. */
const deviceTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

/** Monday first, in the language the app speaks. Monday 5 January 2026 and the six days after it. */
const weekdayNames = (language: string | undefined): string[] => WEEK_DAYS.map((day, index) => {
  const date = new Date(2026, 0, 5 + index)
  try { return new Intl.DateTimeFormat(language, { weekday: 'long' }).format(date) } catch { return day }
})

/**
 * One machine: whether all its work is paused, and what it may be used for and
 * when. Its live load and its own sessions are the page's tabs; they open there.
 */
export function AndroidDevMachine({ api, palette, action, machineId }: Props) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const read = useDevRead(api, '/api/v1/executors/dev/machines')
  const machine = records(record(read.value).machines).find(row => row.id === machineId)
  const [pausing, setPausing] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const canManage = record(machine?.viewer).canManage === true
  const pausePath = '/api/v1/executors/' + encodeURIComponent(machineId) + '/dev-pause'
  const change = (method: string, body?: unknown) => {
    if (pending) return
    setPending(true)
    setFailed(false)
    void api.request(pausePath, method, body).then(read.reload, () => setFailed(true)).finally(() => setPending(false))
  }
  const pause = (until: string | null) => { setPausing(false); change('POST', { until }) }
  return <DevScreen palette={palette} action={action} title={text(machine?.label) || t('machines.columns.machine')}
    read={read} loadingProblem={t('machines.loadError')}
    trailing={machine && canManage && !machine.pause ? <WorkspaceIconButton palette={palette} rail
      name="pause-circle-outline" title={t('pauseAll.action')} disabled={pending} onPress={() => setPausing(true)} /> : undefined}>
    {!machine ? <DevNote palette={palette} text={t('monitor.notFound')} /> : <>
      <DevSegments palette={palette} label={t('executors.catalog.computerView')} value="availability"
        onChange={view => action('navigate', devMachinePath(machineId, view))}
        options={[{ id: 'monitor', label: t('executors.catalog.monitor') },
          { id: 'sessions', label: t('native.machine.sessions') }, { id: 'availability', label: t('availability.tab') }]} />
      {machine.pause ? <DevSection palette={palette}>
        <DevCell palette={palette} tint={noticeTint(palette)}>
          <Text testID="nessie.native.dev.paused" style={[devStyles.body, { color: theme.ink }]}>
            {pauseText(palette, record(machine.pause))}
          </Text>
          {canManage ? <ChatButton palette={palette} title={t('pauseAll.resume')} disabled={pending}
            onPress={() => change('DELETE')} /> : null}
        </DevCell>
      </DevSection> : null}
      {failed ? <DevNote palette={palette} danger text={t('pauseAll.failed')} /> : null}
      <Availability key={machineId} api={api} palette={palette} machine={machine} reload={read.reload} />
    </>}
    {pausing && <WorkspaceSheet palette={palette} title={t('pauseAll.action')} onClose={() => setPausing(false)}>
      <WorkspaceGroup palette={palette}>
        <ChatButton palette={palette} row title={t('pauseAll.hour')} onPress={() => pause(pauseUntil('hour'))} />
        <ChatButton palette={palette} row title={t('pauseAll.tomorrow')} onPress={() => pause(pauseUntil('tomorrow'))} />
        <ChatButton palette={palette} row title={t('pauseAll.manual')} onPress={() => pause(null)} />
      </WorkspaceGroup>
      <Text style={[devStyles.meta, { color: theme.muted }]}>{t('pauseAll.note')}</Text>
    </WorkspaceSheet>}
  </DevScreen>
}

/**
 * What a machine may be used for and when: whether it is a personal computer
 * or a team machine, coding sessions and builds each with their hours, and how
 * many sessions may run at once. A change is saved when it is made; a
 * half-typed time waits until it is a time again.
 */
function Availability({ api, palette, machine, reload }: {
  api: ChatSession; palette: Palette; machine: ChatRecord; reload: () => void
}) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  /** What the person has set and the server has not confirmed yet. */
  const [draft, setDraft] = useState<DevSettings | null>(null)
  /** The server's answer to the last save, shown until the next read carries it. */
  const [confirmed, setConfirmed] = useState<DevSettings | null>(null)
  const [failed, setFailed] = useState(false)
  const stored = JSON.stringify(machine.settings)
  // Once a read carries what was saved, the read is the truth again.
  useEffect(() => { setConfirmed(null) }, [stored])
  const settings = draft ?? confirmed ?? parseSettings(machine.settings)
  const disabled = record(machine.viewer).canManage !== true
  const path = '/api/v1/executors/' + encodeURIComponent(text(machine.id)) + '/dev-settings'
  // Saves go one after another, so two quick changes land in the order they were made.
  const saving = useRef<Promise<void>>(Promise.resolve())
  const latest = useRef<DevSettings | null>(null)
  const apply = (next: DevSettings, body: Record<string, unknown>) => {
    setDraft(next)
    latest.current = next
    if (!settingsValid(next)) return
    setFailed(false)
    saving.current = saving.current.then(async () => {
      try {
        const saved = await api.request(path, 'PUT', body)
        setConfirmed(parseSettings(saved))
        if (latest.current === next) setDraft(null)
        reload()
      } catch { setFailed(true) }
    })
  }
  const limit = (maxSessions: number) => apply({ ...settings, maxSessions }, { maxSessions })
  return <>
    {disabled ? <DevNote palette={palette} text={t('availability.readOnly')} /> : null}
    <DevSection palette={palette} title={t('availability.kind.title')} description={t('availability.kind.description')}>
      {(['personal', 'team'] as const).map(kind => {
        const selected = settings.kind === kind
        return <Pressable key={kind} accessibilityRole="radio" accessibilityState={{ selected, disabled }} disabled={disabled}
          onPress={() => apply({ ...settings, kind }, { kind })} android_ripple={{ color: theme.controlPressed }}
          style={[styles.radio, workspaceDivider(palette), disabled && styles.disabled]}>
          <MaterialIcons name={selected ? 'radio-button-checked' : 'radio-button-unchecked'} size={22}
            color={selected ? theme.link : theme.muted} />
          <View style={styles.fill}>
            <Text style={[devStyles.body, styles.bold, { color: theme.ink }]}>{t(`availability.kind.${kind}.label`)}</Text>
            <Text style={[devStyles.meta, { color: theme.muted }]}>{t(`availability.kind.${kind}.hint`)}</Text>
          </View>
        </Pressable>
      })}
    </DevSection>
    <UseFields palette={palette} use="sessions" value={settings.sessions} disabled={disabled}
      onChange={sessions => apply({ ...settings, sessions }, { sessions: usageJson(sessions) })} />
    <DevSection palette={palette} title={t('availability.limit.title')} description={t('availability.limit.description')}>
      <View style={[styles.limit, workspaceDivider(palette)]}>
        <Text style={[devStyles.body, styles.fill, { color: theme.ink }]}>{t('availability.limit.label')}</Text>
        <WorkspaceIconButton palette={palette} name="remove" title={t('availability.limit.label') + ' −1'}
          disabled={disabled || settings.maxSessions <= 1} onPress={() => limit(settings.maxSessions - 1)} />
        <Text accessibilityLabel={`${t('availability.limit.label')}: ${settings.maxSessions}`}
          style={[devStyles.title, styles.count, { color: theme.ink }]}>{settings.maxSessions}</Text>
        <WorkspaceIconButton palette={palette} name="add" title={t('availability.limit.label') + ' +1'}
          disabled={disabled || settings.maxSessions >= MAX_SESSIONS_LIMIT}
          onPress={() => limit(settings.maxSessions + 1)} />
      </View>
      {settings.kind === 'personal' ? <DevSwitchRow palette={palette} testID="nessie.native.dev.lend"
        label={t('availability.lend.label')} hint={t('availability.lend.hint')} value={settings.lendToTeam}
        disabled={disabled} onChange={lendToTeam => apply({ ...settings, lendToTeam }, { lendToTeam })} /> : null}
    </DevSection>
    <UseFields palette={palette} use="builds" value={settings.builds} disabled={disabled}
      onChange={builds => apply({ ...settings, builds }, { builds: usageJson(builds) })} />
    {draft && !settingsValid(draft) ? <DevNote palette={palette} text={t('availability.invalid')} /> : null}
    {failed ? <DevNote palette={palette} danger text={t('availability.saveError')} /> : null}
  </>
}

/** One use of the machine: on or off, and when. */
function UseFields({ palette, use, value, disabled, onChange }: {
  palette: Palette; use: 'sessions' | 'builds'; value: UseSetting; disabled: boolean
  onChange: (next: UseSetting) => void
}) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const setMode = (mode: string) => onChange({
    ...value, mode: mode as HoursMode,
    week: mode === 'any' ? null : value.week ?? defaultWeek(deviceTimeZone()),
  })
  return <DevSection palette={palette} title={t(`availability.${use}.title`)}
    description={t(`availability.${use}.description`)}>
    <DevSwitchRow palette={palette} label={t(`availability.${use}.switch`)} value={value.enabled} disabled={disabled}
      onChange={enabled => onChange({ ...value, enabled })} />
    {value.enabled ? <>
      <DevChoiceRow palette={palette} label={t('availability.when')} value={value.mode} disabled={disabled}
        onChange={setMode}
        options={(['any', 'within', 'outside'] as const).map(id => ({ id, label: t('availability.hours.' + id) }))} />
      {value.week && value.mode !== 'any' ? <WeekFields palette={palette} week={value.week} disabled={disabled}
        offLabel={t('availability.dayOff.' + value.mode)} onChange={week => onChange({ ...value, week })} /> : null}
    </> : null}
  </DevSection>
}

/**
 * A week of hours: a switch per day, a start and an end, and the zone. It
 * saves nothing: the owner decides when a change is stored.
 */
function WeekFields({ palette, week, offLabel, disabled, onChange }: {
  palette: Palette; week: WeekHours; offLabel: string; disabled: boolean; onChange: (next: WeekHours) => void
}) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const names = weekdayNames(palette.language)
  const [zone, setZone] = useState<string | null>(null)
  const zoneValid = (value: string) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return Boolean(value) } catch { return false }
  }
  return <>
    {WEEK_DAYS.map((day, index) => {
      const hours = week.days[day]
      const set = (next: WeekHours['days'][typeof day]) => onChange({ ...week, days: { ...week.days, [day]: next } })
      return <View key={day} style={workspaceDivider(palette)}>
        <DevSwitchRow palette={palette} label={names[index]!} value={hours !== null} disabled={disabled}
          onChange={on => set(on ? { start: '09:00', end: '17:00' } : null)} />
        {hours ? <View style={styles.times}>
          <WorkspaceInput palette={palette} accessibilityLabel={t('availability.from', { day: names[index]! })}
            value={hours.start} editable={!disabled} keyboardType="numbers-and-punctuation" maxLength={5}
            onChangeText={start => set({ ...hours, start })} style={styles.time} />
          <Text style={{ color: theme.muted }}>–</Text>
          <WorkspaceInput palette={palette} accessibilityLabel={t('availability.until', { day: names[index]! })}
            value={hours.end} editable={!disabled} keyboardType="numbers-and-punctuation" maxLength={5}
            onChangeText={end => set({ ...hours, end })} style={styles.time} />
        </View> : <Text style={[devStyles.meta, styles.off, { color: theme.muted }]}>{offLabel}</Text>}
      </View>
    })}
    <ChatButton palette={palette} row disclosure disabled={disabled}
      title={`${t('availability.zone')}: ${week.timeZone.replace(/_/g, ' ')}`} onPress={() => setZone(week.timeZone)} />
    {zone !== null && <WorkspaceSheet palette={palette} title={t('availability.zone')} onClose={() => setZone(null)}
      trailing={<ChatButton palette={palette} title={chatText(palette, 'Done')}
        disabled={!zoneValid(zone.trim().replace(/ /g, '_'))}
        onPress={() => { onChange({ ...week, timeZone: zone.trim().replace(/ /g, '_') }); setZone(null) }} />}>
      <WorkspaceInput palette={palette} accessibilityLabel={t('availability.zone')} value={zone} autoCapitalize="none"
        autoCorrect={false} onChangeText={setZone} />
      <WorkspaceGroup palette={palette}>
        {[...new Set([week.timeZone, deviceTimeZone(), 'UTC'])].map(option => <ChatButton key={option} palette={palette} row
          title={option.replace(/_/g, ' ')} selected={option === week.timeZone}
          onPress={() => { onChange({ ...week, timeZone: option }); setZone(null) }} />)}
      </WorkspaceGroup>
    </WorkspaceSheet>}
  </>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '600' },
  disabled: { opacity: 0.52 },
  radio: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  limit: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 16, paddingRight: 6, minHeight: 52 },
  count: { minWidth: 32, textAlign: 'center' },
  times: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  time: { width: 84, textAlign: 'center' },
  off: { paddingHorizontal: 16, paddingBottom: 12 },
})
