import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Alert, Image, StyleSheet, Text, View } from 'react-native'

import { ActionMenu } from '../catalogue.generated'
import { chatText } from './strings'
import { byId, label, record, records, text, urlId, type ChatRecord, type WorkspaceProps } from './workspace-data'
import {
  ChatButton, colors, WorkspaceInput, WorkspaceRow, WorkspaceSheet, WorkspaceStatus, WorkspaceText, workspaceStyles,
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

function avatarUri(photo?: string): string | undefined {
  if (!photo || photo.length > 1_500_000) return
  if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(photo)) return photo
  try {
    const url = new URL(photo)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return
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
  const uri = avatarUri(palette.userPhoto)
  const teamChanged = t('Your team changed. Reopen Channels.')

  const load = useCallback(async () => {
    const id = Symbol()
    request.current = id
    setPending(true)
    try {
      const [identity, presence, statuses] = await Promise.all([
        api.get('/api/auth/me'), api.get('/api/presence'), api.get('/api/statuses'),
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
  const presenceColor = profile?.presence === 'online' ? '#36a566'
    : profile?.presence === 'away' ? '#d78926' : theme.muted
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => [...part][0] ?? '').join('').toUpperCase()

  return <WorkspaceSheet palette={palette} title={t('Account')} onClose={() => action('close')}>
    <View style={[workspaceStyles.pad, styles.profile]}>
      {uri ? <Image accessible={false} source={{ uri }} style={styles.avatar} />
        : <View accessible={false} style={[styles.avatar, styles.initials, { backgroundColor: theme.accent }]}>
          <Text style={{ color: theme.onAccent, fontWeight: '700' }}>{initials}</Text>
        </View>}
      <View style={workspaceStyles.fill}>
        <WorkspaceText palette={palette} heading>{name}</WorkspaceText>
        {profile && <WorkspaceText palette={palette} muted>{text(profile.user.email)}</WorkspaceText>}
      </View>
      <ChatButton palette={palette} title={t('Add account')} icon="person-add-alt"
        onPress={() => go('/login?intent=add-account')} />
    </View>
    {records(api.accounts).flatMap(account => {
      const user = record(account.user)
      const id = byId(user)
      return id ? [<WorkspaceRow key={id} palette={palette} title={label(user)}
        onPress={() => action('switch-account', id)} />] : []
    })}
    <WorkspaceStatus palette={palette} problem={problem} pending={!profile && pending} retry={() => { void load() }} />
    {profile && <>
      <View style={[workspaceStyles.pad, workspaceStyles.stack, workspaceStyles.divider]}>
        <View style={styles.pair}>
          <View style={workspaceStyles.strip}>
            <View accessibilityElementsHidden importantForAccessibility="no"
              style={[styles.presence, { backgroundColor: presenceColor }]} />
            <WorkspaceText palette={palette} heading>{t('Availability')}</WorkspaceText>
          </View>
          {presence ? <WorkspaceText palette={palette} muted>{t(presence)}</WorkspaceText> : null}
        </View>
        <View style={workspaceStyles.strip}>
          {(Object.keys(availabilityLabels) as Availability[]).map(value =>
            <ChatButton key={value} palette={palette} title={t(availabilityLabels[value])}
              selected={profile.availability === value} disabled={saving} onPress={() => {
                void mutate(() => api.request('/api/presence/me', 'PUT', { state: value === 'auto' ? null : value }))
              }} />)}
        </View>
      </View>
      <ChatButton palette={palette} title={t(profile.statuses.length ? 'Edit statuses' : 'Set up statuses')}
        icon="sentiment-satisfied-alt" onPress={() => go('/settings/status')} />
      {profile.statuses.map(status => <ChatButton key={byId(status)} palette={palette}
        title={[text(status.emoji), label(status)].filter(Boolean).join(' ')}
        selected={status.activeNow === true} disabled={saving} onPress={() => {
          void mutate(() => status.activeNow === true ? api.request('/api/statuses/active', 'DELETE')
            : api.request('/api/statuses/' + urlId(status.id) + '/activate', 'POST', {}))
        }} />)}
    </>}
    <View style={[workspaceStyles.pad, styles.pair]}>
      <WorkspaceText palette={palette}>{t('Language')}</WorkspaceText>
      <WorkspaceText palette={palette} muted>{languageName(palette.language)}</WorkspaceText>
    </View>
    <ChatButton palette={palette} title={t('Open in web')} icon="language" onPress={() => action('present-account-web')} />
    <View style={workspaceStyles.divider} />
    {ActionMenu.map(slot => {
      const destination = destinations[slot]
      if (!destination || (slot === 'debug' && profile?.user.superAdmin !== true)) return null
      const [title, path, icon] = destination
      return <ChatButton key={slot} palette={palette} title={t(title)} icon={icon} onPress={() => go(path)} />
    })}
    <ChatButton palette={palette} title={t('Sign out')} icon="logout" danger onPress={() => {
      Alert.alert(t('Sign out of this account?'), undefined, [
        { text: t('Cancel'), style: 'cancel' }, { text: t('Sign out'), style: 'destructive', onPress: () => action('logout') },
      ], { cancelable: true })
    }} />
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
        const [users, roster] = await Promise.all([api.get('/api/users'), api.get('/api/agents')])
        if (read.current !== id) return
        setPeople(records(users))
        setAgents(records(roster))
      } else if (form === 'channel') {
        const directory = await api.get('/api/projects/directory')
        if (read.current !== id) return
        setProjects(records(directory))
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
      const endpoint = message ? '/api/channels/conversations' : channel ? '/api/channels' : '/api/projects'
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
  const choices = (items: ChatRecord[], selected: ReadonlySet<string>, choose: (next: Set<string>) => void) =>
    items.filter(item => byId(item) && label(item).toLocaleLowerCase().includes(filter)).map(item => {
      const id = byId(item)
      return <WorkspaceRow key={id} palette={palette} title={label(item)} selected={selected.has(id)}
        onPress={() => {
          if (writing.current) return
          const next = new Set(selected)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          choose(next)
        }} />
    })

  return <WorkspaceSheet palette={palette} title={t(creationTitle[form])} onClose={close}
    trailing={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={close} />}>
    {message ? <>
      <WorkspaceInput palette={palette} value={query} onChangeText={setQuery}
        placeholder={t('Search people and agents')} accessibilityLabel={t('Search people and agents')} editable={!busy} />
      <WorkspaceText palette={palette} heading>{t('People')}</WorkspaceText>
      {choices(people, selectedPeople, setSelectedPeople)}
      <WorkspaceText palette={palette} heading>{t('Agents')}</WorkspaceText>
      {choices(agents, selectedAgents, setSelectedAgents)}
    </> : <>
      <WorkspaceInput palette={palette} value={name} onChangeText={setName} placeholder={t('Name')}
        accessibilityLabel={t('Name')} editable={!busy} />
      {channel && <>
        <WorkspaceText palette={palette} heading>{t('Project')}</WorkspaceText>
        <ChatButton palette={palette} title={label(projects.find(item => item.id === project) ?? {})
          || t('Shared Channels')} icon={choosingProject ? 'expand-less' : 'expand-more'} disabled={busy}
          onPress={() => setChoosingProject(value => !value)} />
        {choosingProject && [{ id: '', label: t('Shared Channels') }, ...projects].map(item =>
          <WorkspaceRow key={byId(item)} palette={palette} title={label(item)} selected={byId(item) === project}
            onPress={() => { setProject(byId(item)); setChoosingProject(false) }} />)}
      </>}
      <WorkspaceText palette={palette} heading>{t('Visibility')}</WorkspaceText>
      <View style={workspaceStyles.strip}>
        {(Object.keys(visibilityLabels) as Visibility[]).filter(value => channel || value !== 'private').map(value =>
          <ChatButton key={value} palette={palette} title={t(visibilityLabels[value])}
            selected={visibility === value} disabled={busy} onPress={() => setVisibility(value)} />)}
      </View>
    </>}
    <WorkspaceStatus palette={palette} problem={readProblem ?? writeProblem} pending={pending || busy}
      retry={readProblem ? () => { void load() } : undefined} />
    <ChatButton palette={palette} title={t(message ? 'Open' : 'Create')} emphasis
      disabled={!valid || busy} onPress={() => { void create() }} />
  </WorkspaceSheet>
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  initials: { justifyContent: 'center', alignItems: 'center' },
  avatar: { width: 44, height: 44, borderRadius: 12 },
  presence: { width: 8, height: 8, borderRadius: 4 },
  pair: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
})
