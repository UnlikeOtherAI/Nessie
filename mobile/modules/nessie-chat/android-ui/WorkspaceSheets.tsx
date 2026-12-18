import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import { ActionMenu } from '../catalogue.generated'
import { ChatIdentityTile, GuestBadge } from './ChatAvatar'
import { chatText } from './strings'
import { byId, label, record, records, text, urlId, type ChatRecord, type WorkspaceProps } from './workspace-data'
import {
  ChatButton, colors, workspaceDivider, WorkspaceGroup, WorkspaceIconButton, WorkspaceInput, WorkspaceRow,
  WorkspaceSheet, WorkspaceStatus, WorkspaceText, workspaceStyles,
} from './WorkspacePrimitives'

type Availability = 'auto' | 'active' | 'away'
const availabilityLabels = { auto: 'Auto', active: 'Active', away: 'Away' } as const
type AccountDestination = [title: string, path: string, icon: React.ComponentProps<typeof ChatButton>['icon']]
const destinations: Partial<Record<typeof ActionMenu[number], AccountDestination>> = {
  alerts: ['Alerts', '/alerts', 'notifications-none'],
  clients: ['Clients', '/comms', 'forum'],
  news: ['News', '/news', 'article'],
  settings: ['Your settings', '/settings', 'settings'],
  feedback: ['Send feedback', '/feedback', 'help-outline'],
  debug: ['Debug', '/admin/advanced/debug', 'bug-report'],
}

function languageName(language = 'en'): string {
  try {
    return new Intl.DisplayNames([language], { type: 'language' }).of(language) ?? language
  } catch {
    return language
  }
}

type AccountProfile = {
  user: ChatRecord; statuses: ChatRecord[]; availability: Availability; presence: string
}

export function AndroidAccountSheet({ api, palette, action }: WorkspaceProps) {
  const theme = colors(palette)
  const t = (key: string) => chatText(palette, key)
  const [profile, setProfile] = useState<AccountProfile>()
  const [problem, setProblem] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const [saving, setSaving] = useState(false)
  const request = useRef<symbol | null>(null)
  const busy = useRef(false)
  const teamChanged = t('Your team changed. Reopen Channels.')

  const load = useCallback(async () => {
    const id = Symbol()
    request.current = id
    setPending(true)
    try {
      const [identity, presence, statuses] = await Promise.all([
        api.get('/api/auth/me'), api.get('/api/v1/identity/presence'), api.get('/api/v1/identity/statuses'),
      ])
      if (request.current !== id) return
      const me = record(identity)
      const context = record(me.context)
      if (record(me.user).id !== api.userId || context.teamId !== api.teamId
        || context.organizationId !== api.organizationId) throw new Error(teamChanged)
      const self = records(record(presence).users).find(item => item.userId === api.userId)
      const manual = self?.manualState
      setProfile({
        user: record(me.user), statuses: records(statuses),
        availability: manual === 'active' || manual === 'away' ? manual : 'auto',
        presence: text(self?.state),
      })
      setProblem(undefined)
    } catch (error) {
      if (request.current === id) setProblem(error)
    } finally {
      if (request.current === id) setPending(false)
    }
  }, [api, teamChanged])
  useEffect(() => {
    void load()
    return () => { request.current = null }
  }, [load])
  const requestAccounts = useEffectEvent(() => action('accounts'))
  useEffect(() => { requestAccounts() }, [api.owner])

  const mutate = async (operation: () => Promise<unknown>) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await operation()
      await load()
    } catch (error) {
      setProblem(error)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  const go = (path: string) => action('navigate', path)
  const name = profile ? label(profile.user) : ''
  const presence = profile?.presence === 'online' ? 'Active' : profile?.presence
    ? profile.presence[0]!.toUpperCase() + profile.presence.slice(1) : ''
  const presenceColor = profile?.presence === 'online' ? theme.online
    : profile?.presence === 'away' ? theme.warning : theme.muted
  const rule = workspaceDivider(palette)

  return <WorkspaceSheet palette={palette} title={t('Account')} onClose={() => action('close')}>
    <WorkspaceGroup palette={palette}>
      <View style={[workspaceStyles.pad, styles.profile, rule]}>
        <View importantForAccessibility="no-hide-descendants" style={styles.avatar}>
          <ChatIdentityTile api={api} palette={palette} kind="person"
            person={profile?.user ?? { id: api.userId, displayName: name }} idOverride={api.userId}
            directUri={palette.userPhoto} label={name} size={46} shape="circle" />
          {profile?.presence ? <View importantForAccessibility="no"
            style={[styles.avatarPresence, { backgroundColor: presenceColor, borderColor: theme.surface }]} /> : null}
        </View>
        <View style={workspaceStyles.fill}>
          <WorkspaceText palette={palette} heading>{name}</WorkspaceText>
          {profile && <Text style={[styles.caption, { color: theme.muted }]}>{text(profile.user.email)}</Text>}
        </View>
        <WorkspaceIconButton palette={palette} title={t('Add account')} name="person-add-alt"
          onPress={() => go('/login?intent=add-account')} />
      </View>
      {records(api.accounts).flatMap(account => {
        const user = record(account.user)
        const id = byId(user)
        return id ? [<WorkspaceRow key={id} palette={palette} title={label(user)}
          leading={<ChatIdentityTile api={api} palette={palette} kind="person" person={user}
            idOverride={id} label={label(user)} size={32} shape="circle" />}
          onPress={() => action('switch-account', id)} />] : []
      })}
    </WorkspaceGroup>
    <WorkspaceStatus palette={palette} problem={problem} pending={!profile && pending} retry={() => { void load() }} />
    <WorkspaceGroup palette={palette}>
      {profile && <>
        <View style={[workspaceStyles.pad, workspaceStyles.stack, rule]}>
          <View style={styles.pair}>
            <View style={workspaceStyles.strip}>
              <View importantForAccessibility="no" style={[styles.presence, { backgroundColor: presenceColor }]} />
              <WorkspaceText palette={palette}>{t('Availability')}</WorkspaceText>
            </View>
            {presence ? <Text style={[styles.caption, { color: theme.muted }]}>{t(presence)}</Text> : null}
          </View>
          <View style={[styles.segments, { backgroundColor: theme.controlSurface }]}>
            {(Object.keys(availabilityLabels) as Availability[]).map(value => {
              const selected = profile.availability === value
              return <Pressable accessibilityRole="radio" accessibilityState={{ selected, disabled: saving }}
                key={value} disabled={saving} android_ripple={{ color: theme.controlPressed }}
                style={[styles.segment, selected && { backgroundColor: theme.selection }]}
                onPress={() => {
                  if (selected) return
                  void mutate(() => api.request('/api/v1/identity/presence/me', 'PUT', { state: value === 'auto' ? null : value }))
                }}>
                <Text style={[styles.segmentLabel, { color: theme.ink },
                  selected && styles.selectedSegment]}>{t(availabilityLabels[value])}</Text>
              </Pressable>
            })}
          </View>
        </View>
        <ChatButton palette={palette} title={t(profile.statuses.length ? 'Edit statuses' : 'Set up statuses')}
          icon="sentiment-satisfied-alt" row disclosure onPress={() => go('/settings/status')} />
        {profile.statuses.map(status => <ChatButton key={byId(status)} palette={palette}
          title={[text(status.emoji), label(status)].filter(Boolean).join(' ')} row
          selected={status.activeNow === true} disabled={saving} onPress={() => {
            void mutate(() => status.activeNow === true ? api.request('/api/v1/identity/statuses/active', 'DELETE')
              : api.request('/api/v1/identity/statuses/' + urlId(status.id) + '/activate', 'POST', {}))
          }} />)}
      </>}
      <View style={[workspaceStyles.pad, styles.pair, rule]}>
        <WorkspaceText palette={palette}>{t('Language')}</WorkspaceText>
        <WorkspaceText palette={palette} muted>{languageName(palette.language)}</WorkspaceText>
      </View>
      <ChatButton palette={palette} title={t('Open in web')} icon="language" row
        onPress={() => action('present-account-web')} />
    </WorkspaceGroup>
    <WorkspaceGroup palette={palette}>
      {ActionMenu.map(slot => {
        const destination = destinations[slot]
        if (!destination || (slot === 'debug' && profile?.user.superAdmin !== true)) return null
        const [title, path, icon] = destination
        return <ChatButton key={slot} palette={palette} title={t(title)} icon={icon} row disclosure
          onPress={() => go(path)} />
      })}
      <ChatButton palette={palette} title={t('Sign out')} icon="logout" danger row onPress={() => {
        Alert.alert(t('Sign out of this account?'), undefined, [
          { text: t('Cancel'), style: 'cancel' },
          { text: t('Sign out'), style: 'destructive', onPress: () => action('logout') },
        ], { cancelable: true })
      }} />
    </WorkspaceGroup>
  </WorkspaceSheet>
}

const creationTitle = { message: 'New message', channel: 'New channel', project: 'New project' } as const
const visibilityLabels = { public: 'Public', protected: 'Protected', private: 'Private' } as const
type Visibility = keyof typeof visibilityLabels

export function AndroidCreationSheet({ api, palette, action, form }: WorkspaceProps & {
  form: keyof typeof creationTitle
}) {
  const t = (key: string) => chatText(palette, key)
  const [people, setPeople] = useState<ChatRecord[]>([])
  const [agents, setAgents] = useState<ChatRecord[]>([])
  const [projects, setProjects] = useState<ChatRecord[]>([])
  // A guest's rooms are all in their projects, so a new one starts in the first of them.
  const [guest, setGuest] = useState(false)
  const [selectedPeople, setSelectedPeople] = useState<ReadonlySet<string>>(new Set())
  const [selectedAgents, setSelectedAgents] = useState<ReadonlySet<string>>(new Set())
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [project, setProject] = useState('')
  const [visibility, setVisibility] = useState<Visibility>('public')
  const [choosingProject, setChoosingProject] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(form !== 'project')
  const [readProblem, setReadProblem] = useState<unknown>()
  const [writeProblem, setWriteProblem] = useState<unknown>()
  const read = useRef<symbol | null>(null)
  const writing = useRef(false)

  const load = useCallback(async () => {
    const id = Symbol()
    read.current = id
    setPending(form !== 'project')
    try {
      if (form === 'message') {
        const [users, roster] = await Promise.all([api.get('/api/v1/identity/users'), api.get('/api/v1/agents')])
        if (read.current !== id) return
        setPeople(records(users))
        setAgents(records(roster))
      } else if (form === 'channel') {
        const [directory, me] = await Promise.all([
          api.get('/api/v1/tasks/projects/directory'), api.get('/api/auth/me'),
        ])
        if (read.current !== id) return
        const listed = records(directory)
        const isGuest = record(record(me).context).standing === 'guest'
        setProjects(listed)
        setGuest(isGuest)
        if (isGuest) setProject(current => current || byId(listed[0] ?? {}))
      }
      if (read.current === id) setReadProblem(undefined)
    } catch (error) {
      if (read.current === id) setReadProblem(error)
    } finally {
      if (read.current === id) setPending(false)
    }
  }, [api, form])
  useEffect(() => {
    void load()
    return () => { read.current = null }
  }, [load])

  const channel = form === 'channel'
  const message = form === 'message'
  const valid = message ? selectedPeople.size + selectedAgents.size > 0 : Boolean(name.trim())
  const close = () => { if (!writing.current) action('close') }
  const create = async () => {
    if (writing.current || !valid) return
    writing.current = true
    setBusy(true)
    setWriteProblem(undefined)
    try {
      const endpoint = message ? '/api/v1/messaging/channels/conversations' : channel ? '/api/v1/messaging/channels' : '/api/v1/tasks/projects'
      const body = message ? { agentIds: [...selectedAgents], userIds: [...selectedPeople] } : {
        teamId: api.teamId, visibility,
        ...(channel ? { label: name.trim(), ...(project ? { projectId: project } : { scope: 'standalone' }) }
          : { name: name.trim() }),
      }
      const created = record(await api.request(endpoint, 'POST', body))
      const id = byId(created)
      if (!id) throw new Error(t('Try again'))
      action('navigate', (channel || message ? '/channels/' : '/projects/') + urlId(id))
    } catch (error) {
      setWriteProblem(error)
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  const filter = query.trim().toLocaleLowerCase()
  const choices = (
    items: ChatRecord[], kind: 'person' | 'agent', selected: ReadonlySet<string>, choose: (next: Set<string>) => void,
  ) =>
    items.filter(item => byId(item) && label(item).toLocaleLowerCase().includes(filter)).map(item => {
      const id = byId(item)
      return <WorkspaceRow key={id} palette={palette} title={label(item)} selected={selected.has(id)}
        leading={<ChatIdentityTile api={api} palette={palette} kind={kind}
          person={kind === 'person' ? item : undefined}
          agent={kind === 'agent' ? item : undefined}
          viewerId={api.userId} label={label(item)} size={32} shape={kind === 'person' ? 'circle' : 'tile'} />}
        accessory={item.guest === true ? <GuestBadge palette={palette} /> : undefined}
        onPress={() => {
          if (writing.current) return
          const next = new Set(selected)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          choose(next)
        }} />
    })

  return <WorkspaceSheet palette={palette} title={t(creationTitle[form])} onClose={close}
    leading={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={close} />}
    trailing={<ChatButton palette={palette} title={t(message ? 'Open' : 'Create')} emphasis
      disabled={!valid || busy} onPress={() => { void create() }} />}>
    {message ? <>
      <WorkspaceInput palette={palette} value={query} onChangeText={setQuery}
        placeholder={t('Search people and agents')} accessibilityLabel={t('Search people and agents')} editable={!busy} />
      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('People')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>{choices(people, 'person', selectedPeople, setSelectedPeople)}</WorkspaceGroup>
      </View>
      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('Agents')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>{choices(agents, 'agent', selectedAgents, setSelectedAgents)}</WorkspaceGroup>
      </View>
    </> : <>
      <WorkspaceInput palette={palette} value={name} onChangeText={setName} placeholder={t('Name')}
        accessibilityLabel={t('Name')} editable={!busy} />
      {channel && <WorkspaceGroup palette={palette}>
        <View style={workspaceStyles.pad}>
          <WorkspaceText palette={palette} heading muted>{t('Project')}</WorkspaceText>
        </View>
        <ChatButton palette={palette} title={label(projects.find(item => item.id === project) ?? {})
          || t('Shared Channels')} icon={choosingProject ? 'expand-less' : 'expand-more'} disabled={busy} row
          onPress={() => setChoosingProject(value => !value)} />
        {choosingProject && [...(guest ? [] : [{ id: '', label: t('Shared Channels') }]), ...projects].map(item =>
          <WorkspaceRow key={byId(item)} palette={palette} title={label(item)} selected={byId(item) === project}
            leading={byId(item) ? <ChatIdentityTile api={api} palette={palette} kind="project"
              project={item} label={label(item)} size={24} /> : undefined}
            onPress={() => { setProject(byId(item)); setChoosingProject(false) }} />)}
      </WorkspaceGroup>}
      <WorkspaceGroup palette={palette}>
        <View style={workspaceStyles.pad}>
          <WorkspaceText palette={palette} heading muted>{t('Visibility')}</WorkspaceText>
        </View>
        {(Object.keys(visibilityLabels) as Visibility[]).filter(value => channel || value !== 'private').map(value =>
          <ChatButton key={value} palette={palette} title={t(visibilityLabels[value])} row
            selected={visibility === value} disabled={busy} onPress={() => setVisibility(value)} />)}
      </WorkspaceGroup>
    </>}
    <WorkspaceStatus palette={palette} problem={readProblem ?? writeProblem} pending={pending || busy}
      retry={readProblem ? () => { void load() } : undefined} />
  </WorkspaceSheet>
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarPresence: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5,
    position: 'absolute', right: -1, bottom: -1 },
  caption: { fontSize: 13 },
  segments: { flexDirection: 'row', borderRadius: 10, padding: 2, gap: 2 },
  segment: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center', padding: 6 },
  segmentLabel: { fontSize: 14, textAlign: 'center' },
  selectedSegment: { fontWeight: '600' },
  presence: { width: 8, height: 8, borderRadius: 4 },
  pair: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
})
